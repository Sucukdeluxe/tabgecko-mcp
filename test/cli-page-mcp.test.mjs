import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const CLI_PATH = resolve(fileURLToPath(new URL('../tabgecko.mjs', import.meta.url)));

const MOCK_TOOLS = [
  {
    name: 'list_mcp_tools',
    description: 'Search permitted tools.',
    annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
  },
  {
    name: 'describe_mcp_tool',
    description: 'Describe one MCP tool schema.',
    annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
  },
  {
    name: 'get_profiles',
    description: 'List browser profiles.',
    annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', properties: { limit: { type: 'integer' } } },
  },
  {
    name: 'post_profiles_id_start',
    description: 'Start a browser profile.',
    annotations: { readOnlyHint: false },
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'page_snapshot',
    description: 'Capture interactive accessibility snapshot.',
    annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', properties: { profile_id: { type: 'string' } } },
  },
  {
    name: 'page_markdown',
    description: 'Extract clean Markdown from active tab.',
    annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', properties: { profile_id: { type: 'string' }, main_only: { type: 'boolean' } } },
  },
  {
    name: 'page_text',
    description: 'Read visible text or markdown from tab.',
    annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', properties: { profile_id: { type: 'string' }, format: { type: 'string' } } },
  },
  {
    name: 'page_navigate',
    description: 'Navigate tab to a URL.',
    annotations: { readOnlyHint: false },
    inputSchema: { type: 'object', properties: { profile_id: { type: 'string' }, url: { type: 'string' } } },
  },
  {
    name: 'page_click',
    description: 'Click an element by ref or selector.',
    annotations: { readOnlyHint: false },
    inputSchema: { type: 'object', properties: { profile_id: { type: 'string' } } },
  },
  {
    name: 'page_click_at',
    description: 'Click at page coordinates.',
    annotations: { readOnlyHint: false },
    inputSchema: { type: 'object', properties: { profile_id: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' } } },
  },
  {
    name: 'page_type',
    description: 'Type text into an input.',
    annotations: { readOnlyHint: false },
    inputSchema: { type: 'object', properties: { profile_id: { type: 'string' }, text: { type: 'string' } } },
  },
  {
    name: 'page_batch',
    description: 'Execute sequential page actions.',
    annotations: { readOnlyHint: false },
    inputSchema: { type: 'object', properties: { profile_id: { type: 'string' }, actions: { type: 'array' } } },
  },
  {
    name: 'page_screenshot',
    description: 'Capture tab screenshot.',
    annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', properties: { profile_id: { type: 'string' } } },
  },
  {
    name: 'devtools_take_snapshot',
    description: 'Capture Chromium DevTools snapshot.',
    annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', properties: { profile_id: { type: 'string' } } },
  },
  {
    name: 'get_proxies',
    description: 'List saved proxies.',
    annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', properties: {} },
  },
];

const PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

async function startMockServer() {
  const recorded = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const rawBody = Buffer.concat(chunks).toString('utf8');
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const auth = req.headers.authorization ?? '';
    recorded.push({ method: req.method, pathname: url.pathname, search: url.search, auth, body: rawBody });

    if (auth !== 'Bearer tabge_test_secret') {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 'auth.unauthorized', message: 'Unauthorized' } }));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/status') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', version: '0.7.26' }));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/v1/profiles') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ items: [{ id: 'prof-1', name: 'Demo' }], total: 1 }));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/mcp') {
      const rpc = JSON.parse(rawBody);
      if (rpc.method === 'initialize') {
        res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'sess-test-1' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: rpc.id,
            result: {
              protocolVersion: '2025-11-25',
              serverInfo: { name: 'tabgecko', version: '0.7.26' },
              capabilities: { tools: {} },
            },
          }),
        );
        return;
      }
      if (rpc.method === 'tools/list') {
        const toolset = url.searchParams.get('toolset') ?? 'full';
        const caps = (url.searchParams.get('caps') ?? '')
          .split(',')
          .map((c) => c.trim())
          .filter(Boolean);
        let filtered = MOCK_TOOLS;
        if (toolset === 'core') {
          filtered = MOCK_TOOLS.filter((t) => {
            if (t.name.startsWith('devtools_')) return caps.includes('devtools_slim') || caps.includes('devtools');
            if (t.name === 'get_proxies') return caps.includes('proxies');
            return true;
          });
        }
        const cursor = rpc.params?.cursor;
        if (!cursor && filtered.length > 8) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: rpc.id,
              result: { tools: filtered.slice(0, 8), nextCursor: 'page2' },
            }),
          );
          return;
        }
        const slice = cursor === 'page2' ? filtered.slice(8) : filtered;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: { tools: slice } }));
        return;
      }
      if (rpc.method === 'tools/call') {
        const { name, arguments: toolArgs = {} } = rpc.params;
        if (name === 'describe_mcp_tool') {
          const found = MOCK_TOOLS.find((t) => t.name === toolArgs.name);
          if (!found) {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(
              JSON.stringify({
                jsonrpc: '2.0',
                id: rpc.id,
                result: {
                  isError: true,
                  content: [{ type: 'text', text: 'Unknown tool' }],
                  structuredContent: { error: { code: 'mcp.tool_not_found', message: 'Unknown tool' } },
                },
              }),
            );
            return;
          }
          const payload = { ...found, category: found.name.startsWith('page_') ? 'page' : 'profiles', scopes: ['runtime:control'] };
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: rpc.id,
              result: { content: [{ type: 'text', text: JSON.stringify(payload) }], structuredContent: payload },
            }),
          );
          return;
        }
        if (name === 'page_snapshot') {
          const payload = {
            target_id: 'tab-1',
            url: 'https://example.test/',
            title: 'Example',
            refs_count: 2,
            elements: [{ ref: '@e1', role: 'button', name: 'Sign in' }],
            snapshot: '- [button] "Sign in" (@e1)\n- [textbox] "Email" (@e2)',
            truncated: false,
          };
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: rpc.id,
              result: { content: [{ type: 'text', text: payload.snapshot }], structuredContent: payload },
            }),
          );
          return;
        }
        if (name === 'page_markdown') {
          const payload = {
            target_id: 'tab-1',
            url: 'https://example.test/docs',
            title: 'Docs',
            main_only: toolArgs.main_only ?? true,
            include_links: true,
            markdown: '# Docs\n\nClean content.',
            chars: 22,
            truncated: false,
          };
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: rpc.id,
              result: { content: [{ type: 'text', text: payload.markdown }], structuredContent: payload },
            }),
          );
          return;
        }
        if (name === 'page_text') {
          const fmt = toolArgs.format ?? 'text';
          const value = fmt === 'markdown' ? '## Heading\n\nBody' : 'Heading Body';
          const payload = { target_id: 'tab-1', format: fmt, text: value, truncated: false };
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: rpc.id,
              result: { content: [{ type: 'text', text: value }], structuredContent: payload },
            }),
          );
          return;
        }
        if (name === 'page_screenshot') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: rpc.id,
              result: { content: [{ type: 'image', data: PNG_1X1_BASE64, mimeType: 'image/png' }] },
            }),
          );
          return;
        }
        const echoed = { called: name, received: toolArgs };
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: rpc.id,
            result: { content: [{ type: 'text', text: JSON.stringify(echoed) }], structuredContent: echoed },
          }),
        );
        return;
      }
    }

    if (req.method === 'DELETE' && url.pathname === '/mcp') {
      res.writeHead(200);
      res.end();
      return;
    }

    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { code: 'route.not_found', message: 'Not found' } }));
  });

  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    baseUrl,
    recorded,
    close: () =>
      new Promise((resolveClose) => {
        server.closeAllConnections();
        server.close(() => resolveClose());
      }),
  };
}

function cleanBaseEnv(overrides) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && !k.startsWith('TABGECKO_') && !k.startsWith('ADBR_')) env[k] = v;
  }
  return { ...env, ...overrides };
}

async function runCli(cliArgs, env) {
  const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_PATH, ...cliArgs], {
    windowsHide: true,
    env: cleanBaseEnv(env),
  });
  return { stdout, stderr };
}

test('page subcommands with --out disk offloading, @file batch, refs/selectors, and humanized flags', async () => {
  const mock = await startMockServer();
  const dir = await mkdtemp(join(tmpdir(), 'tabgecko-cli-test-'));
  const env = { TABGECKO_API_URL: mock.baseUrl, TABGECKO_API_TOKEN: 'tabge_test_secret' };
  try {
    const snapFile = join(dir, 'snap.txt');
    const snapSummary = JSON.parse((await runCli(['page', 'snapshot', 'prof-1', '--out', snapFile], env)).stdout);
    assert.equal(snapSummary.ok, true);
    assert.equal(snapSummary.tool, 'page_snapshot');
    assert.equal(snapSummary.refs_count, 2);
    assert.equal(await readFile(snapFile, 'utf8'), '- [button] "Sign in" (@e1)\n- [textbox] "Email" (@e2)');

    const mdFile = join(dir, 'doc.md');
    const mdSummary = JSON.parse(
      (await runCli(['page', 'markdown', 'prof-1', '--main-only', '--out', mdFile], env)).stdout,
    );
    assert.equal(mdSummary.ok, true);
    assert.equal(mdSummary.tool, 'page_markdown');
    assert.equal(await readFile(mdFile, 'utf8'), '# Docs\n\nClean content.');

    const textFile = join(dir, 'page.md');
    const textSummary = JSON.parse(
      (await runCli(['page', 'text', 'prof-1', '--format', 'markdown', '--out', textFile], env)).stdout,
    );
    assert.equal(textSummary.ok, true);
    assert.equal(textSummary.format, 'markdown');
    assert.equal(await readFile(textFile, 'utf8'), '## Heading\n\nBody');

    const navOut = JSON.parse((await runCli(['page', 'navigate', 'prof-1', 'https://example.test/'], env)).stdout);
    assert.equal(navOut.called, 'page_navigate');
    assert.deepEqual(navOut.received, { profile_id: 'prof-1', url: 'https://example.test/' });

    const clickRefOut = JSON.parse((await runCli(['page', 'click', 'prof-1', '@e1', '--humanized'], env)).stdout);
    assert.equal(clickRefOut.called, 'page_click');
    assert.deepEqual(clickRefOut.received, { profile_id: 'prof-1', ref: '@e1', humanized: true });

    const clickSelOut = JSON.parse((await runCli(['page', 'click', 'prof-1', '#submit-btn'], env)).stdout);
    assert.deepEqual(clickSelOut.received, { profile_id: 'prof-1', selector: '#submit-btn' });

    const clickAtOut = JSON.parse(
      (await runCli(['page', 'click-at', 'prof-1', '120', '240', '--button', 'right', '--humanized'], env)).stdout,
    );
    assert.equal(clickAtOut.called, 'page_click_at');
    assert.deepEqual(clickAtOut.received, {
      profile_id: 'prof-1',
      x: 120,
      y: 240,
      button: 'right',
      humanized: true,
    });

    const typeOut = JSON.parse(
      (await runCli(['page', 'type', 'prof-1', '@e2', 'hello@test.dev', '--humanized'], env)).stdout,
    );
    assert.equal(typeOut.called, 'page_type');
    assert.deepEqual(typeOut.received, {
      profile_id: 'prof-1',
      ref: '@e2',
      text: 'hello@test.dev',
      humanized: true,
    });

    const batchFile = join(dir, 'actions.json');
    await writeFile(
      batchFile,
      JSON.stringify([
        { action: 'navigate', url: 'https://example.test' },
        { action: 'click', ref: '@e1' },
      ]),
    );
    const batchOut = JSON.parse(
      (await runCli(['page', 'batch', 'prof-1', '--actions', '@' + batchFile, '--stop-on-error'], env)).stdout,
    );
    assert.equal(batchOut.called, 'page_batch');
    assert.equal(batchOut.received.stop_on_error, true);
    assert.equal(batchOut.received.actions.length, 2);

    const inlineBatchOut = JSON.parse(
      (await runCli(['page', 'batch', 'prof-1', '--actions', '[{"action":"snapshot"}]'], env)).stdout,
    );
    assert.equal(inlineBatchOut.received.actions[0].action, 'snapshot');

    const shotFile = join(dir, 'shot.png');
    const shotOut = JSON.parse((await runCli(['page', 'screenshot', 'prof-1', '--out', shotFile], env)).stdout);
    assert.equal(shotOut.ok, true);
    assert.equal(shotOut.mime_type, 'image/png');
    const pngBytes = await readFile(shotFile);
    assert.deepEqual(pngBytes, Buffer.from(PNG_1X1_BASE64, 'base64'));
  } finally {
    await rm(dir, { recursive: true, force: true });
    await mock.close();
  }
});

test('mcp list, describe, call subcommands, pagination, and --toolset / --caps forwarding', async () => {
  const mock = await startMockServer();
  const dir = await mkdtemp(join(tmpdir(), 'tabgecko-mcp-cli-'));
  const env = { TABGECKO_API_URL: mock.baseUrl, TABGECKO_API_TOKEN: 'tabge_test_secret' };
  try {
    const coreList = JSON.parse((await runCli(['mcp', 'list', '--toolset', 'core'], env)).stdout);
    assert.equal(coreList.toolset, 'core');
    assert.ok(coreList.items.some((t) => t.name === 'page_markdown'));
    assert.ok(!coreList.items.some((t) => t.name === 'devtools_take_snapshot'));
    assert.ok(!coreList.items.some((t) => t.name === 'get_proxies'));

    const capsList = JSON.parse(
      (await runCli(['mcp', 'list', '--toolset', 'core', '--caps', 'devtools_slim,proxies', '--category', 'devtools'], env))
        .stdout,
    );
    assert.equal(capsList.total, 1);
    assert.equal(capsList.items[0].name, 'devtools_take_snapshot');

    const searchList = JSON.parse((await runCli(['mcp', 'list', '--search', 'markdown'], env)).stdout);
    assert.ok(searchList.items.some((t) => t.name === 'page_markdown'));

    const described = JSON.parse((await runCli(['mcp', 'describe', 'page_batch'], env)).stdout);
    assert.equal(described.name, 'page_batch');
    assert.equal(described.category, 'page');
    assert.ok(described.inputSchema);

    const argsFile = join(dir, 'call-args.json');
    await writeFile(argsFile, JSON.stringify({ limit: 5 }));
    const called = JSON.parse((await runCli(['mcp', 'call', 'get_profiles', '--args', '@' + argsFile], env)).stdout);
    assert.equal(called.called, 'get_profiles');
    assert.deepEqual(called.received, { limit: 5 });

    const calledInline = JSON.parse(
      (await runCli(['mcp', 'call', 'post_profiles_id_start', '--args', '{"id":"prof-1"}'], env)).stdout,
    );
    assert.equal(calledInline.called, 'post_profiles_id_start');
    assert.deepEqual(calledInline.received, { id: 'prof-1' });
  } finally {
    await rm(dir, { recursive: true, force: true });
    await mock.close();
  }
});

test('stdio mcp bridge forwards --toolset/--caps flags and TABGECKO_MCP_TOOLSET/CAPS env vars', async () => {
  const mock = await startMockServer();
  try {
    const runBridgeOnce = (cliArgs, envOverrides) =>
      new Promise((resolveRun, rejectRun) => {
        const child = spawn(process.execPath, [CLI_PATH, ...cliArgs], {
          windowsHide: true,
          env: cleanBaseEnv({
            TABGECKO_API_URL: mock.baseUrl,
            TABGECKO_API_TOKEN: 'tabge_test_secret',
            ...envOverrides,
          }),
        });
        let out = '';
        let err = '';
        child.stdout.on('data', (chunk) => {
          out += chunk.toString('utf8');
        });
        child.stderr.on('data', (chunk) => {
          err += chunk.toString('utf8');
        });
        child.on('error', rejectRun);
        child.on('close', (code) => resolveRun({ code, out, err }));
        child.stdin.write(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
          }) + '\n',
        );
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n');
        child.stdin.end();
      });

    mock.recorded.length = 0;
    const flagRes = await runBridgeOnce(['mcp', '--toolset', 'core', '--caps', 'devtools_slim'], {});
    assert.equal(flagRes.code, 0, flagRes.err);
    const mcpPostsFlag = mock.recorded.filter((r) => r.method === 'POST' && r.pathname === '/mcp');
    assert.ok(mcpPostsFlag.length >= 2);
    assert.equal(mcpPostsFlag[0].search, '?toolset=core&caps=devtools_slim');

    mock.recorded.length = 0;
    const envRes = await runBridgeOnce(['mcp'], {
      TABGECKO_MCP_TOOLSET: 'core',
      TABGECKO_MCP_CAPS: 'proxies',
    });
    assert.equal(envRes.code, 0, envRes.err);
    const mcpPostsEnv = mock.recorded.filter((r) => r.method === 'POST' && r.pathname === '/mcp');
    assert.ok(mcpPostsEnv.length >= 2);
    assert.equal(mcpPostsEnv[0].search, '?toolset=core&caps=proxies');
  } finally {
    await mock.close();
  }
});

test('existing REST CLI commands and help remain backward compatible with zero em-dashes', async () => {
  const mock = await startMockServer();
  const env = { TABGECKO_API_URL: mock.baseUrl, TABGECKO_API_TOKEN: 'tabge_test_secret' };
  try {
    const help = (await runCli(['help'], {})).stdout;
    assert.ok(help.includes('page snapshot'));
    assert.ok(help.includes('mcp list'));
    assert.ok(help.includes('TABGECKO_MCP_TOOLSET'));
    assert.ok(help.includes('cookie-robot'));
    assert.ok(!help.includes('\u2014'));

    const status = JSON.parse((await runCli(['status'], env)).stdout);
    assert.equal(status.status, 'ok');

    const profiles = JSON.parse((await runCli(['profiles', '--limit', '10'], env)).stdout);
    assert.equal(profiles.total, 1);

    await assert.rejects(
      runCli(['mcp', 'list', '--toolset', 'bad!toolset'], env),
      (err) => err.code === 1 && /Invalid --toolset/.test(err.stderr),
    );

    await assert.rejects(
      runCli(['mcp', 'list'], {
        TABGECKO_MCP_URL: mock.baseUrl + '/mcp?token=leaked',
        TABGECKO_API_TOKEN: 'tabge_test_secret',
      }),
      (err) => err.code === 1 && !err.stderr.includes('tabge_test_secret'),
    );
  } finally {
    await mock.close();
  }
});
