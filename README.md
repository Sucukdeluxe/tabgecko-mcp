# TabGecko MCP Server, Bridge & CLI (`com.tabgecko/tabgecko`)

Official Model Context Protocol (MCP) stdio bridge and coding-agent CLI (`tabgecko.mjs`), agent skill (`SKILL.md`), client setup configurations (`configs/`), and MCP Registry metadata (`server.json`) for **[TabGecko](https://tabgecko.com/go/github-mcp)**.

TabGecko is a dual-engine (Chromium and Firefox) anti-detect browser for Windows and macOS with a built-in authenticated Streamable HTTP MCP server featuring:

- **Modular `?toolset=core` (24 tools, under 10,000 tokens)** - Discovery + `call_mcp_tool` meta-dispatcher, core profile/runtime lifecycle, and dual-engine `page_*` automation (`page_navigate`, `page_snapshot`, `page_markdown`, `page_text`, `page_click`, `page_click_at`, `page_type`, `page_fill_form`, `page_batch`, `page_screenshot`, `page_wait_for`, `page_evaluate`, `page_list`, `page_manual_review`, `page_resume`).
- **Composable `?caps=...` capabilities** - Opt-in capability groups (`devtools_slim`, `devtools`, `heapsnapshot`, `rpa`, `team`, `proxies`, `cookies`, `extensions`, `accounts`, `storage`, `webhooks`, `tasks`, `all`) layered cleanly onto `core`, `compact`, or `browser`.
- **Full REST, DevTools, Webhooks & RPA catalog** - Accessible directly via `?toolset=full` or on demand from `?toolset=core` through `list_mcp_tools`, `describe_mcp_tool`, and `call_mcp_tool` with full scope, `group_ids`, and Agency Leak Protection enforcement.
- **MCP Tasks (`2026-07-28`) & Cursor Pagination** - Track async RPA, batch, cookie-robot, and import jobs via `tasks/list|get|result|cancel` and `tabgecko://tasks`.

## Quick Install (`npx`)

Run the stdio MCP bridge directly from GitHub without cloning this repository (Node.js 22+, zero npm dependencies):

```bash
npx -y github:Sucukdeluxe/tabgecko-mcp mcp --toolset core
```

Or run from a local clone (`node tabgecko.mjs mcp --toolset core`). Once published on npm, `npx -y tabgecko-mcp mcp --toolset core` works identically.

## Prerequisites

On Windows x64 and macOS (Apple Silicon), **TabGecko v0.7.36** ships **Chromium 160.0.8195.45-r1 (Stable)** as the default for new Chromium profiles alongside **Chromium 161.0.8219.4-r1 (Beta)**, selectable older builds (`159`, `158`, `156`, `146`), and **Firefox 153.9.0-r22 (ESR)**. Existing profiles and explicit version choices stay unchanged. Works with the permanent Free plan (10 profiles, 500 daily launches, 3 team seats, 60 API/MCP req/min, no credit card required).

1. Install and launch **[TabGecko](https://github.com/Sucukdeluxe/tabgecko-releases/releases/latest)** (Windows or macOS) and sign in.
2. Open **Settings -> API & MCP** in TabGecko:
   - Enable **Local API** and **MCP**.
   - Create an MCP token (`tabge_...`) with the scopes (and optional profile group restriction) you need.
   - Note the local MCP URL shown by the app (default: `http://127.0.0.1:47300/mcp`).
3. For stdio-only clients or CLI usage, **Node.js 22+** is required (zero npm dependencies).

## Modular Toolsets & Composable Capabilities

The full MCP catalog in TabGecko 0.7.36 contains 452 tools. The selected toolset and permissions determine which tools a client can use.

Connect with `?toolset=core` by default so clients like Cursor, VS Code, Claude, and OpenAI never hit tool limits or bloat their context window:

| Endpoint | Included tools |
| --- | --- |
| `http://127.0.0.1:47300/mcp?toolset=core` | **Recommended default** - 24 essential tools (< 10,000 tokens): Discovery + `call_mcp_tool`, core profile/runtime lifecycle, and core dual-engine `page_*` tools |
| `http://127.0.0.1:47300/mcp?toolset=core&caps=devtools_slim,rpa` | Core toolset plus 5 slim Chrome DevTools tools and RPA workflow tools |
| `http://127.0.0.1:47300/mcp?toolset=compact` | Compact set of 24 tools (< 10,000 tokens, no unrequested DevTools/heapsnapshot tools) |
| `http://127.0.0.1:47300/mcp?toolset=browser` | All `page_*`, Chrome DevTools `devtools_*`, discovery, and essential profile controls (117 tools) |
| `http://127.0.0.1:47300/mcp?toolset=full` | Full permitted catalog (default when `?toolset=` is omitted) |

Available `?caps=` values (comma-separated): `devtools_slim`, `devtools`, `heapsnapshot`, `rpa`, `team`, `proxies`, `cookies`, `extensions`, `accounts`, `storage`, `webhooks`, `tasks`, `all`.

## Remote MCP over HTTPS (OAuth 2.1 & Pairing URLs)

- **OAuth 2.1 (1-click MCP clients):** `https://tabgecko.com/remote-mcp/v1/oauth/mcp?toolset=core` (Protected Resource Metadata: `https://tabgecko.com/.well-known/oauth-protected-resource`, Authorization Server Metadata: `https://tabgecko.com/.well-known/oauth-authorization-server`). Supports mandatory PKCE S256, RFC 7591 dynamic client registration, RFC 8707 resource indicators, device/scope/toolset/group consent, and rotating refresh tokens.
- **Manual pairing URLs (`tgrm_`):** Generated in **Settings -> API & MCP -> Remote MCP** at `https://tabgecko.com/remote-mcp/v1/pairs/<PAIR_ID>/mcp?toolset=core` with `Authorization: Bearer tgrm_...`.
- Both work through `tabgecko.mjs mcp` via `TABGECKO_MCP_URL` + `TABGECKO_API_TOKEN` (legacy `ADBR_*` env vars remain supported).

---

## Client Setup Configurations

Replace `YOUR_TABGECKO_TOKEN` with your token from **Settings -> API & MCP** and `/path/to/tabgecko.mjs` with the local path to `tabgecko.mjs`. Ready-to-copy templates are in [`configs/`](./configs/).

### Claude Desktop (`claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "tabgecko": {
      "command": "node",
      "args": ["/path/to/tabgecko.mjs", "mcp", "--toolset", "core"],
      "env": {
        "TABGECKO_API_TOKEN": "YOUR_TABGECKO_TOKEN",
        "TABGECKO_MCP_URL": "http://127.0.0.1:47300/mcp"
      }
    }
  }
}
```

### Claude Code

Streamable HTTP (recommended):

```bash
claude mcp add --transport http tabgecko "http://127.0.0.1:47300/mcp?toolset=core" \
  --header "Authorization: Bearer YOUR_TABGECKO_TOKEN"
```

Or via the stdio bridge:

```bash
claude mcp add tabgecko -e TABGECKO_API_TOKEN=YOUR_TABGECKO_TOKEN -e TABGECKO_MCP_URL=http://127.0.0.1:47300/mcp -- node /path/to/tabgecko.mjs mcp --toolset core
```

### Cursor (`.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "tabgecko": {
      "url": "http://127.0.0.1:47300/mcp?toolset=core",
      "headers": {
        "Authorization": "Bearer YOUR_TABGECKO_TOKEN"
      }
    }
  }
}
```

### Windsurf (`~/.codeium/windsurf/mcp_config.json`)

```json
{
  "mcpServers": {
    "tabgecko": {
      "serverUrl": "http://127.0.0.1:47300/mcp?toolset=core",
      "headers": {
        "Authorization": "Bearer YOUR_TABGECKO_TOKEN"
      }
    }
  }
}
```

### Codex CLI (`~/.codex/config.toml`)

```toml
[mcp_servers.tabgecko]
url = "http://127.0.0.1:47300/mcp?toolset=core"
bearer_token_env_var = "TABGECKO_API_TOKEN"
```

### Antigravity (`mcp_config.json`)

```json
{
  "mcpServers": {
    "tabgecko": {
      "serverUrl": "http://127.0.0.1:47300/mcp?toolset=core",
      "headers": {
        "Authorization": "Bearer YOUR_TABGECKO_TOKEN"
      }
    }
  }
}
```

### VS Code (`.vscode/mcp.json`)

```json
{
  "inputs": [
    {
      "id": "tabgecko-token",
      "type": "promptString",
      "description": "TabGecko MCP Token",
      "password": true
    }
  ],
  "servers": {
    "tabgecko": {
      "type": "http",
      "url": "http://127.0.0.1:47300/mcp?toolset=core",
      "headers": {
        "Authorization": "Bearer ${input:tabgecko-token}"
      }
    }
  }
}
```

---

## Coding-Agent CLI (`tabgecko.mjs`)

In addition to `tabgecko.mjs mcp` (stdio bridge), `tabgecko.mjs` provides zero-dependency commands for token-efficient browser automation with disk offloading (`--out`), MCP inspection/execution, and Local REST API management:

### Browser Page Commands (`page`)

```bash
export TABGECKO_API_TOKEN="YOUR_TABGECKO_TOKEN"

node tabgecko.mjs page navigate <PROFILE_ID> https://example.com
node tabgecko.mjs page snapshot <PROFILE_ID> --out snapshot.txt
node tabgecko.mjs page markdown <PROFILE_ID> --main-only --out page.md
node tabgecko.mjs page text <PROFILE_ID> --format markdown --out page.txt
node tabgecko.mjs page click <PROFILE_ID> @e1 --humanized
node tabgecko.mjs page click-at <PROFILE_ID> 320 180 --button left --humanized
node tabgecko.mjs page type <PROFILE_ID> @e2 "hello@example.com" --humanized
node tabgecko.mjs page batch <PROFILE_ID> --actions @steps.json --stop-on-error
node tabgecko.mjs page screenshot <PROFILE_ID> --out shot.png
```

### MCP Inspector & Caller (`mcp`)

```bash
node tabgecko.mjs mcp list --toolset core
node tabgecko.mjs mcp list --toolset core --caps devtools_slim,rpa --category devtools
node tabgecko.mjs mcp list --search proxy
node tabgecko.mjs mcp describe page_batch
node tabgecko.mjs mcp call get_profiles --args '{"limit":10}'
node tabgecko.mjs mcp call page_batch --args @batch-args.json --out batch-result.json
```

### Profile & Local API Commands

```bash
node tabgecko.mjs status
node tabgecko.mjs profiles --limit 50
node tabgecko.mjs start <PROFILE_ID> --headless
node tabgecko.mjs stop <PROFILE_ID>
node tabgecko.mjs once --headless --engine chromium --duration 60
node tabgecko.mjs cdp <PROFILE_ID>
node tabgecko.mjs cookies export <PROFILE_ID>
node tabgecko.mjs request GET /api/v1/runtime
```

If `TABGECKO_API_URL` / `TABGECKO_MCP_URL` is omitted, `tabgecko.mjs` automatically discovers the running local instance from `runtime/api.json` inside TabGecko's local data directory.

### Environment Variables

| Variable | Description |
| --- | --- |
| `TABGECKO_API_TOKEN` | Required Bearer token (`tabge_...` for local API/MCP, `tgrm_...` / `tgrm_oa_...` for Remote MCP). Also accepts `TABGECKO_MCP_TOKEN`, `ADBR_API_TOKEN`, `ADBR_MCP_TOKEN`. |
| `TABGECKO_MCP_URL` | Optional MCP endpoint URL (`http://127.0.0.1:47300/mcp` or Remote MCP HTTPS URL). Legacy `ADBR_MCP_URL` supported. |
| `TABGECKO_MCP_TOOLSET` | Optional default MCP toolset (`core`, `compact`, `browser`, `full`) applied in stdio bridge and CLI `mcp`/`page` commands. Legacy `ADBR_MCP_TOOLSET` supported. |
| `TABGECKO_MCP_CAPS` | Optional comma-separated MCP capability list (e.g. `devtools_slim,rpa`). Legacy `ADBR_MCP_CAPS` supported. |
| `TABGECKO_API_URL` | Optional local REST API base URL (default discovered from `runtime/api.json`). Legacy `ADBR_API_URL` supported. |
| `TABGECKO_MCP_TIMEOUT_MS` | Optional MCP request timeout in milliseconds (`1000`..`600000`, default `150000`). Legacy `ADBR_MCP_TIMEOUT_MS` supported. |
| `TABGECKO_API_TIMEOUT_MS` | Optional CLI REST timeout in milliseconds (`1`..`300000`, default `30000`). Legacy `ADBR_API_TIMEOUT_MS` supported. |

---

## Starter Examples (`examples/`)

- **Playwright (Node.js):** [`examples/playwright/connect-cdp.mjs`](./examples/playwright/connect-cdp.mjs) - starts an isolated TabGecko profile via Local REST API, attaches Playwright over CDP, runs a page check, and stops the profile cleanly.
- **Playwright (Python):** [`examples/playwright/connect_cdp.py`](./examples/playwright/connect_cdp.py) - same workflow using Python `playwright.sync_api`.
- **n8n Workflow:** [`examples/n8n/tabgecko-profile-workflow.json`](./examples/n8n/tabgecko-profile-workflow.json) - directly importable n8n workflow using `TABGECKO_API_TOKEN` to list, start, wait, and stop a TabGecko profile.

Full setup guides: [Playwright Browser Automation](https://tabgecko.com/go/github-mcp?to=playwright) and [n8n Browser Automation](https://tabgecko.com/go/github-mcp?to=n8n).

## Agent Skill (`SKILL.md`)

[`SKILL.md`](./SKILL.md) contains operational instructions for AI coding agents working with TabGecko profiles, browser tabs, Chrome DevTools, proxies, webhooks, extensions, and RPA workflows. Copy `SKILL.md` into your agent's skills directory (for example `.claude/skills/tabgecko-browser/SKILL.md` or `.agents/skills/tabgecko-browser/SKILL.md`).

## Supported MCP Protocol Versions

`2026-07-28`, `2025-11-25`, `2025-06-18`, `2025-03-26`, and `2024-11-05` (Streamable HTTP JSON + SSE).

## Glama Directory

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-sucukdeluxe-tabgecko-mcp-db757794/badge.svg)](https://www.tensorblock.co/mcp/servers/github-sucukdeluxe-tabgecko-mcp-db757794)

[![TabGecko Remote MCP MCP connector - tool definition quality and endpoint health on Glama](https://glama.ai/mcp/connectors/com.tabgecko/tab-gecko-remote-mcp/badges/score.svg)](https://glama.ai/mcp/connectors/com.tabgecko/tab-gecko-remote-mcp)

TabGecko Remote MCP is listed as a verified first-party connector on the [Glama MCP Directory](https://glama.ai/mcp/connectors/com.tabgecko/tab-gecko-remote-mcp), where you can view connector details, tool definition quality, and endpoint health.

[![TabGecko MCP server on Glama](https://glama.ai/mcp/servers/Sucukdeluxe/tabgecko-mcp/badges/score.svg)](https://glama.ai/mcp/servers/Sucukdeluxe/tabgecko-mcp)

## Links

- Website: https://tabgecko.com/go/github-mcp
- Documentation: https://tabgecko.com/go/github-mcp?to=docs
- Guides: [Playwright](https://tabgecko.com/go/github-mcp?to=playwright) · [n8n](https://tabgecko.com/go/github-mcp?to=n8n) · [Free Browser Tools](https://tabgecko.com/go/github-mcp?to=tools)
- Glama Connector: https://glama.ai/mcp/connectors/com.tabgecko/tab-gecko-remote-mcp
- Releases (Windows & macOS): https://github.com/Sucukdeluxe/tabgecko-releases
- SDKs & OpenAPI (TypeScript, Python, C#): https://github.com/Sucukdeluxe/tabgecko-sdk
- Pricing: Free tier (0€/mo, 10 profiles, 500 launches/day, 3 seats) · Premium (9.99€/mo, 10,000 profiles, 50,000 launches/day, 25 seats) · 1 month Premium free with code `TABGECKO10`
