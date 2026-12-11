---
name: host-now
description: Deploy a static site, or run a repository as a container (Postgres and secrets included), on host-now, and get the DNS records to create in your own Cloudflare. Use when asked to "deploy this site", "publish this website", "put this online", "host this for me", "deploy my API", "deploy this repo", "run this in Docker", "give me a database for this", "deploy via host-now", "make this live", "give me a URL for this site", "connect GitHub so I can deploy a private repo", or when the user supplies a host-now key (`hn_live_...`) and wants their project deployed. Also use when asked which Cloudflare record to create to make a deployed site work.
---

# host-now

Publishes a website and tells you the exact DNS record to create in **your own** Cloudflare
account. You need one key, given to you by whoever runs the host-now service.

Base URL: `https://api.host.abslm.nl`

## What this actually is

**Two shapes, one key.** A directory of files served as a website, or a repository built and run
as a container. Pick per project; everything else (key, hostname, certificate, DNS) is identical.

```
your key  ->  publish a build output   ->  https://<name>.host.abslm.nl   (attached, cert issued)
          ->  or point a repo at it    ->  https://<name>.host.abslm.nl   (built, run, cert issued)
```

You do **not** need an account, a dashboard, or our credentials. Your key can only touch
your own workspace.

**It can run your repository.** Give it a repo with a `Dockerfile` at the root and it builds
and starts a real container, with a hostname and a certificate:

```
POST /sites {"name":"my-api","kind":"server","repo":"owner/repo"}   ->  state: "deploying"
~45s later: https://my-api.host.abslm.nl/  200, from inside the container
```

The branch is read from GitHub, so you do not have to say `main` or `master`. A public repository
needs no credential; nothing is uploaded and no image is pushed, the box clones and builds.

If your project is a static build (no server process), publish the build output instead with
`publish`; that is faster and cheaper. If it needs to *run*, use `kind:"server"` above.

Deploying is not instant: the reply says `state:"deploying"` and the hostname answers about 45
seconds later. Poll the site's own `/health` until it returns 200 rather than declaring success on
the 201.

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
# kappetein  1 site(s)  key from machine  expires 2027-12-09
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

**Both URLs work.** Uploading attaches `<name>.host.abslm.nl` and issues its certificate with no
further step, so it serves your files over HTTPS within about half a minute. Measured:

```
POST /sites/docstruth/files  ->  domain:{ok:true, created:true}
https://docstruth.host.abslm.nl/        ->  200
certificate subject                     ->  CN=docstruth.host.abslm.nl
```

A `<name>.host.abslm.nl` name is *derived from the site name*, so you cannot choose it and you must
not pass it as `?host=`; the API answers `400 host.abslm.nl names are derived from the site name`.
Your own domain is a separate step, and that is step 3.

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
| Proxy status | **Proxied (orange cloud)** |
| TTL | Auto |

**Subdomain**

| Field | Value |
|---|---|
| Type | `A` |
| Name | `app` |
| IPv4 address | `63.250.54.35` |
| Proxy status | **Proxied (orange cloud)** |
| TTL | Auto |

So `@` gives `example.com`, and `app` gives `app.example.com`, both pointing at `63.250.54.35`.
Substitute your own domain for `example.com`; the shape does not change.

**Use the orange cloud.** This is not a preference; it is the only setting that works on a zone we
do not control, and it is what our own working names do NOT need but every customer name does.

Why, measured on this host:

* With the proxy **on**, Cloudflare terminates TLS and serves its own certificate for your domain,
  then connects to us over HTTPS. `https://new.linqyou.com` answers 200 with a valid
  `CN=linqyou.com` certificate. This is a confirmed working deployment, not a theory.
* With the proxy **off**, the browser reaches our Traefik directly, which only has a certificate
  for names we explicitly issue. Anything else shows `CN=TRAEFIK DEFAULT CERT` until issuance
  succeeds, and issuance on a customer zone has been unreliable here: port 80 answers a `308` to
  HTTPS even for `/.well-known/acme-challenge/`, so the HTTP-01 challenge does not complete.
  `new.linqyou.com` sat in exactly that state, presenting `TRAEFIK DEFAULT CERT` while serving the
  right files, until the record was set to proxied.

Our own names (`linqyou.host.abslm.nl`, `crtest2.host.abslm.nl`) are grey-cloud and do have
certificates, because we issue those ourselves on `host.abslm.nl`. That exception is why older
guidance said grey. For a domain in your own Cloudflare account, use orange.

If you use orange, set your zone's SSL/TLS mode to **Full**. Not Flexible: our origin answers
`308 -> https`, so Flexible loops. Not Full (Strict): our origin certificate is not issued for your
hostname, so Strict fails to validate.

Two things that fail silently:

* **Grey cloud on a customer domain** gives `TRAEFIK DEFAULT CERT`. It looks like a deploy problem
  and is not.
* **Do not point `@` at this IP if the domain also receives mail.** It hands the whole domain to
  this server and breaks email. A subdomain is the safe default.

**Attaching the hostname is yours to do.** Your key can attach a hostname to your own site; you do
not need us:

```bash
curl -sS -X POST "https://api.host.abslm.nl/sites/<name>/domain?host=app.example.com" \
  -H "Authorization: Bearer $HOST_NOW_KEY"
```

`?host=` must be a **query parameter**. In a JSON body it is silently ignored and you get the default
`<name>.host.abslm.nl` back, which looks like nothing happened.

Once attached, verify:

```bash
curl -sS -o /dev/null -w '%{http_code}\n' https://app.example.com/
echo | openssl s_client -connect app.example.com:443 -servername app.example.com 2>/dev/null \
  | openssl x509 -noout -subject
# with the proxy on, expect subject=CN=example.com (Cloudflare's own cert)
```


## GitHub: log in with the App, or use a public repo

Two ways in, and you can pick either per repository.

**A public repository needs nothing.** The box clones it over HTTPS anonymously. No login, no key,
no installation. This is the shortest path and the one to try first.

**A private repository needs the GitHub App.** The customer logs in once and chooses which repos the
App may see:

```bash
node bin/host-now.mjs github
```

That prints a URL. Opening it goes to GitHub's own install screen:

```
https://api.host.abslm.nl/github/connect?key=hn_live_...
   -> github.com/apps/<the host-now App>/installations/new   (customer picks repositories)
   -> back to our /github/setup with an installation id, stored against their tenant
```

The App's slug is whatever the operator registered; `/github/connect` resolves it from GitHub each
time, so it stays correct if the App is renamed. Do not hardcode it.

What the customer sees and grants:

| | |
|---|---|
| Permissions requested | `contents: read`, `metadata: read` |
| What we can do | read the code, know when it changes |
| What we cannot do | write, push, open issues, read org members, or see any repo outside the installation |
| Who revokes it | the customer, at `github.com/settings/installations`, without telling us |
| What we store | the installation id. No password, no personal access token. |

Per deploy we mint a short-lived installation token (JWT, 9-minute expiry) and use it only for the
`git clone`. Nothing long-lived is stored, and a token that leaks is useless within the hour.

If you do not want to grant anything, use a public repository. Do not generate a deploy key, do not
ask for a personal access token, and do not ask for an account password.

**Push to deploy works either way.** Commit and push your branch from any machine, on any clone:

* a **public** repo is polled every 60 seconds; the platform compares the branch head with the sha it
  built and redeploys when they differ;
* a **private** repo with the App installed also sends a signed push webhook, which redeploys
  immediately instead of waiting for the poll.

Verified from a separate clone: pushed `ba39382`, site served the new version 80 seconds later, with
zero webhooks installed on the public repo. The webhook path is signature-checked (`X-Hub-Signature-256`)
and an unsigned post is refused with `401 no_signature`.

## What is not available

Stated plainly so an agent does not spend an hour waiting for something to appear:

| Thing | Status |
|---|---|
| Repo / Dockerfile / container deploy | **works.** `kind:"server"` + `repo` builds and starts a container; see the three answers below. |
| Databases (`db:true`) | **works, and is reachable from anywhere.** A Postgres container with TLS on **port 443** at `<name>-db.host.abslm.nl`, holding its own publicly trusted certificate. One URL for the app and for a laptop, CI or GUI client. |
| Environment variables or secrets | **works.** Pass `"env":{...}`; values are applied to the container and never echoed back, GET returns `<set>`. |
| Push-to-deploy (git push rebuilds) | **works.** Public repos are polled (~60s); private repos with the App installed also get a signed push webhook. No GitHub access is required for a public repo. |
| GitHub App login | **works**, for private repos. `host-now github` -> GitHub install screen -> installation id stored per tenant. Public repos need none of it. |
| A wildcard certificate | not available. Certificates are per hostname, HTTP-01, so each name is attached and issued separately. |
| `*.host.abslm.nl` | **works.** Attached and issued automatically on publish or deploy; you cannot choose the name, it derives from the site name. |

A **static** site is created immediately (`state:"live"`). A **server** site is
`state:"deploying"` while the container builds; it becomes live when the hostname answers, usually
about 45 seconds. If it stays `deploying` for minutes, look at the build, do not wait longer.

## Answers to the three questions developers actually ask

Each answer below was run against the live API with a customer key, not the master key.

### 1. "How do I deploy my app (a Bun API in one Docker container) with `web`? How does the code or image get uploaded?"

**Use `web`.** It deploys a repository as a container:

```bash
node bin/host-now.mjs web my-api owner/repo --db --env APP_MODE=production
```

`web` is a thin wrapper over the call below, and it waits for the hostname to answer before it
claims success. Calling the API directly is the same thing:

```bash
curl -sS https://api.host.abslm.nl/sites \
  -H "Authorization: Bearer $HOST_NOW_KEY" \
  -H 'content-type: application/json' \
  -d '{"name":"my-api","kind":"server","repo":"owner/repo"}'
```

Your repo needs a `Dockerfile` at the root listening on port 3000 (or pass `"port":8080`).

The reply is `state: "deploying"` with an `appId` and a URL. About 45 seconds later:

```
GET https://my-api.host.abslm.nl/          -> 200, your HTML
POST https://my-api.host.abslm.nl/api/...  -> your handler runs
```

It is a real container. A stateful counter keeps its value across requests, which a static host
cannot do.

**Nothing is uploaded and no image is pushed.** The box clones the repository and builds the
`Dockerfile` itself. That is why the commands are `application.saveGitProvider` then
`application.saveBuildType` then `application.deploy`, not `docker push`.

### 2. "How do I get Postgres with `db:read` / `db:write`, and where is the connection URL?"

Add `"db":true` to the same call:

```bash
curl -sS https://api.host.abslm.nl/sites \
  -H "Authorization: Bearer $HOST_NOW_KEY" -H 'content-type: application/json' \
  -d '{"name":"my-api","kind":"server","repo":"owner/repo","db":true}'
```

The reply includes

```json
"db": {"containerHost":"my-api-db-ausebg","port":443,"database":"my_api","user":"app",
       "password":"...",
       "externalUrl":"postgresql://app:...@my-api-db.host.abslm.nl:443/my_api?sslmode=require",
       "internalUrl":"postgresql://app:...@my-api-db.host.abslm.nl:443/my_api?sslmode=require",
       "externalHost":"my-api-db.host.abslm.nl","tlsMode":"end-to-end",
       "certExpiresAt":"2027-03-10T12:27:17.000Z"}

**There is one URL, and it is the same one for the application and for you.** It is an ordinary
Postgres URL on **port 443**, so Prisma, `psql`, DBeaver and CI accept it with no tunnel and no
extra port:

```
psql "postgresql://app:...@my-api-db.host.abslm.nl:443/my_api?sslmode=require"
-> connected as app
```

Why 443: this box accepts only 22/80/443 inbound, and even a Docker-published port is filtered
(measured on a database publishing `0.0.0.0:15432`). Traefik already owns 443, so a TCP router
matches the hostname (`HostSNI`).

**Traefik does not decrypt it.** The router is `tls.passthrough`, and the database holds its own
**Let's Encrypt certificate** for `<name>-db.host.abslm.nl`, issued over DNS-01 through the
Cloudflare API and renewed by the API about thirty days before it expires. That means:

* the bytes are encrypted *inside* the host as well, on a Docker network that unrelated projects
  share, so nothing on the box can read a customer's database traffic;
* every stock client validates it with no configuration: `sslmode=require` works, and
  `sslmode=verify-full&sslrootcert=system` proves the chain against the system store;
* `pg_hba` is `hostssl ... scram-sha-256` plus `hostnossl ... reject`, so a plaintext connection is
  refused rather than quietly accepted.

The application reaches it over 443 by the same public hostname. That is deliberate: a second,
internal, unverified path is exactly how a "secure" setup ends up with one plaintext connection.
The cost is honest and worth stating: the database is reachable only through Traefik, so if Traefik
is down the app cannot reach its database either.

### 2a. Getting a key at all

`host-now login` is the only self-serve way in, and it requires GitHub. Two things follow from that:

* **One GitHub account is one tenant.** The account is what a plan, an invoice and a quota attach to,
  so logging in again returns a key for the same account rather than creating a second one.
* **The key is a credential, the account is the customer.** Keys can be rotated by signing in again;
  sites, databases and billing stay put.

If a customer needs the older flow, or you are the operator minting for a test, `host-now setup <key>`
still works with a key handed over directly.

### 2b. What a container is not allowed to be

**Not a mail server, and not a way to send mail.** Ports 25, 465 and 587 are intended to be closed on
this host; do not tell a customer they can send mail from a container here. Inbound mail is
impossible anyway, because only 80 and 443 are routed, but outbound is a firewall question and not a
guarantee of this product.

**Every container runs under a hard ceiling.** Anonymous 256MB and 0.25 CPU; a registered tenant
2GB and 2 CPU. A container that needs more is a conversation, not a flag: the ceiling exists because
the host is shared, and one tenant does not get to decide how much CPU exists.

### 2c. When a deploy fails, retry it

`host-now deploy <name>` re-runs the build without needing a new commit. It also refreshes the clone
credential first, so it repairs the failures that are never the customer's code.

Read the build log before calling anything "broken". On 2026-12-11 `linqyou-app` returned 502 and had
been "deploying" for hours: the Docker build had **succeeded**, and the failure was further down, in
the deploy step. A 502 is the running site, not the build.

The two non-code failures worth recognising:

* **`remote: Invalid username or token`.** A private repo is cloned with a GitHub App installation
  token, and those expire after one hour. Every deploy now mints a fresh one; `host-now deploy`
  retries a build that failed while holding an expired one.
* **A site stuck at `deploying` while it serves.** That was a real bug, fixed: the state now settles
  to `live` or `error` once the platform finishes, and `commit` is recorded for private repos too.

### 3. "How do I set environment variables (secrets) for a server site?"

Pass an `env` object with the deploy:

```json
{"name":"my-api","kind":"server","repo":"owner/repo",
 "env":{"DATABASE_URL":"postgresql://...","STRIPE_KEY":"sk_live_..."}}
```

They are written into the container before it starts. Reading the site back returns the **names**
with the values redacted:

```
GET /sites/my-api  ->  {"env":{"STRIPE_KEY":"<set>","DATABASE_URL":"<set>"}}
```

`<set>` means the variable is configured; it never tells you the value, even to the key that set it.
Check behaviour, not ciphertext.

### Deleting, and the one bug to know about

`DELETE /sites/<name>` removes the record, the container and the database. If you see `502` on a
hostname that has an app, suspect a duplicate app claiming the same hostname before doubting the
code: that was a real bug here, and clearing the duplicate fixed it.

## Commands

| Command | Does |
|---|---|
| `setup <key>` | check a key and save it |
| `connect <key>` | same, but pin the key to this project (`--workspace`) |
| `whoami` | which workspace, how many sites, when the key expires |
| `github` | print the URL that installs the GitHub App, for private repos |
| `db <name>` | print both connection strings for a site's database |
| `web <name> <owner/repo>` | build and run a repository; `--db`, `--port N`, `--env K=V` |
| `publish <name> [dir]` | upload a static site, print the preview and live URLs |
| `domain <name> [host]` | attach `<name>.host.abslm.nl`, or `[host]` for your own domain |
| `status` | what is deployed |
| `stop <name>` | take a site down, keeping its files |
| `down <name> --yes` | delete the site, its container and its database |
| `republish` | re-upload static sites after an origin redeploy |

`web` deploys as `kind:"server"`, with `--db` for a Postgres container and `--env KEY=VALUE` for
environment. `github` exists and is documented above; it is only needed for a private repo.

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
* **Never report a deploy as done without `curl` returning 200.** `state:"deploying"` is not a
  deploy yet; poll `/health` on the site hostname until it answers.
* **Push to deploy works, so you may say so.** It takes about 60-90 seconds; the site is not
  updated the instant you push. Tell a customer to wait for it rather than redeploying by hand.
* **There is one database URL.** `externalUrl` and `internalUrl` are the same string: port 443,
  publicly trusted certificate, used by the app and by you alike.",
* **A secret's value is never read back.** `<set>` means it is configured. Verify a secret by what
  the app does, never by fetching it.
* **`502` on a hostname that has an app is usually a duplicate app**, not broken code.
