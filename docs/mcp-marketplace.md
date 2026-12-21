# MCP catalog (从目录添加)

Settings › MCP 服务 › 添加 opens on **从目录选**: a searchable list of hosted MCP
servers that can be added to Claude Code and/or Codex in one tap. The list ships with
the app in `packages/app/lib/mcpMarketplace.json`, so search works offline and with
any Hub. It needs nothing new from the Hub or the node: adding a server uses the same
`POST /api/machines/:id/mcp-servers` call as the manual form.

## Source: the Official MCP Registry

The data comes from the Official MCP Registry, <https://registry.modelcontextprotocol.io>,
which the Model Context Protocol project runs.

Why this source:

- **It is the protocol's own registry.** Server makers publish to it themselves, so
  the addresses come from the makers, not from someone who copied them.
- **Publishers are verified.** A name like `com.notion/mcp` can only be published by
  someone who proves they own `notion.com` (DNS or HTTP). A name like
  `io.github.getsentry/*` can only come from an owner of that GitHub org. See the
  registry's `docs/modelcontextprotocol-io/authentication.mdx`.
- **We can use it.** Section 10 of the registry's terms of service dedicates all
  registry metadata (names, descriptions, URLs) to the public domain under
  **CC0 1.0**. The terms (§6) only ask that we don't imply the registry endorses us.
  The app says "数据来自官方 MCP Registry / This data comes from the Official MCP
  Registry", which is the wording the terms give as an example.

The registry holds tens of thousands of entries, and many are one-person experiments.
So the catalog is a **curated subset**: `scripts/mcp-marketplace/curated.json` picks
well-known services that run their own hosted (remote) server. For each one it also
pins the host the address must be on, for example `mcp.linear.app`. A registry update
that points the server anywhere else is refused, not shipped.

## What each entry has

| Field | From |
| --- | --- |
| `key`: the name it's added under | curated |
| `title`, `description` | registry; curated `title` / `en` can replace a poor one |
| `descriptionZh` | curated |
| `category`, `tags` | curated |
| `url`, `transport` | registry; a `streamable-http` remote is preferred over `sse` |
| `headers` | registry: names, whether required or secret, and a format. Never values |
| `auth` | the sync's probe: `oauth` (401 with a Bearer challenge), `key` (a required header), `none` (it answered) |
| `registryName`, `version`, `websiteUrl` | registry |

In the app:

- **Search** matches every word against the name, both descriptions, tags, category
  and host. Names that start with the query come first.
- **Add.** One tap adds the address. An OAuth server added to Claude Code shows
  **登录授权** right there, using the same sign-in as the server list.
- **Servers that need a key** fill the 手动填写 form (name, URL, and an
  `Authorization: Bearer ` line) instead, so the key can be typed in.
- **Already added.** An entry counts as added when an agent already has a server with
  the same address or name, and it shows 已添加. If only one agent has it, the button
  becomes 加给 Claude Code or 加给 Codex.

## Checks the sync runs

`scripts/mcp-marketplace/sync.mjs` refuses or drops an entry when:

- the registry doesn't have it, or its status isn't `active`
- it has no remote address, or the address isn't `https`, contains credentials or
  `{template}` variables, or isn't on the curated host
- the key isn't a valid server name (`[A-Za-z0-9_-]{1,64}`), or a key, registry name or
  address appears twice. These count as errors and fail the run.
- the server is down when probed. The sync sends an MCP `initialize`. A 2xx answer,
  or the 4xx a server gives a client without a session or sign-in, counts as up. No
  answer, a 404 or 410, or a 5xx drops the entry.

`packages/app/lib/mcpMarketplace.test.ts` checks the shipped file again in CI: https,
no credentials or templates, no duplicates, every field filled in.

## Updating it (manual sync)

The catalog is refreshed by hand, not on a timer. A reviewed PR is how a changed or
new address reaches users.

```bash
node scripts/mcp-marketplace/sync.mjs            # fetch, check, probe, rewrite the JSON
node scripts/mcp-marketplace/sync.mjs --check    # report only; exits 1 if an entry would be dropped
node scripts/mcp-marketplace/sync.mjs --no-probe # skip calling the servers (offline)
```

1. To add a server, find its registry name:
   `curl "https://registry.modelcontextprotocol.io/v0.1/servers?search=<word>&version=latest"`.
   Pick the entry the company published itself: a reverse-DNS name of its own domain,
   or its official GitHub org. Add `registry`, `key`, `host`, `category`, `tags` and
   `zh` to `curated.json`.
2. Run the sync and read the `DROP` lines. A dropped server is left out of the JSON.
   If it is gone for good, take it out of `curated.json`; if it is down for a while,
   keep the previous JSON for now.
3. Run `pnpm exec vitest run packages/app/lib/mcpMarketplace.test.ts`, then open a PR.
   The new list reaches users with the next web UI update (stable OTA).

Running the sync about once a month is enough. The registry asks aggregators to scrape
infrequently, and this sync makes one request per curated server.
