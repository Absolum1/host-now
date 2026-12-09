---
name: host-now
description: Deploy a website or static site to host-now and get the DNS records to create in your own Cloudflare. Use when asked to "deploy this site", "publish this website", "put this online", "host this for me", "deploy via host-now", "make this live", "give me a URL for this site", or when the user supplies a host-now key (`hn_live_...`) and wants their project deployed. Also use when asked which Cloudflare record to create to make a deployed site work.
---

# host-now

Publishes a website and tells you the exact DNS record to create in **your own** Cloudflare
account. You need one key, given to you by whoever runs the host-now service.

Base URL: `https://api.host.abslm.nl`

## What you are doing

```
your key  ->  publish files  ->  a working preview URL
                             ->  a hostname you attach in your Cloudflare
```

You do **not** need an account, a dashboard, or our credentials. Your key can only touch
your own workspace.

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

## Commands

| Command | Does |
|---|---|
| `setup <key>` | check a key and save it |
| `whoami` | which workspace, how many sites, when the key expires |
| `publish <name> <dir>` | upload a static site, print the preview URL |
| `status` | what is deployed |
| `stop <name>` | take a site down |
| `republish <name>` | re-upload after a rebuild |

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
