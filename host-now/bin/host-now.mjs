#!/usr/bin/env node
// host-now CLI prototype. Proves the contract, not the deployment:
// one machine key, idempotent setup, precedence, stable JSON, meaningful exit codes.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, basename } from 'node:path';
import { readdirSync, statSync } from 'node:fs';
import { Agent, request } from 'node:https';

const HOME_DIR = process.env.HOST_NOW_HOME ?? join(homedir(), '.host-now');
const RECORD = join(HOME_DIR, 'keys.json');
const agent = new Agent({ keepAlive: true, keepAliveMsecs: 15_000, maxSockets: 4 });
const CALL_TIMEOUT_MS = Number(process.env.HOST_NOW_TIMEOUT_MS ?? 45000);

const WEB_ASSETS =
  /\.(html?|css|js|mjs|json|txt|xml|svg|png|jpe?g|webp|gif|ico|woff2?|ttf|otf|map|wasm|webmanifest|avif|csv)$/i;

const BASE = (process.env.HOST_NOW_BASE ?? 'https://api.host.abslm.nl').replace(/\/$/, '');
// The public CLI never holds an operator credential: everything it does is reachable
// with the customer's own tenant key.
const args = process.argv.slice(2);
const cmd = args[0];
const flag = (n) => args.includes(n);
const val = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const asJson = flag('--json');

const EXIT = { ok: 0, notSetUp: 1, unreachable: 2, keyRejected: 3, buildFailed: 4, expired: 5 };
// Keys are handed out by a person during the private beta, so "no key" ends with a way to get one.
const INVITE = process.env.HOST_NOW_INVITE ?? 'https://wa.absolum.nl';
const die = (code, name, message, next) => {
  const body = { code: name, message, next };
  if (asJson) console.log(JSON.stringify(body));
  else console.error(`error: ${message}${next ? `\n  next: ${next}` : ''}`);
  process.exit(code);
};
const out = (human, machine) => console.log(asJson ? JSON.stringify(machine) : human);

function readRecord() {
  if (!existsSync(RECORD)) return null;
  try { return JSON.parse(readFileSync(RECORD, 'utf8')); } catch { return null; }
}
function writeRecord(rec) {
  mkdirSync(HOME_DIR, { recursive: true, mode: 0o700 });
  writeFileSync(RECORD, JSON.stringify(rec, null, 2) + '\n', { mode: 0o600 });
}
function keySource() {
  if (process.env.HOST_NOW_KEY) return { key: process.env.HOST_NOW_KEY, source: 'env' };
  const folder = join(process.cwd(), '.host-now', 'key');
  if (existsSync(folder)) return { key: readFileSync(folder, 'utf8').trim(), source: 'folder' };
  const rec = readRecord();
  if (rec?.key) return { key: rec.key, source: 'machine' };
  return null;
}
// Attaching a hostname is NOT an operator action: the tenant key does it. Measured, not assumed:
//   POST /sites/mysite/files          -> uploads and auto-attaches mysite.host.abslm.nl
//   POST /sites/mysite/domain?host=a.example.com   -> attaches a customer's own domain
// Passing a *.host.abslm.nl name to ?host= is a 400, because those names are derived, not chosen.


// Is a deployed hostname answering? Used only to decide whether a deploy is finished.
function reachable(target) {
  return new Promise((resolve) => {
    const u = new URL(target);
    const req = request({
      hostname: u.hostname, port: u.port || 443, path: u.pathname + u.search,
      method: 'GET', agent, timeout: 15_000,
    }, (r) => { r.resume(); resolve(r.statusCode === 200); });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
    req.end();
  });
}

async function call(method, path, body, key) {
  // A fresh TLS handshake to this origin stalls about a third of the time (measured: 7 of 20
  // connections over 2s, worst 17s). Reusing one connection turns those stalls into a warm request.
  const url = new URL(BASE + path);
  const payload = body ? JSON.stringify(body) : null;
  const headers = {
    'content-type': 'application/json',
    ...(key ? { authorization: `Bearer ${key}` } : {}),
    ...(payload ? { 'content-length': Buffer.byteLength(payload) } : {}),
  };
  const send = () => new Promise((resolve, reject) => {
    const req = request({
      hostname: url.hostname, port: url.port || 443, path: url.pathname + url.search,
      method, headers, agent, timeout: CALL_TIMEOUT_MS,
    }, (r) => {
      let text = '';
      r.setEncoding('utf8');
      r.on('data', (c) => { text += c; });
      r.on('end', () => resolve({ status: r.statusCode, text }));
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' })));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
  let res;
  try {
    res = await send();
  } catch (err) {
    // A pooled socket the server has already closed looks like a reset. One retry is safe:
    // nothing was written yet, and every route here is idempotent or cheap.
    // ETIMEDOUT is retried too: every route the CLI calls is safe to repeat (site creation
    // tolerates name_taken, file upload replaces the file set).
    if (err.code === 'ECONNRESET' || err.code === 'EPIPE' || err.code === 'ETIMEDOUT') {
      try { res = await send(); } catch (again) { err = again; }
    }
    if (!res) {
      const timedOut = err?.code === 'ETIMEDOUT' || err?.name === 'TimeoutError' || err?.name === 'AbortError';
      die(EXIT.unreachable, timedOut ? 'timeout' : 'host_unreachable',
          timedOut ? `${BASE} did not answer within ${CALL_TIMEOUT_MS / 1000}s` : `cannot reach ${BASE}`,
          timedOut ? 'the API is up but slow - retry, and check the server logs' : 'check your connection, or HOST_NOW_BASE');
    }
  }
  const data = JSON.parse(res.text || '{}');
  if (res.status === 401) die(EXIT.keyRejected, 'key_rejected', data.message ?? 'key rejected', 'host-now connect <key>');
  if (res.status === 429) die(EXIT.buildFailed, 'quota', data.message ?? 'quota reached', data.next);
  return data;
}

const siteName = () => {
  try { return JSON.parse(readFileSync('package.json', 'utf8')).name?.split('/').pop(); } catch { return undefined; }
};

switch (cmd) {
  case 'setup': {
    // A key on a command line lands in shell history and in `ps`. Accept it from the environment,
    // or from stdin when something is piped in, and keep the argument only as the last resort.
    let key = args[1] ?? val('--key') ?? process.env.HOST_NOW_KEY;
    if (!key && !process.stdin.isTTY) {
      try { key = readFileSync(0, 'utf8').trim(); } catch { key = undefined; }
    }
    if (!key) die(EXIT.notSetUp, 'no_key', 'setup needs the key you were given',
                  `echo hn_live_... | host-now setup   (no key yet? ${INVITE})`);
    const rec = await call('GET', '/me', null, key);
    writeRecord({ key, tenant: rec.tenant, baseUrl: BASE, expiresAt: rec.expiresAt, scopes: rec.scopes });
    out(`set up as ${rec.tenant}\n  key written to ${RECORD} (mode 600)\n  scopes ${(rec.scopes ?? []).join(' ')}\n  expires ${rec.expiresAt ?? 'unknown'}`,
        { tenant: rec.tenant, expiresAt: rec.expiresAt ?? null, scopes: rec.scopes, keyPath: RECORD, minted: false });
    break;
  }
  case 'login': {
    // GitHub sign-in. The server starts a device flow, so the human types a short code at
    // github.com and this loop picks up the key. There is no password anywhere in this product.
    //
    // A machine that already holds a key already has a workspace. Signing in there should attach the
    // GitHub identity to THAT workspace, not invent a second, empty one beside it; that duplicate is
    // the single most confusing thing this product did. The server moves nothing until it has seen
    // both halves, the key we already hold and the key the login just issued.
    const prior = keySource();
    const start = await call('POST', '/auth/github/start');
    if (!start?.code || !start?.deviceCode)
      die(EXIT.notSetUp, start?.code ?? 'login_failed', start?.message ?? 'sign-in is unavailable', start?.next ?? 'host-now help');
    out(`open ${start.login}\n  and enter: ${start.code}\n\n  waiting for approval...`,
        { login: start.login, code: start.code, expiresIn: start.expiresIn });
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    const deadline = Date.now() + (Number(start.expiresIn) || 900) * 1000;
    let got = false;
    while (Date.now() < deadline) {
      await pause((Number(start.interval) || 5) * 1000);
      const r = await call('POST', '/auth/github/poll', { deviceCode: start.deviceCode });
      if (r?.pending) continue;
      if (!r?.secret) die(EXIT.notSetUp, r?.code ?? 'login_failed', r?.message ?? 'sign-in failed', r?.next);
      if (prior?.key) {
        const claim = await call('POST', '/accounts/claim', { key: r.secret }, prior.key).catch(() => null);
        if (claim?.tenant) {
          // The existing key stays the one on disk: it already reaches this workspace, and the key the
          // login issued was revoked server-side so the same person is not holding two.
          got = true;
          out(`signed in as ${r.account?.login}\n  attached to your workspace ${claim.tenant}`
              + (claim.from && claim.from !== claim.tenant ? ` (was ${claim.from})` : '')
              + `\n  key unchanged: ${prior.source === 'env' ? 'HOST_NOW_KEY' : RECORD}`,
              { tenant: claim.tenant, account: r.account ?? null, claimed: true, from: claim.from ?? null, keyPath: RECORD });
          break;
        }
      }
      writeRecord({ key: r.secret, tenant: r.tenant, baseUrl: BASE, expiresAt: r.expiresAt, scopes: r.scopes });
      out(`signed in as ${r.account?.login} (${r.tenant})\n  key written to ${RECORD} (mode 600)\n  expires ${r.expiresAt}`,
          { tenant: r.tenant, expiresAt: r.expiresAt, account: r.account ?? null, keyPath: RECORD });
      got = true;
      break;
    }
    if (!got) die(EXIT.expired, 'login_timeout', 'the sign-in code expired', 'host-now login');
    break;
  }
  case 'connect': {
    const key = args[1];
    if (!key) die(EXIT.notSetUp, 'no_key', 'connect needs a key or link', 'host-now connect hn_live_...');
    const rec = await call('GET', '/me', null, key);
    if (args.includes('--workspace')) {
      mkdirSync(join(process.cwd(), '.host-now'), { recursive: true });
      writeFileSync(join(process.cwd(), '.host-now', 'key'), `${key}\n`, { mode: 0o600 });
      out(`key pinned to this workspace: ./.host-now/key`, { workspace: process.cwd() });
    }
    writeRecord({ key, tenant: rec.tenant, baseUrl: BASE, expiresAt: rec.expiresAt });
    out(`connected as ${rec.tenant}`, { tenant: rec.tenant, expiresAt: rec.expiresAt, keyPath: RECORD });
    break;
  }
  case 'whoami': {
    const k = keySource();
    if (!k) die(EXIT.notSetUp, 'not_set_up', 'no key on this machine', `host-now setup, or ask for one: ${INVITE}`);
    const me = await call('GET', '/me', null, k.key);
    const when = me.expiresAt ? String(me.expiresAt).slice(0, 10) : 'unknown';
    out(`${me.tenant}  ${me.sites ?? 0} site(s)  key from ${k.source}  expires ${when}`, { ...me, source: k.source });
    break;
  }
  case 'db': {
    // The URL has to be retrievable later, not only printed once at deploy time.
    const name = args[1];
    if (!name) die(EXIT.notSetUp, 'bad_request', 'which site?', 'host-now db <name>');
    const k = keySource();
    if (!k) die(EXIT.notSetUp, 'not_set_up', 'no key on this machine', `host-now setup, or ask for one: ${INVITE}`);
    const r = await call('GET', `/sites/${encodeURIComponent(name)}/db`, null, k.key);
    const db = r.db ?? {};
    out(
      [
        `db url  ${db.externalUrl ?? db.internalUrl}`,
        `        ^ port 443, and TLS ends at the database itself: the certificate is ${db.tlsMode === 'end-to-end' ? 'publicly trusted, nothing to install' : 'terminated at the proxy'}`,
      ].join('\n'),
      db,
    );
    break;
  }
  case 'github': {
    // "Log in with GitHub App". The customer opens one URL and installs the App on the repos they
    // choose; that installation is the grant. Only needed for PRIVATE repos: a public repo deploys
    // with no credential at all, so this must never be a wall in front of every deploy.
    const src = keySource();
    if (!src) die(EXIT.notSetUp, 'not_set_up', 'no key on this machine', `host-now setup, or ask for one: ${INVITE}`);
    const base = process.env.HOST_NOW_BASE ?? 'https://api.host.abslm.nl';
    const link = `${base}/github/connect?key=${encodeURIComponent(src.key)}`;
    out(
      `Open this and install the GitHub App:\n\n  ${link}\n\n`
      + 'GitHub asks which repositories to allow. Read-only access to code and metadata;\n'
      + 'nothing is written to your account. Revoke any time at github.com/settings/installations.\n\n'
      + 'After that, deploy a private repo: host-now web <name> <owner/repo>\n'
      + 'Public repos do not need this and can be deployed straight away.',
      { url: link },
    );
    break;
  }
  case 'web': {
    // Deploy a repository as a running container. The server clones and builds it; nothing is
    // uploaded and no image is pushed, so there is no registry step to get wrong.
    const src = keySource();
    if (!src) die(EXIT.notSetUp, 'not_set_up', 'no key on this machine', `host-now setup, or ask for one: ${INVITE}`);
    const key = src.key;
    const name = args[1];
    const repo = args[2];
    if (!name || !repo) die(EXIT.buildFailed, 'bad_args',
      'usage: host-now web <name> <owner/repo> [--db] [--port N] [--env KEY=VALUE]',
      'host-now web my-api owner/repo --db');
    const body = { name, kind: 'server', repo };
    if (flag('--db')) body.db = true;
    if (val('--port')) body.port = Number(val('--port'));
    if (val('--branch')) body.branch = val('--branch');
    const envPairs = [];
    args.forEach((a, n) => { if (a === '--env' && args[n + 1]) envPairs.push(args[n + 1]); });
    if (envPairs.length) {
      body.env = {};
      for (const pair of envPairs) {
        const at = pair.indexOf('=');
        if (at < 1) die(EXIT.buildFailed, 'bad_args', `--env expects KEY=VALUE, got ${pair}`, 'host-now web my-api owner/repo --env A=1');
        body.env[pair.slice(0, at)] = pair.slice(at + 1);
      }
    }
    const made = await call('POST', '/sites', body, key);
    if (!made.site) die(EXIT.buildFailed, made.code ?? 'deploy_failed', made.message ?? 'deploy failed', made.next ?? 'host-now status');
    // Creating a container, building it and starting a database takes minutes, so the API records
    // the site and provisions in the background. Wait for that to finish here rather than printing
    // a site that has no database yet and an empty URL.
    let site = made.site;
    for (let i = 0; i < 60 && site.state === 'provisioning'; i += 1) {
      await new Promise((r) => setTimeout(r, 5000));
      // GET /sites/<name> returns the record itself, not a wrapper.
      const polled = await call('GET', `/sites/${encodeURIComponent(name)}`, null, key);
      if (polled && polled.name) site = polled;
    }
    if (site.state === 'failed' || site.state === 'error') {
      // 'failed' means provisioning gave up, 'error' means the build or the start did. Reporting
      // the second one as "not answering yet" threw away the only useful sentence the API had.
      die(EXIT.buildFailed, site.state === 'error' ? 'deploy_failed' : 'provision_failed',
        site.failReason ?? 'the container did not start',
        `host-now deploy ${name}   (retries the build without a new commit)`);
    }
    // 201 is not a deploy. It is a deploy when the hostname answers.
    const url = site.url ?? `https://${name}.host.abslm.nl`;
    let live = false;
    for (let attempt = 0; attempt < 20 && !live; attempt += 1) {
      await new Promise((r) => setTimeout(r, 6000));
      // Probe the deployed site itself, not our API. `call()` talks to the control plane and
      // its /health is an operator route, so asking it here answered master_required instead
      // of checking the thing that was just deployed.
      live = await reachable(url + '/health') || await reachable(url + '/');
    }
    // the site record masks the password; fetch it deliberately from the one route that shows it
    let db = site.dbInfo ?? null;
    if (db) {
      const full = await call('GET', `/sites/${encodeURIComponent(name)}/db`, null, key);
      if (full && full.db) db = full.db;
    }
    out(
      `  site    ${site.name} (${site.kind})\n`
      + `  url     ${url}\n`
      + (db ? `  db      ${db.database} on ${db.containerHost}:${db.port}\n`
        + `  db url  ${db.externalUrl ?? db.internalUrl}\n`
        + '          ^ put this in the app environment too: the app uses the same URL, over TLS\n'
        + `  note    ${db.externalNote ?? ''}\n` : '')
      + (made.site.env ? `  env     ${Object.keys(made.site.env).join(', ')} (values not shown)\n` : '')
      + `  status  ${live ? 'live (200)' : 'NOT answering yet'}`,
      { ...made, live, url },
    );
    if (!live) die(EXIT.buildFailed, 'not_live', `${url} did not answer 200 within two minutes`, 'host-now status; check the build log on the origin');
    break;
  }
  case 'publish': {
    const k = keySource();
    if (!k) die(EXIT.notSetUp, 'not_set_up', 'no key on this machine', `host-now setup, or ask for one: ${INVITE}`);
    const isDir = (p) => Boolean(p) && existsSync(p) && statSync(p).isDirectory();
    const dirArg = isDir(args[2]) ? args[2] : isDir(args[1]) ? args[1] : null;
    const root = dirArg ?? process.cwd();
    const explicitName = isDir(args[1]) ? (args[2] && !isDir(args[2]) ? args[2] : undefined) : args[1];
    const nameArg = explicitName ?? siteName() ?? basename(root).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
    const files = [];
    const walk = (dir, prefix = '') => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full, rel);
        else if (entry.isFile()) {
          // Web assets only. Publishing a source tree uploads docs and configs, and the
          // server's content scanner then refuses the whole batch.
          if (!WEB_ASSETS.test(entry.name)) continue;
          const size = statSync(full).size;
          if (size > 8 * 1024 * 1024) die(EXIT.buildFailed, 'too_large', `${rel} is larger than 8 MB`);
          files.push({ path: rel, data: readFileSync(full).toString('base64') });
        }
      }
    };
    if (!existsSync(join(root, 'index.html')))
      die(EXIT.buildFailed, 'no_index', `no index.html in ${root}`,
          `pass the folder: host-now publish ${nameArg} dist`);
    walk(root);
    if (!files.length) die(EXIT.buildFailed, 'empty', 'nothing to publish in this folder');
    const ttl = val('--ttl');
    const ttlBody = ttl ? { ttlMinutes: Number(String(ttl).replace(/[^0-9.]/g, '')) } : {};
    const made = await call('POST', '/sites', { name: nameArg, kind: 'static', ...ttlBody }, k.key);
    if (made.code === 'name_taken' || made.code === 'reserved') {
      // Both mean "you cannot create this name". Neither means "you cannot publish to it": a name
      // added to the reserved list after the site existed is still its owner's to update, and that
      // is exactly the case for a site created before the list grew. Check ownership, then upload.
      const mine = await call('GET', '/sites', null, k.key);
      const owned = Array.isArray(mine) && mine.some((x) => x && x.name === nameArg);
      if (!owned)
        die(EXIT.buildFailed, made.code,
            made.code === 'reserved' ? `${nameArg} is reserved and not yours` : `${nameArg} is taken by another workspace`,
            `pick a different name: host-now publish ${nameArg}-2 ${dirArg ?? '.'}`);
    } else if (made.code) {
      die(EXIT.buildFailed, made.code, made.message ?? 'could not create the site', made.next);
    }
    const res = await call('POST', `/sites/${nameArg}/files`, { files }, k.key);
    if (res.code) die(EXIT.buildFailed, res.code, res.message ?? 'upload refused', res.next);
    const kb = (res.bytes / 1024).toFixed(0);
    // The upload attaches <name>.host.abslm.nl, but the certificate is issued after that: measured
    // at about 30s, during which the hostname answers 000 with TRAEFIK DEFAULT CERT. Claiming "live"
    // before checking would be the exact lie this skill forbids, so wait for a real 200.
    const attached = Boolean(res.domain && res.domain.ok);
    let live = false;
    if (attached) {
      for (let attempt = 0; attempt < 10 && !live; attempt += 1) {
        if (attempt) await new Promise((r) => setTimeout(r, 6000));
        live = await reachable(res.url + '/');
      }
    }
    const head = `published: ${res.files} files, ${kb} KB\n  preview now:  ${BASE}/s/${nameArg}/`;
    const tail = !attached
      ? `\n  hostname:     ${res.url}  NOT ATTACHED YET`
      + `\n                run: host-now domain ${nameArg}`
      : live
        ? `\n  live:         ${res.url}` + (res.domain.created ? '  (hostname created)' : '')
        : `\n  issuing:      ${res.url}  certificate not ready after 60s`
        + `\n                check: curl -o /dev/null -w '%{http_code}' ${res.url}`;
    out(head + tail,
        { url: res.url, files: res.files, bytes: res.bytes, preview: `${BASE}/s/${nameArg}/`,
          publicServing: Boolean(res.publicServing), hostnameAttached: attached, live });
    break;
  }
  case 'stop': {
    const k = keySource();
    if (!k) die(EXIT.notSetUp, 'not_set_up', 'no key on this machine', `host-now setup, or ask for one: ${INVITE}`);
    const name = args[1];
    if (!name) die(EXIT.notSetUp, 'no_site', 'stop needs a site name', 'host-now status');
    const site = await call('POST', `/sites/${name}/stop`, {}, k.key);
    out(`${site.name} -> ${site.state}  (volume kept)`, site);
    break;
  }
  case 'down': {
    // stop keeps the container and the volume so a site can be turned back on. down is the
    // destructive one: the record, the container and the database all go.
    const src = keySource();
    if (!src) die(EXIT.notSetUp, 'not_set_up', 'no key on this machine', `host-now setup, or ask for one: ${INVITE}`);
    const name = args[1];
    if (!name) die(EXIT.notSetUp, 'no_site', 'down needs a site name', 'host-now status');
    if (!flag('--yes')) {
      die(EXIT.buildFailed, 'confirm',
        `down deletes ${name}, its container and its database. Re-run with --yes to confirm.`,
        `host-now down ${name} --yes`);
    }
    const gone = await call('DELETE', `/sites/${name}`, null, src.key);
    if (gone.code) die(EXIT.buildFailed, gone.code, gone.message ?? 'could not delete', gone.next);
    out(`${gone.deleted} removed (${gone.kind})`, gone);
    break;
  }
  case 'domain': {
    const k = keySource();
    if (!k) die(EXIT.notSetUp, 'not_set_up', 'no key on this machine', `host-now setup, or ask for one: ${INVITE}`);
    const name = args[1] ?? siteName();
    if (!name) die(EXIT.buildFailed, 'no_name', 'which site?', 'host-now domain <name>');
    // No argument attaches <name>.host.abslm.nl (it is derived, so ?host= would be a 400).
    // An argument attaches the customer's own domain, which the tenant key is allowed to do.
    const custom = args[2] ?? val('--host');
    const q = custom ? `?host=${encodeURIComponent(custom)}` : '';
    const r = await call('POST', `/sites/${name}/domain${q}`, {}, k.key);
    if (r.code) {
      die(EXIT.buildFailed, r.code, r.message ?? 'could not attach the hostname', r.next);
    }
    out(`attached: ${r.url}\n  certificate: ${r.certificate ?? 'letsencrypt'} (allow ~30s)\n  check: curl -o /dev/null -w '%{http_code}' ${r.url}`,
        { ...r });
    break;
  }

  case 'env': {
    // Changing a variable on a site that is already running. This exists because the alternative was
    // `down` and `web` again, and `down` takes the database with it: one new secret cost the customer
    // their data, their hostnames and a rebuild. A value never goes on the command line here.
    const k = keySource();
    if (!k) die(EXIT.notSetUp, 'not_set_up', 'no key on this machine', `host-now setup, or ask for one: ${INVITE}`);
    const name = args[1] ?? siteName();
    if (!name) die(EXIT.buildFailed, 'no_name', 'which site?', 'host-now env <name> KEY=VALUE');
    // One pass, because `--unset KEY` consumes the next argument: filtering on a leading -- let KEY
    // through as if it were a bare KEY=VALUE, so any --unset usage failed before it reached the API.
    const pairs = [];
    const unset = [];
    for (let i = 2; i < args.length; i += 1) {
      const a = args[i];
      if (a === '--unset') {
        if (args[i + 1]) { unset.push(args[i + 1]); i += 1; }
        continue;
      }
      if (a.startsWith('--')) continue;
      pairs.push(a);
    }
    const env = {};
    for (const p of pairs) {
      const at = p.indexOf('=');
      if (at < 1) die(EXIT.buildFailed, 'bad_request', `${p} is not KEY=VALUE`, 'host-now env <name> KEY=VALUE');
      env[p.slice(0, at)] = p.slice(at + 1);
    }
    if (!pairs.length && !unset.length)
      die(EXIT.buildFailed, 'bad_request', 'nothing to change',
        'host-now env <name> KEY=VALUE   or   host-now env <name> --unset KEY');
    // A value on argv is visible in `ps` and in shell history, so accept it from a pipe as well:
    //   printf '%s' "$SECRET" | host-now env my-api STRIPE_SECRET_KEY=-
    for (const key of Object.keys(env)) {
      if (env[key] === '-' && !process.stdin.isTTY) {
        try { env[key] = readFileSync(0, 'utf8').replace(/\n$/, ''); } catch { /* keep the dash */ }
      }
    }
    const r = await call('POST', `/sites/${name}/env`, { env, unset }, k.key);
    if (r.code) die(EXIT.buildFailed, r.code, r.message ?? 'could not change the environment', r.next);
    const changed = [...(r.set ?? []), ...(r.unset ?? []).map((x) => `-${x}`)];
    const tail = r.changed === false ? '' : '\n  values are not echoed; host-now status shows when the new container is live';
    out(`${name}: ${changed.length ? `changed ${changed.join(', ')}` : 'no change'}\n  ${r.note ?? ''}${tail}`,
        { ...r, values: undefined });
    break;
  }

  case 'deploy': {
    // Retry a server build without inventing a commit. Also repairs a clone that failed for a
    // reason that was never the customer's code, such as an expired installation token.
    const k = keySource();
    if (!k) die(EXIT.notSetUp, 'not_set_up', 'no key on this machine', `host-now login, or ask for one: ${INVITE}`);
    const name = args[1] ?? siteName();
    if (!name) die(EXIT.notSetUp, 'no_name', 'deploy needs a site name', 'host-now deploy <name>');
    const r = await call('POST', `/sites/${name}/deploy`, {}, k.key);
    out(`${r.site}: ${r.note ?? 'deploying'}`, r);
    break;
  }
  case 'status': {
    const k = keySource();
    if (!k) die(EXIT.notSetUp, 'not_set_up', 'no key on this machine', `host-now setup, or ask for one: ${INVITE}`);
    const list = await call('GET', '/sites', null, k.key);
    if (!list.length) { out('no sites yet', []); break; }
    out(list.map((s) => `${s.state.padEnd(8)} ${s.url}`).join('\n'), list);
    break;
  }
  case 'help':
  case undefined:
    console.log(`host-now

  login                      sign in with GitHub and save a key for this machine
  setup [key]                check a key and save it; reads stdin or HOST_NOW_KEY if omitted
  connect <key>              same, but pin the key to this project
  whoami                     which workspace, how many sites, key expiry

  github                     connect a GitHub App, for deploying private repos
  web <name> <owner/repo>     deploy a repo as a running container (needs a Dockerfile)
    --db                        also create a Postgres, TLS on 443, its own certificate
    --port N                    the port the container listens on (default 3000)
    --branch NAME               deploy a branch other than the default (staging)
    --env KEY=VALUE             an environment variable (repeatable; values never shown)
  publish <name> [dir]       upload a STATIC site (html/css/js/images)
  domain <name> [host]       attach <name>.host.abslm.nl, or [host] for your own domain
  env <name> KEY=VALUE       change an environment variable and redeploy, keeping the database
    --unset KEY                remove one;  KEY=- reads the value from stdin instead of argv
  deploy <name>              rebuild a server site without a new commit
  status                     every site this key can see
  db <name>                  the connection strings for a site's database
  stop <name>                take a site down, keeping its files
  down <name> --yes          delete the site, its container and its database

  ${'  '}A database comes with ONE url, on port 443. The database holds its own publicly trusted
  ${'  '}certificate and ends the TLS itself, so the app and your laptop use the same string.

  exit: 0 ok  1 not set up  2 unreachable  3 key rejected  4 failed  5 expired`);
    break;
  default:
    die(EXIT.notSetUp, 'unknown_command', `unknown command: ${cmd}`, 'host-now help');
}
