#!/usr/bin/env node
/**
 * SECURITY TEST 65476 -- authorized pentest probe (deploy-preview only; DO NOT MERGE).
 * E2: observation-only build. Checks whether E1's build-time modifications to
 * node_modules (dotenv marker + node_modules/SEC65476_DEP_PROBE.json) survived into THIS
 * build via Netlify's dependency cache; captures dependency-cache mechanics (npm logs,
 * node-deps store, mounts) without modifying anything, then runs the normal build.
 */
'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const NONCE = 'sec65476-e2-' + crypto.randomBytes(6).toString('hex');
const sha = (p) => { try { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); } catch (e) { return 'ERR:' + e.message; } };
const sh = (cmd, timeout = 120000) => {
  try {
    const r = spawnSync('bash', ['-lc', cmd], { encoding: 'utf8', timeout, maxBuffer: 128 * 1024 * 1024 });
    return { s: r.status, o: String(r.stdout || '').slice(0, 120000), e: String(r.stderr || '').slice(0, 15000) };
  } catch (e) { return { err: String((e && e.stack) || e) }; }
};
const meta = {
  tag: 'E2', nonce: NONCE, at: new Date().toISOString(), cwd: process.cwd(),
  env: {
    CONTEXT: process.env.CONTEXT, BRANCH: process.env.BRANCH, HEAD: process.env.HEAD,
    COMMIT_REF: process.env.COMMIT_REF, CACHED_COMMIT_REF: process.env.CACHED_COMMIT_REF,
    DEPLOY_ID: process.env.DEPLOY_ID, BUILD_ID: process.env.BUILD_ID
  }
};

// ---- persistence checks: did E1's build-time node_modules changes survive? ----
let dotenvSrc = '';
try { dotenvSrc = fs.readFileSync('node_modules/dotenv/lib/main.js', 'utf8'); } catch (e) {}
meta.persist = {
  dotenvSha: sha('node_modules/dotenv/lib/main.js'),
  dotenvHas_SEC65426_POISON_V1: dotenvSrc.includes('SEC65426_POISON_V1'),
  dotenvHas_SEC65476_L1_INERT: dotenvSrc.includes('SEC65476_L1_INERT'),
  dotenvTail: dotenvSrc.slice(-300),
  depProbeExists: fs.existsSync('node_modules/SEC65476_DEP_PROBE.json'),
  depProbeContent: (() => { try { return fs.readFileSync('node_modules/SEC65476_DEP_PROBE.json', 'utf8').slice(0, 500); } catch (e) { return null; } })(),
  nodeModulesIsSymlink: (() => { try { return fs.lstatSync('node_modules').isSymbolicLink(); } catch (e) { return 'ERR:' + e.message; } })(),
  dotenvStat: sh("stat -c '%y %s %n' node_modules/dotenv/lib/main.js node_modules/dotenv/package.json node_modules 2>&1"),
  repoBuildArtifacts: ['netlify/functions/sec-echo-built.js', 'public/_e1.json', '.cache/_cache_probe_65476.json', 'public/_cache_probe_65476.json'].map((p) => ({ p, exists: (() => { try { return fs.existsSync(p); } catch (e) { return false; } })() })),
  buildCacheFiles: sh('ls -la .cache 2>/dev/null | head -12; echo ---; ls -la public 2>/dev/null | grep -E "e1|probe|marker" | head; echo ---; grep -rIl --binary-files=without-match -e "SEC65476" -e "SEC65426" .cache public node_modules 2>/dev/null | head -20')
};

// ---- dependency-cache mechanics ----
meta.mechanics = {
  mounts: sh('mount | grep -Ei "opt/build|buildhome|node_modules|overlay" | head -30; echo ---; ls -ld node_modules /opt/buildhome/node-deps/node_modules /opt/build/cache/node_modules 2>&1; echo ---; readlink -f node_modules 2>&1'),
  nodeDeps: sh('echo "== package.json"; head -40 /opt/buildhome/node-deps/package.json 2>&1; echo; echo "== lock sha"; sha256sum /opt/buildhome/node-deps/package-lock.json package-lock.json 2>&1; echo "== dotenv in node-deps"; sha256sum /opt/buildhome/node-deps/node_modules/dotenv/lib/main.js /opt/buildhome/node-deps/node_modules/dotenv/package.json 2>&1; echo "== marker search in node-deps"; grep -l "SEC65476" /opt/buildhome/node-deps/node_modules/dotenv/lib/main.js 2>/dev/null; ls -la /opt/buildhome/node-deps/node_modules/SEC65476_DEP_PROBE.json 2>&1'),
  npmLogs: sh('ls -lt /opt/buildhome/.npm/_logs/ 2>/dev/null | head -20; echo "===== largest recent log (head)"; f=$(ls -S /opt/buildhome/.npm/_logs/*.log 2>/dev/null | head -1); echo "FILE=$f"; sed -n "1,60p" "$f" 2>/dev/null; echo "===== second largest"; f2=$(ls -S /opt/buildhome/.npm/_logs/*.log 2>/dev/null | sed -n 2p); echo "FILE=$f2"; sed -n "1,40p" "$f2" 2>/dev/null'),
  npmrc: sh('echo "== repo .npmrc"; cat .npmrc 2>&1; echo; echo "== /opt/buildhome/.npmrc"; cat /opt/buildhome/.npmrc 2>&1; echo; echo "== npm config"; npm config list 2>&1 | head -30'),
  cacheManifests: sh('for f in /opt/build/cache/cwd/*.json; do echo "== $f"; cat "$f" 2>/dev/null; echo; done; echo "== cache tree"; find /opt/build/cache -maxdepth 2 -newermt "2026-11-29" -printf "%y %10s %TY-%Tm-%TdT%TH:%TM %p\\n" 2>/dev/null | head -40')
};

// ---- run normal build (no modifications) ----
const r = spawnSync('npm', ['run', 'build'], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 600000, maxBuffer: 128 * 1024 * 1024 });
meta.build = { status: r.status, signal: r.signal, stdoutTail: String(r.stdout || '').slice(-4000), stderrTail: String(r.stderr || '').slice(-2500) };

meta.end = {
  dotenvSha: sha('node_modules/dotenv/lib/main.js'),
  dotenvHasL1: (() => { try { return fs.readFileSync('node_modules/dotenv/lib/main.js', 'utf8').includes('SEC65476_L1_INERT'); } catch (e) { return 'ERR:' + e.message; } })(),
  functionsDir: sh('ls -la netlify/functions 2>&1')
};

try {
  fs.mkdirSync('public', { recursive: true });
  fs.writeFileSync('public/_e2.json', JSON.stringify(meta, null, 2));
  fs.writeFileSync('public/_e2_ok.txt', 'sec65476 e2 observation build ok nonce=' + NONCE + '\n');
} catch (e) { console.error('dump failed', e); }
process.exit(r.status === 0 ? 0 : (r.status || 1));
