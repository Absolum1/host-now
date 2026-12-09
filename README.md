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
node host-now/bin/host-now.mjs setup hn_live_...      # the key you were given
node host-now/bin/host-now.mjs whoami
node host-now/bin/host-now.mjs publish mysite dist    # build first
```

That prints a preview URL that works immediately, plus the `A` record to create in your
Cloudflare account (`63.250.54.35`, **DNS only / grey cloud**).

## Requirements

Node.js 18 or newer. No dependencies, no install step, nothing to build.

## What it can and cannot do

Your key is scoped to your own workspace. It can publish, list, re-publish and stop your own
sites, and it cannot see or touch anyone else's.

Attaching a public hostname to a real domain is done by the operator, because it needs
their Cloudflare and routing credentials. Send them the hostname you want. Your key never
carries operator credentials, by design.

## DNS, in one table

| Field | Root | Subdomain |
|---|---|---|
| Type | `A` | `A` |
| Name | `@` | `app` |
| IPv4 address | `63.250.54.35` | `63.250.54.35` |
| Proxy status | DNS only (grey cloud) | DNS only (grey cloud) |

`@` gives `example.com`. `app` gives `app.example.com`. Proxy **must** be off: the
certificate is issued per hostname over an HTTP-01 challenge on port 80, and a proxied
record answers instead, so you get `TRAEFIK DEFAULT CERT` rather than a real certificate.
