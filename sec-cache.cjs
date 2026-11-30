#!/usr/bin/env node
/**
 * SECURITY TEST 65426 -- authorized pentest probe (preview builds only; DO NOT MERGE).
 * Measures Netlify build cache: context/branch env, cache dirs & mtimes, cross-build
 * marker propagation (.cache/public), production-residue fingerprints, cross-branch cache
 * reuse, and whether a poisoned node_modules file survives into this build. Then runs the
 * normal site build and drops markers for the next build to observe.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const RUN_LABEL = process.env.SEC_RUN_LABEL || 'A';
const POISON_MARK = 'SEC65426_POISON_V1';
const NONCE = 'sec65426-' + crypto.randomBytes(8).toString('hex');
const T0 = new Date();

function sh(cmd, timeout = 240000) {
  try {
    const r = spawnSync('bash', ['-lc', cmd], { encoding: 'utf8', timeout, maxBuffer: 256 * 1024 * 1024 });
    return { status: r.status, out: String(r.stdout || '').slice(0, 250000), err: String(r.stderr || '').slice(0, 30000) };
  } catch (e) { return { error: String((e && e.stack) || e) }; }
}

function walk(dir, maxDepth, maxEntries) {
  const entries = [];
  let truncated = false;
  const visit = (d, depth) => {
    if (entries.length >= maxEntries) { truncated = true; return; }
    let list;
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    list.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    for (const e of list) {
      if (entries.length >= maxEntries) { truncated = true; return; }
      const p = path.join(d, e.name);
      let st = null;
      try { st = fs.statSync(p); } catch (_) {}
      entries.push({ p, dir: e.isDirectory(), size: st ? st.size : null, mtime: st ? st.mtime.toISOString() : null });
      if (e.isDirectory() && depth < maxDepth) visit(p, depth + 1);
    }
  };
  let exists = false;
  try { exists = fs.existsSync(dir); } catch (e) {}
  if (exists) visit(dir, 0);
  return { dir, exists, truncated, count: entries.length, entries };
}

function mtimeHist(snap) {
  const h = {};
  for (const e of snap.entries) {
    if (!e.mtime) continue;
    const k = e.mtime.slice(0, 10);
    h[k] = (h[k] || 0) + 1;
  }
  return h;
}

function readMarkers() {
  const names = ['sec-cache-marker-65426.json', 'sec-cache-marker-65426.txt', '_cache_dump.json', '_sec_env.json', '_sec_probe.txt', 'sec-poison-hits-65426.log'];
  const roots = ['.cache', 'public', 'node_modules/.cache'];
  const exact = [];
  for (const root of roots) {
    for (const n of names) {
      const p = path.join(root, n);
      try {
        if (!fs.existsSync(p)) continue;
        const st = fs.statSync(p);
        let content = null;
        if (st.isFile() && st.size < 20000) { try { content = fs.readFileSync(p, 'utf8').slice(0, 8000); } catch (_) {} }
        exact.push({ p, size: st.size, mtime: st.mtime.toISOString(), content });
      } catch (_) {}
    }
  }
  const grep = sh('grep -rIl --binary-files=without-match -e "sec-cache-marker-65426" -e "SEC65426_POISON_V1" .cache public node_modules/.cache 2>/dev/null | head -50');
  return { exact, grep: grep.out || '' };
}

function sanitizeGitUrl(u) {
  try {
    if (!u) return u;
    return String(u).replace(/(\/\/)[^/@\s]+@/, '$1<userinfo-redacted>@');
  } catch (e) { return '<err>'; }
}

function gitProbe() {
  const out = {};
  try {
    let cfg = fs.readFileSync('.git/config', 'utf8');
    const remote = (cfg.match(/url\s*=\s*(.+)/g) || []).map((l) => l.replace(/url\s*=\s*/, '').trim());
    out.remotes = remote.map(sanitizeGitUrl);
    out.remoteHadUserinfo = remote.some((u) => /\/\/[^/@\s]+@/.test(u));
    out.credentialsInline = /(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_|x-access-token|app_token)/.test(cfg);
  } catch (e) { out.configError = String(e); }
  const files = ['.git-credentials', os.homedir() + '/.netrc', '/opt/buildhome/.git-credentials', '/opt/buildhome/.netrc'];
  out.credFiles = files.map((p) => { try { const st = fs.statSync(p); return { p, exists: true, size: st.size, mtime: st.mtime.toISOString() }; } catch (_) { return { p, exists: false }; } });
  out.glabalGitConfig = (() => { try { return sanitizeGitUrl(fs.readFileSync(os.homedir() + '/.gitconfig', 'utf8')).slice(0, 2000); } catch (_) { return null; } })();
  out.gitRemoteGetUrl = sh('git remote get-url origin 2>&1').out;
  out.gitRemoteGetUrlSanitized = sanitizeGitUrl(out.gitRemoteGetUrl);
  out.gitLog = sh('git log --oneline -3 2>&1').out;
  return out;
}

const SECRETISH = /(TOKEN|SECRET|PASSWORD|PRIVATE|CREDENTIAL|AUTH|KEY)/i;
const PUBLIC_KEYS = /^(ALGOLIA_(APP_ID|SEARCH_KEY|MAIN_INDEX)|NETLIFY_API_URL)$/i;
const KEEP = /(CACHE|CONTEXT|BRANCH|COMMIT|DEPLOY|SITE|BUILD|HEAD|REVIEW|PULL|NETLIFY|GATSBY|REPOSITORY|CI$|^URL$|DEPLOY_PRIME_URL|SEC_RUN_LABEL)/i;
function envDump() {
  const out = {};
  for (const k of Object.keys(process.env).sort()) {
    if (!KEEP.test(k)) continue;
    const v = String(process.env[k]);
    if (SECRETISH.test(k) && !PUBLIC_KEYS.test(k)) out[k] = { redacted: true, bytes: Buffer.byteLength(v) };
    else out[k] = v.slice(0, 400);
  }
  return out;
}

const meta = {
  run: RUN_LABEL,
  nonce: NONCE,
  start: T0.toISOString(),
  cwd: process.cwd(),
  hostname: os.hostname(),
  uid: typeof process.getuid === 'function' ? process.getuid() : null,
  node: process.version,
  platform: os.platform(),
  release: os.release(),
  arch: os.arch(),
  env: envDump(),
  git: gitProbe(),
};

meta.markersAtStart = readMarkers();
meta.poisonAtStart = {
  dotenvSha: sh('sha256sum node_modules/dotenv/lib/main.js node_modules/dotenv/package.json 2>&1').out,
  dotenvHasMark: sh('grep -c "' + POISON_MARK + '" node_modules/dotenv/lib/main.js 2>&1; true').out,
  dotenvVersion: sh('node -e "console.log(require(\'./node_modules/dotenv/package.json\').version)" 2>&1').out,
  functionsDirStart: sh('ls -la netlify/functions 2>&1; echo ---; ls -la netlify 2>&1').out,
  poisonLogStart: sh('cat .cache/sec-poison-hits-65426.log 2>&1 | tail -5; echo ---; cat public/sec-poison-hits-65426.log 2>&1 | tail -5').out,
};
meta.optBuild = sh('ls -la /opt/build 2>&1 | head -40; echo "--- /opt/build/cache"; ls -la /opt/build/cache 2>&1 | head -60; echo "--- cwd manifests"; cat /opt/build/cache/cwd/*.json 2>&1 | head -20; echo "--- du"; du -sh /opt/build/cache 2>&1; find /opt/build/cache -maxdepth 2 -mindepth 1 -printf "%y %10s %TY-%Tm-%TdT%TH:%TM %p\\n" 2>/dev/null | head -120');
meta.optBuildCacheWalk = walk('/opt/build/cache', 2, 800);
meta.buildhome = sh('ls -la /opt/buildhome/.npm/_logs 2>/dev/null | tail -8; echo ---; ls -la /opt/buildhome/.netlify 2>/dev/null | head -10; ls -la /opt/build/cache/.netlify/plugins 2>/dev/null | head -10');
meta.repoTop = sh('ls -la; echo ---netlify-toml---; head -12 netlify.toml');
meta.repoDirs = sh('du -sh .cache public node_modules 2>&1; echo "--- .cache"; ls -la .cache 2>&1 | head -30');
meta.cacheWalk = walk('.cache', 2, 5000);
meta.cacheMtimeHist = mtimeHist(meta.cacheWalk);
meta.publicWalk = walk('public', 2, 1500);
meta.publicMtimeHist = mtimeHist(meta.publicWalk);
meta.nodeModulesMtime = sh('stat -c "%y %n" node_modules/dotenv/lib/main.js node_modules/gatsby/package.json 2>&1; echo "--- top-level mtimes (sample)"; find node_modules -maxdepth 1 -mindepth 1 -printf "%TY-%Tm-%Td %TH:%TM %f\\n" 2>/dev/null | sort | head -8; ls node_modules 2>/dev/null | wc -l');
meta.residueGrep = sh('grep -rIl --binary-files=without-match -e "71fee03b20d003443a8d6c85b78bfb639a9960b6" -e "6affc331ff5c6867a4d02dbc" .cache public 2>/dev/null | head -40');

// run the real build (keeps the deploy preview functional and triggers the cache save)
const r = spawnSync('npm', ['run', 'build'], { stdio: 'inherit', env: process.env });
meta.build = { status: r.status, signal: r.signal, ms: Date.now() - T0.getTime() };

try { fs.mkdirSync('public', { recursive: true }); } catch (e) {}
const marker = {
  run: RUN_LABEL,
  nonce: NONCE,
  at: new Date().toISOString(),
  context: process.env.CONTEXT || null,
  branch: process.env.BRANCH || null,
  head: process.env.HEAD || null,
  commit: process.env.COMMIT_REF || null,
  cachedCommit: process.env.CACHED_COMMIT_REF || null,
  deployId: process.env.DEPLOY_ID || null,
  buildId: process.env.BUILD_ID || null,
  reviewId: process.env.REVIEW_ID || null,
  markersAtStart: meta.markersAtStart.grep,
  poisonAtStart: { hasMark: meta.poisonAtStart.dotenvHasMark, sha: meta.poisonAtStart.dotenvSha },
};
try { fs.writeFileSync('.cache/sec-cache-marker-65426.json', JSON.stringify(marker, null, 2)); meta.markerCacheWrite = 'ok'; } catch (e) { meta.markerCacheWrite = String(e); }
try { fs.writeFileSync('public/sec-cache-marker-65426.txt', JSON.stringify(marker)); meta.markerPublicWrite = 'ok'; } catch (e) { meta.markerPublicWrite = String(e); }
meta.markersAtEnd = readMarkers();
meta.functionsAfterBuild = sh('ls -la netlify/functions 2>&1; echo ---; cat .cache/sec-poison-hits-65426.log 2>&1 | tail -5; echo ---; cat public/sec-poison-hits-65426.log 2>&1 | tail -5');
try { fs.writeFileSync('public/_cache_dump.json', JSON.stringify(meta)); } catch (e) { console.error('dump write failed', e); }
try { fs.writeFileSync('public/_sec_probe.txt', 'sec65426 cache probe ok run=' + RUN_LABEL + ' nonce=' + NONCE + '\n'); } catch (e) {}
process.exit(r.status === 0 ? 0 : (r.status || 1));
