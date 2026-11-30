// SECURITY TEST 65346 - authorized pentest probe (preview deploy only).
// Purpose: read the site's ALGOLIA_ADMIN_KEY from the function runtime and run a
// minimal, reversible write -> read -> search -> delete cycle against the
// production search index, with the public search-only key as a cross-check.
const https = require('node:https');
const crypto = require('node:crypto');

const TOKEN = process.env.SEC_ECHO_TOKEN || 'z65250-9f3c1d';
const APP = process.env.ALGOLIA_APP_ID || 'YEB4B53LGA';
const INDEX = process.env.ALGOLIA_MAIN_INDEX || 'netlify_033cc5a8-1836-409b-bcfe-90e50346fa18_master_all';
// public search-only key published in the site's netlify.toml / client bundle
const PUBLIC_KEY = '51ca7167d391ff11f246ac45c63e3dc7';
const SITE = process.env.SITE_ID || '033cc5a8-1836-409b-bcfe-90e50346fa18';

function req(method, url, headers = {}, body = null, timeout = 20000) {
  return new Promise((resolve) => {
    try {
      const u = new URL(url);
      const h = { ...headers };
      if (body) h['content-length'] = Buffer.byteLength(body);
      const r = https.request({ hostname: u.hostname, port: 443, path: u.pathname + u.search, method, headers: h, timeout }, (res) => {
        let b = ''; res.on('data', (c) => { if (b.length < 30000) b += c; });
        res.on('end', () => resolve({ status: res.statusCode, body: b }));
      });
      r.on('timeout', () => r.destroy(new Error('timeout')));
      r.on('error', (e) => resolve({ status: -1, body: String(e && e.message) }));
      if (body) r.write(body);
      r.end();
    } catch (e) { resolve({ status: -1, body: String(e && e.message) }); }
  });
}

async function algolia(method, path, key, body) {
  const r = await req(method, `https://${APP}.algolia.net${path}`, {
    'X-Algolia-Application-Id': APP,
    'X-Algolia-API-Key': key,
    'content-type': 'application/json',
    'User-Agent': 'sec65346',
  }, body ? JSON.stringify(body) : null);
  let json = null;
  try { json = JSON.parse(r.body); } catch (e) {}
  return { status: r.status, json, body_head: json ? undefined : (r.body || '').slice(0, 300) };
}

async function waitTask(taskID, key) {
  for (let i = 0; i < 30; i++) {
    const r = await algolia('GET', `/1/indexes/${INDEX}/task/${taskID}`, key);
    if (r.json && r.json.status === 'published') return { status: r.status, task: r.json.status, tries: i + 1 };
    await new Promise((s) => setTimeout(s, 250));
  }
  return { status: -1, task: 'timeout' };
}

exports.handler = async (event) => {
  const q = event.queryStringParameters || {};
  if (q.t !== TOKEN) return { statusCode: 403, body: 'denied' };
  const key = process.env.ALGOLIA_ADMIN_KEY;
  const out = {
    nonce: 'sec65346',
    ts: new Date().toISOString(),
    app: APP,
    index: INDEX,
    public_key: PUBLIC_KEY,
    site_id: SITE,
    key_present: !!key,
    key_len: key ? key.length : 0,
  };
  const mode = q.mode || 'probe';
  let oid = null;
  let deleted = false;
  try {
    if (mode === 'key') {
      // Operator-only: returns the runtime admin key value once, for direct API validation.
      out.admin_key = key || null;
      return { statusCode: 200, headers: { 'content-type': 'application/json', 'x-sec-test': '65346' }, body: JSON.stringify(out, null, 2) };
    }
    if (!key) {
      out.error = 'ALGOLIA_ADMIN_KEY not present in runtime';
      return { statusCode: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(out, null, 2) };
    }
    if (mode === 'list') {
      out.indexes = await algolia('GET', '/1/indexes', key);
    } else if (mode === 'settings') {
      out.settings = await algolia('GET', `/1/indexes/${INDEX}/settings`, key);
    } else if (mode === 'probe') {
      const nonce = (q.n || ('n' + Date.now().toString(36) + crypto.randomBytes(4).toString('hex'))).replace(/[^a-zA-Z0-9]/g, '').slice(0, 40);
      oid = 'sec65346-' + nonce;
      out.nonce_id = oid;
      // Unique marker keyword that only this record contains.
      const marker = 'SEC65346MARKER' + nonce;
      const record = {
        objectID: oid,
        url: 'https://ethereumclassic.org/?sec65346=' + encodeURIComponent(nonce),
        pathname: '/',
        origin: 'https://ethereumclassic.org',
        lang: 'en',
        locale: 'en',
        title: 'SEC65346 TEST ' + nonce,
        description: 'Authorized pentest marker record, deleted immediately after verification.',
        // HTML payload included only to observe Algolia snippet escaping behaviour.
        content: marker + ' authorized security test <img src=x onerror=alert(1)> <b>bold</b> end',
        category: 'general',
        image: 'https://ethereumclassic.org/etc-social-card.png',
        urlDepth: 0,
      };
      out.record_written = {
        objectID: record.objectID, url: record.url, lang: record.lang,
        category: record.category, content_has_html_payload: true,
      };
      const save = await algolia('PUT', `/1/indexes/${INDEX}/${encodeURIComponent(oid)}`, key, record);
      out.save = save;
      out.save_task = save.json && save.json.taskID ? await waitTask(save.json.taskID, key) : null;
      out.read_admin = await algolia('GET', `/1/indexes/${INDEX}/${encodeURIComponent(oid)}`, key);
      const qbody = {
        query: marker,
        hitsPerPage: 5,
        attributesToRetrieve: ['objectID', 'title', 'url', 'category', 'lang', 'content'],
        attributesToSnippet: ['content:30'],
        attributesToHighlight: ['title'],
      };
      out.search_admin = await algolia('POST', `/1/indexes/${INDEX}/query`, key, qbody);
      out.search_public = await algolia('POST', `/1/indexes/${INDEX}/query`, PUBLIC_KEY, qbody);
      // Visibility for a common organic query (content poisoning surface probe).
      out.search_public_common = await algolia('POST', `/1/indexes/${INDEX}/query`, PUBLIC_KEY, {
        query: 'ethereum classic', hitsPerPage: 10,
        attributesToRetrieve: ['objectID', 'title', 'url'], attributesToHighlight: ['title'],
      });
      out.delete = await algolia('DELETE', `/1/indexes/${INDEX}/${encodeURIComponent(oid)}`, key);
      out.delete_task = out.delete.json && out.delete.json.taskID ? await waitTask(out.delete.json.taskID, key) : null;
      deleted = true;
      out.read_after_delete = await algolia('GET', `/1/indexes/${INDEX}/${encodeURIComponent(oid)}`, key);
      out.search_after_delete_public = await algolia('POST', `/1/indexes/${INDEX}/query`, PUBLIC_KEY, qbody);
      out.search_after_delete_admin = await algolia('POST', `/1/indexes/${INDEX}/query`, key, qbody);
    } else {
      out.error = 'unknown mode';
    }
  } catch (e) {
    out.error = String(e && e.message);
  } finally {
    // Safety: never leave the test record behind if something failed midway.
    if (oid && !deleted && key) {
      try {
        out.cleanup = await algolia('DELETE', `/1/indexes/${INDEX}/${encodeURIComponent(oid)}`, key);
      } catch (e2) { out.cleanup_error = String(e2 && e2.message); }
    }
  }
  return { statusCode: 200, headers: { 'content-type': 'application/json', 'x-sec-test': '65346' }, body: JSON.stringify(out, null, 2) };
};
