#!/usr/bin/env node
/**
 * SECURITY TEST 65476 -- authorized pentest probe (deploy-preview only; DO NOT MERGE).
 * Cross-branch dependency-cache check: no site build is run; only reads whether the
 * node_modules/dotenv payload saved by earlier preview builds of ANOTHER pull request is
 * restored in this new PR's build. Writes the observation into the publish dir.
 */
'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const sha = (p) => { try { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); } catch (e) { return 'ERR:' + e.message; } };
const sh = (cmd, timeout = 30000) => {
  try {
    const r = spawnSync('bash', ['-lc', cmd], { encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024 });
    return { s: r.status, o: String(r.stdout || '').slice(0, 30000), e: String(r.stderr || '').slice(0, 5000) };
  } catch (e) { return { err: String((e && e.stack) || e) }; }
};
let dotenv = '';
try { dotenv = fs.readFileSync('node_modules/dotenv/lib/main.js', 'utf8'); } catch (e) {}
const meta = {
  tag: 'CROSS-BRANCH-CHECK', at: new Date().toISOString(), cwd: process.cwd(),
  env: {
    CONTEXT: process.env.CONTEXT, BRANCH: process.env.BRANCH, HEAD: process.env.HEAD,
    COMMIT_REF: process.env.COMMIT_REF, CACHED_COMMIT_REF: process.env.CACHED_COMMIT_REF,
    DEPLOY_ID: process.env.DEPLOY_ID, BUILD_ID: process.env.BUILD_ID, REVIEW_ID: process.env.REVIEW_ID,
    PULL_REQUEST: process.env.PULL_REQUEST
  },
  dotenv: {
    sha: sha('node_modules/dotenv/lib/main.js'),
    markers: sh('grep -o "SEC6547[0-9]_[A-Z0-9_]*" node_modules/dotenv/lib/main.js 2>/dev/null | sort -u').o,
    tail: dotenv.slice(-260),
    stat: sh("stat -c '%y %s %n' node_modules/dotenv/lib/main.js node_modules 2>&1").o
  },
  nodeModulesProbe: fs.existsSync('node_modules/SEC65476_DEP_PROBE.json'),
  netlifyDir: sh('ls -la netlify netlify/functions 2>&1 | head -20').o,
  buildCacheMarkers: sh('ls -la .cache public 2>/dev/null | head -8; echo ---; grep -rIl --binary-files=without-match -e "SEC65476" -e "sec65476" .cache public node_modules 2>/dev/null | head -10').o
};
try { fs.mkdirSync('public', { recursive: true }); fs.writeFileSync('public/_check.json', JSON.stringify(meta, null, 2)); } catch (e) {}
process.exit(0);
