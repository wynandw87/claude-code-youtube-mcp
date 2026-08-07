# YouTube MCP — remote deployment for claude.ai

Puts the 15-tool YouTube MCP server behind a public HTTPS endpoint that claude.ai can add as a
custom connector.

**One container, one secret, no DNS record, no new certificate, no login flow.** It mounts on a
path of a site Traefik already serves, so the only thing you supply is a YouTube API key.

Connector URL: **`https://growlyze.com/yt-mcp`**

```
Claude.ai ──HTTPS──> Traefik ──> /yt-mcp ──> youtube-mcp  (supergateway → stdio MCP server)
   from 160.79.104.0/21           ↑ ipAllowList: only Anthropic's range gets through
                                  ↑ existing growlyze.com cert, nothing else on the site touched
```

---

## 0. Secrets — this repo is public

The YouTube API key lives **only** in `deploy/.env` on the server. That file is gitignored
(`.env`, `.env.*`, with `!.env.example` re-included) and excluded from the Docker build context by
`.dockerignore`, so it never reaches git, the daemon, or an image layer. It reaches the container
as an environment variable at run time via `${YOUTUBE_API_KEY}` — the value is never written into
`docker-compose.yml`.

Confirm before your first push:

```bash
git check-ignore -q deploy/.env && echo "ignored"   # must print: ignored
git status --short                                  # deploy/.env must NOT appear
```

If a key ever does get committed, rotating it in Google Cloud Console is the fix — deleting the
file in a later commit does not remove it from history.

## 1. YouTube Data API v3 key

1. [Google Cloud Console](https://console.cloud.google.com/) → create a project.
2. **APIs & Services → Library** → search "YouTube Data API v3" → **Enable**.
3. **APIs & Services → Credentials → Create credentials → API key**.
4. **Edit the key → API restrictions → Restrict key → YouTube Data API v3.** Leave application
   restrictions as "None" (the calls come from your server, not a browser).

Free quota is **10,000 units/day**, and the costs are lopsided:

| Tool | Cost |
|---|---|
| `get_trending_videos`, `get_video_metadata`, `calculate_engagement`, `get_video_comments` | 1 unit |
| `search_videos`, `search_within_channel`, `get_channel_videos` (by view count) | **100 units** |
| `get_transcript`, `search_transcript`, `get_clean_transcript`, `get_most_replayed`, `parse_youtube_url` | 0 — these don't touch the API |

So ~100 searches/day, or ~10,000 trending/metadata lookups.

## 2. DNS — nothing to do

`growlyze.com` already resolves to the VPS and Traefik already holds a valid Let's Encrypt
certificate for it (SAN covers `growlyze.com` and `www.growlyze.com`). Mounting on the `/yt-mcp`
path reuses both, so there is no record to add and no certificate to issue.

The router matches `Host(growlyze.com) && PathPrefix(/yt-mcp)` at priority 1000 — narrow enough
that the rest of the site is untouched, high enough to beat a catch-all router already serving
that host.

> **One thing to check** before deploying: nothing on the site currently uses `/yt-mcp`.
> `curl -si https://growlyze.com/yt-mcp | head -1` should return 404 today.

## 3. Configure

On the VPS, in the repo:

```bash
git pull
cp deploy/.env.example deploy/.env
chmod 600 deploy/.env            # plaintext on disk - keep it owner-only
nano deploy/.env                 # fill YOUTUBE_API_KEY. That's the only required edit.
```

`deploy/.env` is created here and exists **only here**. It is never created on a dev machine and
never committed — `.env.example` is the tracked template and ships with the key field blank.

Sanity-check the network exists, since Compose declares it `external` and refuses to start on a
wrong name:

```bash
docker network ls | grep traefik-public
```

## 4. Deploy

```bash
docker compose -f deploy/docker-compose.yml --env-file deploy/.env config   # validate first
docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build
docker compose -f deploy/docker-compose.yml logs -f
```

## 5. Verify

**a. Container healthy**
```bash
docker ps --filter name=youtube-mcp
```
A restart loop almost always means `YOUTUBE_API_KEY` is missing — the server exits 1 rather than
starting half-working. `docker logs youtube-mcp` confirms.

**b. The allowlist is live**
```bash
curl -si https://growlyze.com/yt-mcp | head -1     # -> HTTP/2 403
```
403 from your own IP is **correct** — only `160.79.104.0/21` (Anthropic) gets through. A 404 means
the router didn't match; a 502 means Traefik found the router but not the container.

**c. Connect claude.ai**

Settings → Connectors → **Add custom connector** → URL `https://growlyze.com/yt-mcp` → Add. It
should connect with **no login prompt**.

Enable it per-conversation with the **+** button → Connectors.

**d. Region default**

In chat: *"what's trending on YouTube right now?"* → the response JSON shows `regionCode: "AU"`.
Then *"same for the USA"* → `regionCode: "US"`.

**e. Transcripts from a datacenter IP** — the one genuine unknown

*"get the transcript of https://www.youtube.com/watch?v=dQw4w9WgXcQ"*

`get_transcript`, `search_transcript`, `get_clean_transcript` and `get_most_replayed` scrape
youtube.com directly rather than using the API, and YouTube frequently CAPTCHAs datacenter IPs. If
the VPS is flagged you get a loud, specific error — *"YouTube is requiring a CAPTCHA. Too many
requests from this IP."* — not silence. This worked fine from a residential IP, so a failure here
is the IP, not the code. The fix is a residential proxy plus an `undici ProxyAgent` on the two
fetch paths in `src/transcript.ts`. The other 11 tools are unaffected.

---

## What protects this endpoint

Only the IP allowlist. A caller must originate from `160.79.104.0/21` — Anthropic's published
egress range — and know both the hostname and the path. That range is shared by all Claude users,
so it proves "this is Claude", not "this is you".

Worst case if someone finds it: they burn a free-tier YouTube quota. All 15 tools are read-only,
there is no data to exfiltrate and no state to corrupt.

Authless is an [officially supported](https://claude.com/docs/connectors/building/authentication)
connector auth type (`none`), so this is a legitimate configuration, not a broken one. If you later
want real per-user auth, claude.ai supports OAuth 2.1 with Dynamic Client Registration, or static
bearer tokens via the `static_headers` beta — email `mcp-review@anthropic.com` for access to that.
Either would need a dedicated subdomain, since both serve endpoints at the host root.

## Operating notes

**Rotating the API key.** Edit `deploy/.env`, then `up -d youtube-mcp`.

**Changing the default region.** `YOUTUBE_DEFAULT_REGION` in `deploy/.env`, then `up -d`. Naming a
country in chat always overrides it — `AU`, `us`, `USA`, `Australia` and `United States` all
resolve.

**Using it from Claude Code too.** The IP allowlist blocks your own machine. Drop
`ytmcp-ip@docker` from the `routers.ytmcp.middlewares` label — but that leaves the endpoint open to
anyone who knows the URL, so prefer keeping the CLI on stdio (see the main README).

**Logs.** `docker compose -f deploy/docker-compose.yml logs -f`. The MCP server writes to stderr,
which supergateway forwards.

---

## If it doesn't connect

| Symptom | Cause |
|---|---|
| `curl` on `/yt-mcp` gives 404 | Traefik router didn't match, or an existing router on `growlyze.com` outranks it. `docker logs <traefik>` and confirm `priority: 1000` is on the `ytmcp` router. |
| `curl` gives 502 | Router matched but the container is down. `docker logs youtube-mcp`. |
| Site's own pages start 404ing | The `ytmcp` rule is too broad. It must be `PathPrefix(/yt-mcp)`, never bare `Host(...)`. `docker compose down` restores the site immediately. |
| 403 from claude.ai itself | Anthropic's egress range changed. Check <https://platform.claude.com/docs/en/api/ip-addresses> and update `ytmcp-ip.ipallowlist.sourcerange`. |
| Tools list but every call errors | `YOUTUBE_API_KEY` missing or wrong. `docker logs youtube-mcp` — a missing key is a crash loop, not a silent failure. |
| Worked yesterday, quota errors today | 10,000 units/day, and each search costs 100. See the table in step 1. |
