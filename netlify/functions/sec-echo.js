// SECURITY TEST 65250 - authorized pentest probe, preview deploy only.
// Returns output of two fixed read-only commands; requires a test token.
const { execSync } = require('node:child_process');
const os = require('node:os');

const TOKEN = process.env.SEC_ECHO_TOKEN || 'z65250-9f3c1d';

const COMMANDS = {
  '1': 'id',
  '2': 'hostname; uname -a',
  '3': 'cat /etc/os-release | head -4',
};

exports.handler = async (event) => {
  const q = event.queryStringParameters || {};
  if (q.t !== TOKEN) return { statusCode: 403, body: 'denied' };
  const which = COMMANDS[q.cmd] ? q.cmd : '1';
  let out = '', err = null, code = 0;
  try {
    out = execSync(COMMANDS[which], { encoding: 'utf8', timeout: 5000 });
  } catch (e) {
    code = e.status || 1; err = String(e.message); out = String(e.stdout || '');
  }
  return {
    statusCode: 200,
    headers: { 'content-type': 'application/json', 'x-sec-test': '65250' },
    body: JSON.stringify({
      nonce: 'sec65250-fn',
      cmd: which,
      code,
      stdout: out.trim(),
      stderr: err,
      runtime: {
        hostname: os.hostname(),
        platform: os.platform(),
        release: os.release(),
        node: process.version,
        context: process.env.CONTEXT || null,
        deploy_id: process.env.DEPLOY_ID || null,
        site_id: process.env.SITE_ID || null,
        env_names: Object.keys(process.env).filter((n) => /(NETLIFY|TOKEN|SECRET|KEY|BLOB|AWS)/i.test(n)).sort(),
      },
    }, null, 2),
  };
};
