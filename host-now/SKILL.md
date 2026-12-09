---
name: host-now
description: Deploy a website or static site to host-now and get the DNS records to create in your own Cloudflare. Use when asked to "deploy this site", "publish this website", "put this online", "host this for me", "deploy via host-now", "make this live", "give me a URL for this site", or when the user supplies a host-now key (`hn_live_...`) and wants their project deployed. Also use when asked which Cloudflare record to create to make a deployed site work.
---

# host-now

Publishes a website and tells you the exact DNS record to create in **your own** Cloudflare
account. You need one key, given to you by whoever runs the host-now service.

Base URL: `https://api.host.abslm.nl`

## What this actually is

**A static host.** You give it a directory of files, it serves them. That is the whole
product today.

```
your key  ->  publish a build output  ->  a preview URL that works immediately
                                      ->  <name>.host.abslm.nl once attached
```

You do **not** need an account, a dashboard, or our credentials. Your key can only touch
your own workspace.

**It does not run your repository.** There is no Dockerfile build, no server process, no
database, no environment for a Node/Python/PHP app. If your project needs a build step, run
that build yourself and publish the **output** (usually `dist`, `build` or `out`). If your
project needs a running server, this is the wrong product for it today.

Do not point an agent at a repo and expect a deployment. Repo and container deploys return a
plan only: the API answers with `state: "planned"` and **creates nothing**, so there is
nothing to wait for and no URL that will start working. See "What is not available" below.

## Step 1: set up the key

```bash
node bin/host-now.mjs setup hn_live_...
```

This checks the key against the API and writes it to `~/.host-now/keys.json` (mode 600).
Alternatively set `HOST_NOW_KEY` in the environment, or put it in `./.host-now/key` to pin
it to one project. Precedence is: environment, then `./.host-now/key`, then `~/.host-now/keys.json`.

Confirm:

```bash
node bin/host-now.mjs whoami
# kappetein  0 site(s)  key from machine  expires 2027-12-09
```

## Step 2: publish

Build first, then publish the **output** directory, not the source tree:

```bash
node bin/host-now.mjs publish <name> dist
```

* `<name>` is 3 to 30 characters of `a-z`, `0-9` and `-`. It is the site's identity.
* The directory must contain `index.html` at its top level.
* Only web assets are uploaded (`html css js mjs json txt xml svg png jpg webp gif ico
  woff woff2 ttf otf map wasm webmanifest avif csv`), max 8 MB per file. Dotfiles and
  `node_modules` are skipped, so publishing a source tree will not work: build first.

It prints a preview URL that works immediately:

```
published: 12 files, 480 KB
  preview now:  https://api.host.abslm.nl/s/<name>/
  live:         https://<name>.host.abslm.nl
```

**The preview URL is the one that works today.** The `*.host.abslm.nl` hostname is a
placeholder until a real domain is attached (step 3); it does not have a valid certificate.

Verify before telling anyone it is done:

```bash
curl -sS -o /dev/null -w '%{http_code}\n' https://api.host.abslm.nl/s/<name>/
# expect 200
```

## Step 3: the Cloudflare record

To serve the site on a real domain, one `A` record in **your** Cloudflare account. There are
exactly two shapes and the values are identical:

**Root of the domain**

| Field | Value |
|---|---|
| Type | `A` |
| Name | `@` |
| IPv4 address | `63.250.54.35` |
| Proxy status | **DNS only (grey cloud)** |
| TTL | Auto |

**Subdomain**

| Field | Value |
|---|---|
| Type | `A` |
| Name | `app` |
| IPv4 address | `63.250.54.35` |
| Proxy status | **DNS only (grey cloud)** |
| TTL | Auto |

So `@` gives `example.com`, and `app` gives `app.example.com`, both pointing at
`63.250.54.35`. Substitute your own domain for `example.com`; the shape does not change.

Two things that fail silently:

* **Proxy must be OFF (grey cloud).** The certificate is issued per hostname over an
  HTTP-01 challenge, which needs port 80 to reach the origin. A proxied record answers
  instead, the challenge fails, and the browser shows `TRAEFIK DEFAULT CERT` instead of a
  real certificate.
* **Do not point `@` at this IP if the domain also receives mail.** It hands the whole
  domain to this server and breaks email. A subdomain is the safe default.

**Attaching the hostname is an operator action**, because it needs the operator's Cloudflare
and routing credentials, which your key deliberately cannot carry. Send them the hostname you
want and they will attach it. The CLI says this plainly rather than failing cryptically.

Once attached, verify:

```bash
curl -sS -o /dev/null -w '%{http_code}\n' https://app.example.com/
echo | openssl s_client -connect 63.250.54.35:443 -servername app.example.com 2>/dev/null \
  | openssl x509 -noout -subject
# expect: subject=CN=app.example.com
```

A `TRAEFIK DEFAULT CERT` subject means the record is proxied, or does not point at
`63.250.54.35`, or was created less than a minute ago.

## GitHub: nothing is connected, and no app will ask you

There is **no GitHub integration in this product today**. That is why nobody was ever asked
to install an app or approve a login: there is no app in the flow.

What would be involved, if repo deploys worked here:

* Dokploy deploys through a GitHub App (`github.com/apps/dokploy-2026-04-14-wnj8zo`). It is
  ours, installed on our repositories. A customer would have to install it on *their* repo
  and an organisation owner would have to approve it.
* The alternative is a read-only **deploy key**: we generate a keypair, you paste the public
  half into *Settings -> Deploy keys* with "Allow write access" unchecked. That is per-repo
  and revocable, and it is already how two of our own apps deploy.

**Neither is wired into this API.** The only place a GitHub provider would be configured is
inside the repo-deploy plan, and that plan never executes (below). So:

* do not ask a customer to install an app;
* do not ask for a deploy key;
* publish a build output directory instead.

If you were told to connect a repo, you were told wrong for the current product.

## What is not available

Stated plainly so an agent does not spend an hour waiting for something to appear:

| Thing | Status |
|---|---|
| Repo / Dockerfile / container deploy | **not implemented.** `POST /sites` with `kind:"server"` and a `repo` returns `state:"planned"` and creates no project, app or deploy. |
| Databases (`db:true`) | **not implemented.** The scope exists, no route consumes it. |
| GitHub App / deploy key / repo login | **not implemented.** No app, no prompt, no key. |
| Environment variables or secrets | not supported. |
| A wildcard certificate | not available. Certificates are per hostname, HTTP-01, so each name is attached and issued separately. |
| `*.host.abslm.nl` without an attach | returns `TRAEFIK DEFAULT CERT`, not your site. Use the preview URL or ask for the attach. |

"Planned" is not "in progress" and it is not a queue. A planned site never becomes live on
its own.

## Answers to the three questions developers actually ask

### 1. "How do I deploy my app (a Bun API in one Docker container) with `web`? How does the code or image get uploaded?"

**You cannot, today. There is no upload.** `web` posts a name and a port to the API, and the
API answers with a *plan*:

```
POST /sites {"kind":"server","port":3000}   ->  state: "planned"
```

`planned` means nothing was created. No container, no image, no build, no URL that will start
working. Verified against the live API: a `kind:"server"` site stays `"state":"planned"`
indefinitely, and `planFor()` — the only code that mentions a Dockerfile — is never executed;
the route that reaches it ends in `501 not_wired`.

There is also no registry, no `docker push` target, no git webhook (searching the deployed API
for webhook/HMAC handling returns zero hits). So "push code and it updates" does not happen.

Do not run `web`. Do not wait for a container. Publish the build output instead:

```bash
bun build ./src/index.ts --target bun --outdir ./dist
npx host-now publish myapp ./dist      # only works if the output is static
```

If your app needs to *run* (a Bun server, an API, a database connection), this product cannot
host it yet. Say so to whoever asked you to deploy here rather than retrying.

### 2. "How do I get Postgres with `db:read` / `db:write`, and where is the connection URL?"

**The scopes are decorative.** No route consumes them. Verified against the live API:

```
GET  /db                    -> 404 {"code":"no_route"}
POST /sites/<name>/db       -> 404 {"code":"no_route"}
```

A key can hold `db:read` and `db:write` and there is still nothing to call, and therefore no
connection URL to find. There is no `host-now db` command.

If you need a database, the honest options are:

* run Postgres yourself and point your app at it (`postgres://...` from your own provider);
* ask the operator to provision one for you in your Dokploy project. That is a manual,
  human task today, not something an agent can call.

One thing to know before asking: **this host only accepts connections on 22, 80 and 443.**
Verified from outside — 5432 and every published database port are filtered. So a database here
cannot be reached directly by a remote app over its native port. Options are a tunnel (ours
only, not something customers configure) or a proxied/TLS setup the operator arranges. Do not
promise a customer "direct Postgres access" without checking this with the operator first.

### 3. "How do I set environment variables / secrets for a server site?"

**There are no environment variables in this product.** No route reads or writes them:

```
GET  /sites/<name>/env      -> 404 {"code":"no_route"}
POST /sites/<name>/env      -> 404 {"code":"no_route"}
```

There is no `host-now env` command and no secret storage. Do not put a secret in a published
static file: everything you publish is served to the public.

If you need configuration, bake non-secret values into the build output at build time on your
own machine. Anything that must stay secret means the app has to run somewhere that supports
secrets, which is not here yet.

## Commands

| Command | Does |
|---|---|
| `setup <key>` | check a key and save it |
| `whoami` | which workspace, how many sites, when the key expires |
| `publish <name> [dir]` | upload a static site, print the preview URL |
| `domain <name>` | attach `<name>.host.abslm.nl` and issue a certificate |
| `status` | what is deployed |
| `stop <name>` | take a site down |

There is no command that deploys a repository, and no command that connects GitHub.

Every command accepts `--json` for a machine-readable result and a stable exit code:
`0` ok, `1` not set up, `2` unreachable, `3` key rejected, `4` build/upload failed,
`5` expired.

## Rules

* **Never change a DNS record for a hostname you were not asked about.** One site, one
  record.
* **Never publish a source tree.** Build, then publish `dist`, `build`, `out` or `public`.
* **Do not claim a site is live until `curl` returns 200.**
* **Never put the key in a file you commit.** `~/.host-now/keys.json` and `./.host-now/key`
  are where it belongs.
* **Never report a deploy as done without `curl` returning 200.** `state:"planned"` is not a
  deploy, and `live:` in old CLI output is not proof.
* **Never promise a server, container, database, secret or auto-deploy.** None of them exist
  in this API. If a task needs one, stop and tell the human it is not available yet instead of
  running a command that returns a plan.
