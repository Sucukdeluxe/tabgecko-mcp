# TabGecko MCP Server & Bridge (`com.tabgecko/tabgecko`)

Official Model Context Protocol (MCP) stdio bridge (`tabgecko.mjs`), agent skill (`SKILL.md`), client setup configurations, and MCP Registry metadata (`server.json`) for **[TabGecko](https://tabgecko.com)**.

TabGecko is a dual-engine (Chromium and Firefox) anti-detect browser for Windows and macOS with a built-in authenticated Streamable HTTP MCP server exposing **391 MCP tools**:

- **293 REST API tools** - profiles, fingerprints, groups, tags, proxies, cookies, bookmarks, extensions, encrypted vaults, team sharing, audit logs, and RPA workflows
- **32 Browser tab tools (`page_*`)** - cross-engine (Chromium and Firefox) tab management, navigation, clicking, typing, key presses, hover, drag-and-drop, iframe clicks, select, scroll, wait, screenshots, text/HTML extraction, dialog handling, and uploads
- **63 Chrome DevTools tools (`devtools_*`)** - DOM snapshots, CSS computed styles, Lighthouse audits, console/network inspection, performance traces & Core Web Vitals insights, heap snapshot memory leak diffing, logpoints, and isolated contexts
- **3 Discovery & guide tools** - `list_mcp_tools`, `describe_mcp_tool`, and `get_mcp_guide` (English & German)

## Quick Install (`npx`)

Run the stdio MCP bridge directly from GitHub without cloning this repository (Node.js 22+, zero npm dependencies):

```bash
npx -y github:Sucukdeluxe/tabgecko-mcp mcp
```

Or run from a local clone (`node tabgecko.mjs mcp`). Once published on npm, `npx -y tabgecko-mcp mcp` works identically.

## Prerequisites

1. Install and launch **[TabGecko](https://github.com/Sucukdeluxe/tabgecko-releases/releases/latest)** (Windows or macOS) and sign in.
2. Open **Settings -> API & MCP** in TabGecko:
   - Enable **Local API** and **MCP**.
   - Create an MCP token (`tabge_...`) with the scopes you need.
   - Note the local MCP URL shown by the app (default: `http://127.0.0.1:47300/mcp`).
3. For stdio-only clients, **Node.js 22+** is required to run `tabgecko.mjs mcp` (zero npm dependencies).

## Toolsets for Clients with Tool Caps

Clients that enforce a tool limit (such as 128 tools) can append a `toolset` query parameter to the MCP URL:

| Endpoint | Included tools |
| --- | --- |
| `http://127.0.0.1:47300/mcp` | Full permitted catalogue (up to 391 tools) |
| `http://127.0.0.1:47300/mcp?toolset=browser` | Browser `page_*`, Chrome DevTools `devtools_*`, discovery, and essential profile controls |
| `http://127.0.0.1:47300/mcp?toolset=compact` | Browser `page_*`, Chrome DevTools `devtools_*`, and discovery tools |

## Remote MCP over HTTPS

In **Settings -> API & MCP -> Remote MCP**, you can generate a time-limited outbound pairing URL and dedicated `tgrm_` access key:

- URL: `https://tabgecko.com/remote-mcp/v1/pairs/<PAIR_ID>/mcp` (optionally with `?toolset=browser` or `?toolset=compact`)
- Auth header: `Authorization: Bearer tgrm_...`
- Also supported by `tabgecko.mjs mcp` via `ADBR_MCP_URL` + `ADBR_API_TOKEN`.

---

## Client Setup Configurations

Replace `YOUR_TABGECKO_TOKEN` with your token from **Settings -> API & MCP** and `/path/to/tabgecko.mjs` with the local path to `tabgecko.mjs` from this repository.

### Claude Desktop (`claude_desktop_config.json`)

Claude Desktop uses the local stdio bridge (`tabgecko.mjs mcp`):

```json
{
  "mcpServers": {
    "tabgecko": {
      "command": "node",
      "args": ["/path/to/tabgecko.mjs", "mcp"],
      "env": {
        "ADBR_API_TOKEN": "YOUR_TABGECKO_TOKEN",
        "ADBR_MCP_URL": "http://127.0.0.1:47300/mcp"
      }
    }
  }
}
```

### Claude Code

Streamable HTTP (recommended):

```bash
claude mcp add --transport http tabgecko http://127.0.0.1:47300/mcp \
  --header "Authorization: Bearer YOUR_TABGECKO_TOKEN"
```

Or via the stdio bridge:

```bash
claude mcp add tabgecko -e ADBR_API_TOKEN=YOUR_TABGECKO_TOKEN -e ADBR_MCP_URL=http://127.0.0.1:47300/mcp -- node /path/to/tabgecko.mjs mcp
```

### Cursor (`.cursor/mcp.json`)

Use `?toolset=browser` if you want a smaller toolset within Cursor's tool limit:

```json
{
  "mcpServers": {
    "tabgecko": {
      "url": "http://127.0.0.1:47300/mcp?toolset=browser",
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
      "serverUrl": "http://127.0.0.1:47300/mcp?toolset=browser",
      "headers": {
        "Authorization": "Bearer YOUR_TABGECKO_TOKEN"
      }
    }
  }
}
```

### Codex CLI (`~/.codex/config.toml`)

Streamable HTTP:

```toml
[mcp_servers.tabgecko]
url = "http://127.0.0.1:47300/mcp"
bearer_token_env_var = "ADBR_API_TOKEN"
```

Or stdio bridge:

```toml
[mcp_servers.tabgecko]
command = "node"
args = ["/path/to/tabgecko.mjs", "mcp"]

[mcp_servers.tabgecko.env]
ADBR_API_TOKEN = "YOUR_TABGECKO_TOKEN"
ADBR_MCP_URL = "http://127.0.0.1:47300/mcp"
```

### Antigravity (`mcp_config.json`)

```json
{
  "mcpServers": {
    "tabgecko": {
      "serverUrl": "http://127.0.0.1:47300/mcp",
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
      "url": "http://127.0.0.1:47300/mcp",
      "headers": {
        "Authorization": "Bearer ${input:tabgecko-token}"
      }
    }
  }
}
```

Ready-to-copy config files are also provided in [`configs/`](./configs/).

## Starter Examples (`examples/`)

- **Playwright (Node.js):** [`examples/playwright/connect-cdp.mjs`](./examples/playwright/connect-cdp.mjs) - starts an isolated TabGecko profile via Local REST API, attaches Playwright over CDP, runs a page check, and stops the profile cleanly.
- **Playwright (Python):** [`examples/playwright/connect_cdp.py`](./examples/playwright/connect_cdp.py) - same workflow using Python `playwright.sync_api`.
- **n8n Workflow:** [`examples/n8n/tabgecko-profile-workflow.json`](./examples/n8n/tabgecko-profile-workflow.json) - directly importable n8n workflow using `TABGECKO_API_TOKEN` to list, start, wait, and stop a TabGecko profile.

Full setup guides: [Playwright Browser Automation](https://tabgecko.com/playwright-browser-automation/) and [n8n Browser Automation](https://tabgecko.com/n8n-browser-automation/).

---

## Using `tabgecko.mjs` as a CLI

In addition to `tabgecko.mjs mcp` (stdio bridge), the script includes direct Local API commands:

```bash
export ADBR_API_TOKEN="YOUR_TABGECKO_TOKEN"
node tabgecko.mjs status
node tabgecko.mjs profiles --limit 50
node tabgecko.mjs start <PROFILE_ID>
node tabgecko.mjs stop <PROFILE_ID>
node tabgecko.mjs request GET /api/v1/runtime
```

If `ADBR_API_URL` / `ADBR_MCP_URL` is omitted, `tabgecko.mjs` automatically discovers the running local instance from `runtime/api.json` inside TabGecko's local data directory.

### Environment Variables

| Variable | Description |
| --- | --- |
| `ADBR_API_TOKEN` | Required Bearer token (`tabge_...` for local API/MCP, `tgrm_...` for Remote MCP). `ADBR_MCP_TOKEN` is also accepted. |
| `ADBR_MCP_URL` | Optional MCP endpoint URL (`http://127.0.0.1:47300/mcp` or Remote MCP `https://tabgecko.com/remote-mcp/v1/pairs/<ID>/mcp`). |
| `ADBR_API_URL` | Optional local REST API base URL (default discovered from `runtime/api.json`). |
| `ADBR_MCP_TIMEOUT_MS` | Optional MCP request timeout in milliseconds (`1000`..`600000`, default `150000`). |
| `ADBR_API_TIMEOUT_MS` | Optional CLI REST timeout in milliseconds (`1`..`300000`, default `30000`). |

---

## Agent Skill (`SKILL.md`)

[`SKILL.md`](./SKILL.md) contains operational instructions for AI coding agents working with TabGecko profiles, browser tabs, Chrome DevTools, proxies, extensions, and RPA workflows. Copy `SKILL.md` into your agent's skills directory (for example `.claude/skills/tabgecko-browser/SKILL.md` or `.agents/skills/tabgecko-browser/SKILL.md`).

## Supported MCP Protocol Versions

`2026-07-28`, `2025-11-25`, `2025-06-18`, `2025-03-26`, and `2024-11-05` (Streamable HTTP JSON + SSE).

## Glama Directory

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-sucukdeluxe-tabgecko-mcp-db757794/badge.svg)](https://www.tensorblock.co/mcp/servers/github-sucukdeluxe-tabgecko-mcp-db757794)

[![TabGecko Remote MCP MCP connector - tool definition quality and endpoint health on Glama](https://glama.ai/mcp/connectors/com.tabgecko/tab-gecko-remote-mcp/badges/score.svg)](https://glama.ai/mcp/connectors/com.tabgecko/tab-gecko-remote-mcp)

TabGecko Remote MCP is listed as a verified first-party connector on the [Glama MCP Directory](https://glama.ai/mcp/connectors/com.tabgecko/tab-gecko-remote-mcp), where you can view connector details, tool definition quality, and endpoint health.

[![TabGecko MCP server on Glama](https://glama.ai/mcp/servers/Sucukdeluxe/tabgecko-mcp/badges/score.svg)](https://glama.ai/mcp/servers/Sucukdeluxe/tabgecko-mcp)

## Links

- Website: https://tabgecko.com
- Documentation: https://tabgecko.com/documentation/
- Guides: [Playwright](https://tabgecko.com/playwright-browser-automation/) · [n8n](https://tabgecko.com/n8n-browser-automation/) · [Free Browser Tools](https://tabgecko.com/tools/)
- Glama Connector: https://glama.ai/mcp/connectors/com.tabgecko/tab-gecko-remote-mcp
- Releases (Windows & macOS): https://github.com/Sucukdeluxe/tabgecko-releases
- SDKs & OpenAPI (TypeScript, Python, C#): https://github.com/Sucukdeluxe/tabgecko-sdk
- Pricing: Free tier (0€/mo, 10 profiles, 500 launches/day, 3 seats) · Premium (9.99€/mo, 10,000 profiles, 50,000 launches/day, 25 seats) · 1 month Premium free with code `TABGECKO10`
