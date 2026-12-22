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
];

const PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

async function startMockServer(listTools, respond) {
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
      if (respond?.(rpc, res)) return;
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
        if (listTools) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: listTools(rpc.params?.cursor) }));
          return;
        }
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

async function runCli(cliArgs, env, { preload, input } = {}) {
  const nodeArgs = preload ? ['--import', 'data:text/javascript,' + encodeURIComponent(preload)] : [];
  const child = execFileAsync(process.execPath, [...nodeArgs, CLI_PATH, ...cliArgs], {
    windowsHide: true,
    env: cleanBaseEnv(env),
  });
  if (input !== undefined) child.child.stdin.end(input);
  const { stdout, stderr } = await child;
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

    const checkBridge = ({ code, err, out }, search, included, excluded) => {
      assert.equal(code, 0, err);
      const posts = mock.recorded.filter((r) => r.method === 'POST' && r.pathname === '/mcp');
      assert.deepEqual(posts.map((r) => r.search), [search, search]);
      assert.deepEqual(posts.map((r) => JSON.parse(r.body).method), ['initialize', 'tools/list']);
      const replies = out.trim().split('\n').map((line) => JSON.parse(line));
      assert.deepEqual(replies.map((reply) => reply.id), [1, 2]);
      for (const reply of replies) {
        assert.equal(reply.jsonrpc, '2.0');
        assert.equal('error' in reply, false);
      }
      assert.equal(replies[0].result.protocolVersion, '2025-11-25');
      assert.equal(replies[0].result.serverInfo.name, 'tabgecko');
      const names = replies[1].result.tools.map((tool) => tool.name);
      assert.ok(names.includes(included));
      assert.ok(!names.includes(excluded));
      assert.equal(replies[1].result.nextCursor, 'page2');
    };

    mock.recorded.length = 0;
    const flagRes = await runBridgeOnce(['mcp', '--toolset', 'core', '--caps', 'devtools_slim'], {});
    checkBridge(flagRes, '?toolset=core&caps=devtools_slim', 'devtools_take_snapshot', 'get_proxies');

    mock.recorded.length = 0;
    const envRes = await runBridgeOnce(['mcp'], {
      TABGECKO_MCP_TOOLSET: 'core',
      TABGECKO_MCP_CAPS: 'proxies',
    });
    checkBridge(envRes, '?toolset=core&caps=proxies', 'get_proxies', 'devtools_take_snapshot');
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

    await runCli(['cookie-robot', 'prof-1', 'https://example.com', '--accept-consent'], env).catch(() => undefined);
    const robot = mock.recorded.find((request) => request.pathname === '/api/v1/automation/cookie-robot/run');
    assert.deepEqual(JSON.parse(robot.body), {
      profile_id: 'prof-1',
      accept_consent: true,
      urls: ['https://example.com'],
    });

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

test('mcp list reads the final page even with more than 50 single-tool pages', async (t) => {
  const mock = await startMockServer((cursor) => {
    const index = Number(cursor ?? 0);
    return {
      tools: [{ name: 'get_notes_' + index }],
      ...(index < 50 ? { nextCursor: String(index + 1) } : {}),
    };
  });
  t.after(mock.close);
  const env = { TABGECKO_MCP_URL: mock.baseUrl + '/mcp?page_size=1', TABGECKO_API_TOKEN: 'tabge_test_secret' };
  const list = JSON.parse((await runCli(['mcp', 'list'], env)).stdout);
  assert.equal(list.total, 51);
  assert.equal(list.items.at(-1).name, 'get_notes_50');
});

test('mcp list stops on a repeated cursor without printing a partial catalog', async (t) => {
  const mock = await startMockServer(() => ({ tools: [], nextCursor: 'same' }));
  t.after(mock.close);
  const env = { TABGECKO_API_URL: mock.baseUrl, TABGECKO_API_TOKEN: 'tabge_test_secret' };
  await assert.rejects(
    runCli(['mcp', 'list'], env),
    (err) => err.code === 1 && !err.stdout && /repeated cursor/i.test(err.stderr),
  );
  assert.equal(mock.recorded.length, 2);
});

test('mcp list rejects an invalid catalog page instead of reporting an empty list', async (t) => {
  const mock = await startMockServer(() => ({ tools: null }));
  t.after(mock.close);
  const env = { TABGECKO_API_URL: mock.baseUrl, TABGECKO_API_TOKEN: 'tabge_test_secret' };
  await assert.rejects(
    runCli(['mcp', 'list'], env),
    (err) => err.code === 1 && !err.stdout && /invalid tools\/list/i.test(err.stderr),
  );
});

test('mcp list rejects malformed nextCursor values instead of dropping later pages', async (t) => {
  const mock = await startMockServer(() => ({ tools: [], nextCursor: 1 }));
  t.after(mock.close);
  const env = { TABGECKO_API_URL: mock.baseUrl, TABGECKO_API_TOKEN: 'tabge_test_secret' };
  await assert.rejects(
    runCli(['mcp', 'list'], env),
    (err) => err.code === 1 && !err.stdout && /invalid tools\/list/i.test(err.stderr),
  );
});

test('mcp list rejects unknown toolsets before making requests', async (t) => {
  const mock = await startMockServer();
  t.after(mock.close);
  const env = { TABGECKO_API_URL: mock.baseUrl, TABGECKO_API_TOKEN: 'tabge_test_secret' };
  await assert.rejects(
    runCli(['mcp', 'list', '--toolset=compcat'], env),
    (err) => err.code === 1 && /Invalid --toolset/.test(err.stderr),
  );
  assert.equal(mock.recorded.length, 0);
});

test('mcp list preserves remote page_size, follows the cursor, and uses server categories', async () => {
  const env = {
    TABGECKO_MCP_URL: 'https://mcp.example.test/remote-mcp/v1/mcp?page_size=1',
    TABGECKO_API_TOKEN: 'fixture',
  };
  const preload = `
    globalThis.fetch = async (url, init) => {
      if (new URL(url).search !== '?page_size=1') throw Error('missing page size');
      const { id, params } = JSON.parse(init.body);
      if (params.cursor !== undefined && params.cursor !== 'second') throw Error('unexpected cursor');
      const second = params.cursor === 'second';
      const tool = {
        name: second ? 'get_profiles_id_snapshots' : 'get_search',
        _meta: { 'io.tabgecko/category': second ? 'snapshots' : 'system' },
      };
      return Response.json({
        jsonrpc: '2.0',
        id,
        result: { tools: [tool], nextCursor: second ? undefined : 'second' },
      });
    };
  `;
  const list = JSON.parse((await runCli(['mcp', 'list'], env, { preload })).stdout);
  assert.deepEqual(list.items.map((item) => item.category), ['system', 'snapshots']);
  const filtered = JSON.parse((await runCli(['mcp', 'list', '--category', 'snapshot'], env, { preload })).stdout);
  assert.deepEqual(filtered.items.map((item) => item.name), ['get_profiles_id_snapshots']);
});

test('mcp list rejects malformed entries on later catalog pages', async (t) => {
  let invalid;
  const mock = await startMockServer((cursor) =>
    cursor ? { tools: [invalid] } : { tools: [{ name: 'first' }], nextCursor: 'second' },
  );
  t.after(mock.close);
  const env = { TABGECKO_API_URL: mock.baseUrl, TABGECKO_API_TOKEN: 'tabge_test_secret' };
  for (invalid of [null, {}, { name: 7 }, { name: ' ' }, []]) {
    await assert.rejects(
      runCli(['mcp', 'list'], env),
      (error) => error.code === 1 && !error.stdout && /invalid tools\/list/i.test(error.stderr),
    );
  }
});

test('mcp call rejects invalid JSON-RPC envelopes and mismatched or missing results', async (t) => {
  let reply;
  const mock = await startMockServer(undefined, (_rpc, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(reply));
    return true;
  });
  t.after(mock.close);
  const env = { TABGECKO_API_URL: mock.baseUrl, TABGECKO_API_TOKEN: 'tabge_test_secret' };
  const valid = { jsonrpc: '2.0', id: 1, result: { content: [] } };
  for (reply of [
    {},
    { jsonrpc: '2.0', id: 1 },
    { ...valid, id: 2 },
    { ...valid, id: '1' },
    { ...valid, jsonrpc: '1.0' },
    { ...valid, error: { code: -32600, message: 'invalid' } },
    { ...valid, result: null },
    { ...valid, result: {} },
  ]) {
    await assert.rejects(
      runCli(['mcp', 'call', 'get_search'], env),
      (error) => error.code === 1 && !error.stdout && /invalid/i.test(error.stderr),
    );
  }
});

test('mcp describe propagates transient failures instead of printing a partial schema', async (t) => {
  const mock = await startMockServer(undefined, (rpc, res) => {
    if (rpc.method !== 'tools/call') return false;
    res.writeHead(429, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { code: 'rate_limit', message: 'Try later' } }));
    return true;
  });
  t.after(mock.close);
  const env = { TABGECKO_API_URL: mock.baseUrl, TABGECKO_API_TOKEN: 'tabge_test_secret' };
  await assert.rejects(
    runCli(['mcp', 'describe', 'get_profiles'], env),
    (error) => error.code === 1 && !error.stdout && /429.*rate_limit.*Try later/.test(error.stderr),
  );
  assert.equal(mock.recorded.length, 1);
});

test('mcp describe marks legacy list-only descriptions as reduced', async (t) => {
  const list = () => ({ tools: [{ name: 'get_profiles', _meta: { 'io.tabgecko/category': 'custom' } }] });
  const mock = await startMockServer(list, (rpc, res) => {
    if (rpc.method !== 'tools/call') return false;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, error: { code: -32601, message: 'Method not found' } }));
    return true;
  });
  t.after(mock.close);
  const env = { TABGECKO_API_URL: mock.baseUrl, TABGECKO_API_TOKEN: 'tabge_test_secret' };
  const result = JSON.parse((await runCli(['mcp', 'describe', 'get_profiles'], env)).stdout);
  assert.equal(result.name, 'get_profiles');
  assert.equal(result.category, 'custom');
  assert.equal(result.source, 'tools/list');
  assert.equal(result.reduced, true);
});

for (const format of ['json', 'sse']) {
  test('mcp reads fragmented UTF-8 ' + format + ' in linear work', async () => {
    const env = { TABGECKO_MCP_URL: 'http://127.0.0.1/mcp', TABGECKO_API_TOKEN: 'fixture' };
    const preload = `
      const payload = JSON.stringify({
        jsonrpc: '2.0', id: 1, result: { tools: [{ name: 'get_search', description: 'ü'.repeat(65000) }] },
      });
      const sse = ${format === 'sse'};
      const bytes = Buffer.from(sse ? 'data: ' + payload + '\\r\\n\\r\\n' : payload);
      globalThis.fetch = async () => {
        let offset = 0;
        const body = new ReadableStream({
          pull(controller) {
            if (offset >= bytes.length) return controller.close();
            const end = Math.min(offset + 1023, bytes.length - 4 > offset ? bytes.length - 4 : offset + 1);
            controller.enqueue(bytes.subarray(offset, end));
            offset = end;
          },
        });
        const response = new Response(body, {
          headers: { 'content-type': sse ? 'text/event-stream' : 'application/json' },
        });
        let scanned = 0;
        const byteLength = Buffer.byteLength;
        Buffer.byteLength = (value, ...args) => {
          if (typeof value === 'string') scanned += value.length;
          return byteLength(value, ...args);
        };
        process.once('exit', () => process.stderr.write(String(scanned)));
        return response;
      };
    `;
    const result = await runCli(['mcp', 'list'], env, { preload });
    assert.equal(JSON.parse(result.stdout).items[0].description, 'ü'.repeat(65000));
    assert.ok(Number(result.stderr) < 400000, result.stderr);
  });
}

test('stdio parses each input line once and replies to valid requests after malformed input', async (t) => {
  const mock = await startMockServer();
  t.after(mock.close);
  const env = { TABGECKO_API_URL: mock.baseUrl, TABGECKO_API_TOKEN: 'tabge_test_secret' };
  const preload = `
    const parse = JSON.parse;
    let count = 0;
    JSON.parse = (line, ...args) => {
      if (typeof line === 'string' && line.includes('"method":"tools/list"')) count++;
      return parse(line, ...args);
    };
    process.once('exit', () => process.stderr.write(String(count)));
  `;
  const input = 'bad\n' + JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/list' }) + '\n';
  const result = await runCli(['mcp'], env, { preload, input });
  const replies = result.stdout.trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(replies[0].error.code, -32700);
  assert.equal(replies[1].id, 7);
  assert.equal(result.stderr, '1');
});

test('stdio exits unsuccessfully when a reply cannot be written', async (t) => {
  const mock = await startMockServer();
  t.after(mock.close);
  const env = { TABGECKO_API_URL: mock.baseUrl, TABGECKO_API_TOKEN: 'tabge_test_secret' };
  const preload = `
    process.stdout.write = (_chunk, done) => {
      queueMicrotask(() => done(new Error('synthetic write failure')));
      return false;
    };
  `;
  const input = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n';
  await assert.rejects(
    runCli(['mcp'], env, { preload, input }),
    (error) => error.code === 1 && !error.stdout && /MCP.*(ausgabe|output)/i.test(error.stderr),
  );
  assert.equal(mock.recorded.length, 1);
});
