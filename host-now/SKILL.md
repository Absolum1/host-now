---
name: host-now
description: Deploy a static site, or run a repository as a container with a Postgres and its own publicly trusted TLS certificate, and get the exact DNS record for your own Cloudflare. Use when asked to "deploy this site", "publish this website", "put this online", "host this for me", "deploy my API", "deploy this repo", "run this in Docker", "give me a database for this", "deploy via host-now", "make this live", "give me a URL for this site", "connect GitHub so I can deploy a private repo", "make a staging version", "why did my deploy fail", or when the user supplies a host-now key (`hn_live_...`) and wants their project deployed. Also use when asked which Cloudflare record makes a deployed site answer.
metadata:
  author: host-now
  version: "2.1.0"
---

# host-now

Put a site or a server online on host-now with one command, and get the DNS record to create in
**your own** Cloudflare. You need one key. You do not need an account with us, a dashboard, or our
credentials.

```
every site   https://<name>.host.abslm.nl     certificate issued, attached, DNS handled by us
own domain   <your-domain>                    you create ONE A record, we issue the certificate
database     postgresql://...@<name>-db.host.abslm.nl:443/db?sslmode=require
```

## 1. Get a key

Throughout this document `host-now <verb>` means `node bin/host-now.mjs <verb>`, run from the skill
directory, or the bare command if the CLI is installed on the `PATH`.

The key is `hn_live_...`, 56 characters, and it is the only credential. Store it once:

```bash
node bin/host-now.mjs setup hn_live_...        # writes ~/.host-now/keys.json, mode 600
node bin/host-now.mjs whoami                   # workspace, site count, expiry
```

`setup` takes the key as an argument, which lands it in your shell history. If that matters, put it in
the environment instead and skip the argument:

```bash
HOST_NOW_KEY=hn_live_... node bin/host-now.mjs whoami
```

Precedence is `HOST_NOW_KEY`, then `./.host-now/key`, then `~/.host-now/keys.json`. Keys last a
year. A key can only touch its own workspace.

`host-now connect <key>` is `setup` plus one difference: it writes `./.host-now/key` in the current
project instead of the machine-wide file, so two projects can hold two different keys.

`host-now login` signs in with GitHub instead, and it does not replace a key you already hold: when this
machine has one, the login **attaches the GitHub identity to that same workspace** and keeps the key
where it is. That is what a private repository needs. It prints a short code, you enter it at
`https://github.com/login/device`, and it finishes on its own. A machine with no key gets a new, empty
workspace named after the login, so set the key first if someone handed you one.

## 2. Pick a shape

| You have | Use | What it becomes |
|---|---|---|
| a folder of html/css/js | `publish` | files served from our origin |
| a repo with a `Dockerfile` | `web` | a container, rebuilt on push |
| either, plus a database | add `--db` | a Postgres, TLS on port 443, its own certificate |

### A static site

Build first, then publish the **output** directory:

```bash
node bin/host-now.mjs publish my-site dist
```

* `index.html` must exist at the top level of the directory.
* Only web assets are uploaded (`html css js mjs json txt xml svg png jpg jpeg webp gif ico woff
  woff2 ttf otf map wasm webmanifest avif csv`), 8 MB per file.
* Dotfiles and `node_modules` are skipped, so publishing a source tree does not work.

Both URLs answer: a preview at `https://api.host.abslm.nl/s/<name>/` and the real one at
`https://<name>.host.abslm.nl`.

### A container from a repo

```bash
node bin/host-now.mjs web my-api owner/repo
node bin/host-now.mjs web my-api owner/repo --db --port 8080 --env API_KEY=abc
```

| flag | meaning |
|---|---|
| `--db` | also create a Postgres, and inject `DATABASE_URL` into the container |
| `--port N` | the port the container listens on (default `3000`) |
| `--branch NAME` | deploy a branch other than the repository default |
| `--env KEY=VALUE` | an environment variable, repeatable |

* The repo needs a `Dockerfile` at its root. Nothing is uploaded: we clone and build.
* The branch is read from GitHub, so `main` or `master` both work without being told.
* Environment values are never readable once set. `GET /sites/<name>` shows `KEY: "<set>"`, which
  means configured. Verify a secret by what the app does, not by reading it back.
* A deploy is not finished when the command returns `201`. It is finished when the hostname answers
  200. `web` waits and tells you either way.

### A staging copy

The same repo on another branch, under another name. Nothing is shared between them:

```bash
node bin/host-now.mjs web my-app-staging owner/repo --branch staging --db
```

Do this **first** and publish the real name as a second, deliberate step. A staging site has its own
empty database; there is no copy of production data, because there are no backups of it.

### Everything else

```bash
host-now status                 # every site this key can see, with its state
host-now stop my-api            # take it offline, keep the files and the database
host-now down my-api --yes      # delete the site, its container and its database
```

### Change a variable without deleting anything

```bash
host-now env my-api STRIPE_WEBHOOK_SECRET=whsec_...          # set or replace
printf '%s' "$SECRET" | host-now env my-api STRIPE_SECRET_KEY=-   # value from stdin, not argv
host-now env my-api --unset OLD_FLAG                          # remove one
```

It merges into the site's stored block, keeps `DATABASE_URL` from the site's own database, and rebuilds
the container. The database, its data and every hostname stay exactly as they are, which is the whole
point: **never** use `down` followed by `web` to change a variable, because `down` deletes the database and
forgets a custom hostname. The command prints variable names, never values.

## 3. Push to deploy

Once a site exists, a push to its branch redeploys it. Measured end to end: **67 seconds** from `git
push` to the new code answering.

* the service reads each watched repository's branch head every **60 seconds** and redeploys when it
  moves, so the wait is up to a minute and it is the same for public and private repos;
* a **private** repo needs `node bin/host-now.mjs github` once, so the service is allowed to read it.
  Without that, the repository answers 404 and nothing is watched.

Push-to-deploy keeps the environment and the database. It does not need a key.

## 4. Your own domain

One record, in **your** Cloudflare zone:

| Type | Name | Content | Proxy |
|---|---|---|---|
| `A` | `@` or `app` | `63.250.54.35` | **Proxied** (orange) |

Then set SSL/TLS mode to **Full** and run:

```bash
node bin/host-now.mjs domain my-site example.com
```

This works for a static site and for a container site. The hostname is attached to whichever application
serves that site, at that site's own port, so a container does not have to listen on 3000.

One thing to know before you switch on **Full (strict)**: while the record is proxied by Cloudflare, the
browser sees Cloudflare's certificate and the site is fine, but the **origin** can still be answering with
Traefik's placeholder. Check the origin rather than the browser:

```bash
echo | openssl s_client -connect 63.250.54.35:443 -servername app.example.com 2>/dev/null \
  | openssl x509 -noout -subject
```

`CN=TRAEFIK DEFAULT CERT` means the origin certificate has not been issued. Leave the mode on **Full**,
which accepts it, and only choose Full (strict) once that command prints your hostname.

Two mistakes produce the same symptom, a browser warning with `TRAEFIK DEFAULT CERT`:

* **a grey-cloud CNAME** to `<name>.host.abslm.nl` instead of a proxied A record, or
* **SSL mode Flexible** instead of Full.

A database hostname is the exception: `<name>-db.example.com` stays **DNS-only (grey)**, because the
database terminates TLS itself with its own certificate and a proxy in between breaks that chain.

## 5. The database

```bash
node bin/host-now.mjs db my-api
```

You get **one** URL, and it is the same string for the app and for your laptop:

```
postgresql://app:<password>@my-api-db.host.abslm.nl:443/<database>?sslmode=require
```

Port 443, because the database holds its own publicly trusted certificate and ends TLS itself. Pass it
to the app the same way you pass it to `psql`. There is no second internal URL to discover.

A database requires a registered key: an anonymous key cannot create one.

## 6. What it will not do

| Limit | Value |
|---|---|
| Sites per key | three by default; ask the operator if you need more |
| Memory per container | 2 GB |
| CPU per container | 2 cores |
| Inbound ports | 443 only (80 redirects). Your container's own port is not reachable |
| Email | **not possible.** Ports 25, 465 and 587 are blocked at the firewall for every container |

No email means no SMTP in any direction: no mail server, no relay, no `nodemailer` over 587. An HTTP
email API on port 443 works normally, and is the supported way to send mail.

Names are 3 to 30 characters of `a-z`, `0-9` and `-`, starting and ending with a letter or digit. A
set of names is reserved (`api`, `www`, `mail`, `admin`, `docs`, `status` and similar), because each
site claims `<name>.host.abslm.nl`.

## 7. Look here before you touch anything

| Safe: only reads | Changes something: ask the user first |
|---|---|
| `whoami`, `status`, `db <name>`, `help` | `web`, `publish` (creates or replaces a site) |
| `GET /sites`, `GET /sites/<name>` | `deploy`, `stop` (restarts or stops a running container) |
| | `down`, `domain` (deletes, or changes a hostname) |

`down` refuses to run without `--yes`. That is deliberate. Never add `--yes` on the user's behalf
without an explicit instruction to delete.

## 8. When it does not work

Read the build log before calling anything "broken". A `502` is the running site, not the build: the
log is the authoritative answer, and a build that succeeded can still be followed by a failed deploy.

| Symptom | Cause | Do this |
|---|---|---|
| `502` on a site that used to work | the last deploy failed | `host-now status`, then `host-now deploy <name>` |
| `ERR_TLS_CERT_ALTNAME_INVALID` or a red browser warning | grey-cloud record, or SSL mode not Full | fix the record and the mode (section 4) |
| `TRAEFIK DEFAULT CERT` in the certificate | the same two mistakes | same |
| `000` from curl | DNS not resolvable yet, or no certificate yet | check `dig +short @1.1.1.1 <host>`, wait 30s |
| `remote: Invalid username or token` | our clone credential expired while the build was pending | `host-now deploy <name>` (it re-mints first) |
| `{"code":"key_rejected"}` | key wrong, revoked, or expired | `host-now whoami`, then get a new key |
| `{"code":"quota"}` | the site allowance is reached | `host-now down <name> --yes`, or ask for more |
| `{"code":"reserved"}` | that name is not a tenant's to take | pick another, for example `<project>-app` |
| `{"code":"name_taken"}` | someone already has that name, possibly another workspace | pick another |
| `{"code":"db_needs_identity"}` | an anonymous key tried to create a database | use a registered key |
| `{"code":"deploy_failed"}` | the build or the start failed | read the build log, then `host-now deploy <name>` |
| `device_flow_disabled` | GitHub sign-in is switched off for our App | use `setup <key>` for now |

## 9. Without the CLI

Everything the CLI does is one JSON API, and the key is the only credential:

```bash
curl -H "Authorization: Bearer $HOST_NOW_KEY" https://api.host.abslm.nl/me
curl -H "Authorization: Bearer $HOST_NOW_KEY" https://api.host.abslm.nl/sites
curl -X POST -H "Authorization: Bearer $HOST_NOW_KEY" -H 'content-type: application/json' \
  -d '{"name":"my-api","kind":"server","repo":"owner/repo","port":3000,"db":true,
       "env":{"API_KEY":"abc"},"branch":"staging"}' \
  https://api.host.abslm.nl/sites
```

`POST /sites` answers immediately with `state: "provisioning"` and provisions in the background.
Poll `GET /sites/<name>` until `state` is `live` (or `failed`/`error`), then confirm with `curl`.

## 10. Rules for an agent using this skill

* **Do not claim a site is live until it returns 200.** `201 Created` is not a deploy. Neither is
  `state: "deploying"`.
* **Read the build log before diagnosing.** A successful build and a failed deploy look identical from
  outside.
* **Never print a key in a command, a file, or a transcript.** It belongs in `~/.host-now/keys.json` or
  `HOST_NOW_KEY`.
* **Never run `down` without an explicit instruction to delete.** It removes the container, its
  database and its files.
* **`host-now deploy <name>` is the first repair to try** on a failed deploy: it rebuilds without
  needing a new commit, and refreshes the clone credential.
* **Do not report a database value you cannot see.** `<set>` means configured, not blank.
* **Staging before production.** Deploy the branch to `<name>-staging` first when the user has not
  asked for production.
