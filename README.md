# host-now

Deploy a website to host-now and get the exact Cloudflare record to create in your own
account. One key, no account with us, no dashboard.

## Install

The skill is the `host-now/` directory. Point your agent at it:

```bash
git clone https://github.com/Absolum1/host-now.git
```

Then tell your agent to read `host-now/SKILL.md`. For Claude Code and compatible harnesses:

```bash
mkdir -p ~/.agents/skills
ln -sfn "$PWD/host-now" ~/.agents/skills/host-now
```

## Use

```bash
node host-now/bin/host-now.mjs setup hn_live_...            # the key you were given
node host-now/bin/host-now.mjs whoami
node host-now/bin/host-now.mjs publish mysite dist          # a static site: build first
node host-now/bin/host-now.mjs web my-api owner/repo --db   # or run a repo as a container
node host-now/bin/host-now.mjs web my-api-staging owner/repo --branch staging   # staging copy
node host-now/bin/host-now.mjs github                       # only for a PRIVATE repo
```

`publish` and `web` both print a URL that works immediately: `<name>.host.abslm.nl` is attached and
its certificate issued for you. To use your own domain, add one `A` record in your Cloudflare
(`63.250.54.35`, **Proxied / orange cloud**) and then
`host-now domain mysite app.example.com`.

## Requirements

Node.js 18 or newer. No dependencies, no install step, nothing to build.

`host-now/SKILL.md` is versioned (`metadata.version`). It documents every command that
`host-now help` lists; if the two ever disagree, the one with the older version is wrong.

## What it can and cannot do

Your key is scoped to your own workspace. It can publish a static site, build and run a repository,
create a Postgres database for it, set environment variables, attach hostnames, and list, stop or
delete what it owns. It cannot see or touch anyone else's.

Attaching a hostname is yours to do, with your own key:
`host-now domain <name> [host]`. We never need your Cloudflare credentials, and your key never
carries ours.

## DNS, in one table

| Field | Root | Subdomain |
|---|---|---|
| Type | `A` | `A` |
| Name | `@` | `app` |
| IPv4 address | `63.250.54.35` | `63.250.54.35` |
| Proxy status | Proxied (orange cloud) | Proxied (orange cloud) |

`@` gives `example.com`. `app` gives `app.example.com`.

Proxy **on**, and set SSL/TLS mode to **Full**. Orange works because Cloudflare serves the
certificate for your domain itself. Grey fails on a zone we do not control: our origin answers
`308 -> https` even for the ACME challenge path, so HTTP-01 does not complete and the browser shows
`TRAEFIK DEFAULT CERT`. Full, not Flexible (our `308` loops it) and not Full (Strict) (we do not hold
a certificate for your hostname).
