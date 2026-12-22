#!/usr/bin/env node
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
const args = process.argv.slice(2);
function readEnv(suffix, env = process.env) {
  const primary = env['TABGECKO_' + suffix];
  if (primary !== undefined && primary !== '') return primary;
  const legacy = env['ADBR_' + suffix];
  return legacy !== undefined && legacy !== '' ? legacy : undefined;
}
function readEnvDefined(suffix, env = process.env) {
  const primary = env['TABGECKO_' + suffix];
  if (primary !== undefined && primary !== '') return primary;
  const legacy = env['ADBR_' + suffix];
  if (legacy !== undefined && legacy !== '') return legacy;
  return primary !== undefined ? primary : legacy;
}
function resolveToken(env = process.env) {
  return env.TABGECKO_API_TOKEN || env.TABGECKO_MCP_TOKEN || env.ADBR_API_TOKEN || env.ADBR_MCP_TOKEN || '';
}
const token = resolveToken(process.env);
async function jsonFile(path, label, optional = false) {
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (optional && error.code === 'ENOENT') return null;
    throw new Error(label + ' could not be read.', { cause: error });
  }
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error(label + ' is not valid UTF-8 JSON.');
  }
}
function readJsonSync(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}
function applicationDirectory(base) {
  const current = join(base, 'TabGecko');
  const legacy = join(base, 'ADBrowser');
  if (existsSync(current)) {
    if (existsSync(legacy) && realpathSync(current) !== realpathSync(legacy))
      throw new Error(
        'Separate TabGecko and ADBrowser data folders exist. Set TABGECKO_BOOTSTRAP_DIR or ADBR_BOOTSTRAP_DIR explicitly.',
      );
    return current;
  }
  return existsSync(legacy) ? legacy : current;
}
function defaultBootstrapDir(env = process.env) {
  if (process.platform === 'darwin' && !env.LOCALAPPDATA)
    return join(applicationDirectory(join(homedir(), 'Library', 'Application Support')), 'Core');
  const base =
    env.LOCALAPPDATA ||
    (process.platform === 'win32' ? join(homedir(), 'AppData', 'Local') : join(homedir(), '.local', 'share'));
  return applicationDirectory(base);
}
async function restBaseUrl() {
  const envUrl = readEnv('API_URL');
  if (envUrl) return envUrl;
  const directory = readEnv('BOOTSTRAP_DIR') || defaultBootstrapDir(process.env);
  const config = await jsonFile(join(directory, 'bootstrap.json'), 'Bootstrap configuration', true);
  if (
    config !== null &&
    (!config || typeof config !== 'object' || typeof config.data_root !== 'string' || !config.data_root)
  )
    throw new Error('Bootstrap configuration requires a data_root path.');
  const runtime = await jsonFile(
    join(config?.data_root || directory, 'runtime', 'api.json'),
    'API runtime configuration',
  );
  const url = runtime?.native?.url || runtime?.mcp?.url?.replace(/\/mcp$/, '');
  if (typeof url !== 'string' || !url)
    throw new Error('No local API URL found. Start the application or set TABGECKO_API_URL.');
  return url;
}
function hasControlCharacters(value) {
  return [...value].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
}
function restPath(route) {
  if (typeof route !== 'string' || /[\s\\#]/.test(route)) throw new Error('Invalid API path.');
  const path = route.split('?')[0];
  if (!/^\/(api\/v1\/|status$|openapi\.json$)/.test(path)) throw new Error('Invalid API path.');
  for (const part of path.split('/')) {
    let decoded;
    try {
      decoded = decodeURIComponent(part);
    } catch {
      throw new Error('Invalid API path encoding.');
    }
    if (decoded === '.' || decoded === '..' || /[\\/]/.test(decoded) || hasControlCharacters(decoded))
      throw new Error('Invalid API path.');
  }
}
async function restRequest(method, route, body) {
  restPath(route);
  let base;
  try {
    base = new URL(await restBaseUrl());
  } catch (error) {
    if (error instanceof TypeError) throw new Error('Invalid local API URL.', { cause: error });
    throw error;
  }
  if (
    !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname) ||
    base.protocol !== 'http:' ||
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    !['/', '/mcp'].includes(base.pathname)
  )
    throw new Error('Only a loopback HTTP API base URL without credentials, query or fragment is supported.');
  const rawTimeout = readEnvDefined('API_TIMEOUT_MS');
  const timeout = rawTimeout === undefined ? 30000 : Number(rawTimeout);
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 300000)
    throw new Error('TABGECKO_API_TIMEOUT_MS / ADBR_API_TIMEOUT_MS must be an integer from 1 to 300000.');
  if (!token.trim()) throw new Error('TABGECKO_API_TOKEN (or ADBR_API_TOKEN) is required.');
  if (hasControlCharacters(token))
    throw new Error('TABGECKO_API_TOKEN / ADBR_API_TOKEN contains invalid characters.');
  const hasJsonMethod = ['POST', 'PUT', 'PATCH'].includes(method);
  const requestBody = body === undefined ? (hasJsonMethod ? '{}' : undefined) : JSON.stringify(body);
  let response;
  let text;
  try {
    response = await fetch(new URL(route, base), {
      method,
      redirect: 'manual',
      headers: {
        Authorization: 'Bearer ' + token,
        Accept: 'application/json',
        ...(requestBody === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: requestBody,
      signal: AbortSignal.timeout(timeout),
    });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw new Error('HTTP ' + response.status + ': Redirects are not allowed.');
    }
    text = await response.text();
  } catch (error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError')
      throw new Error(
        'API request timed out. The operation may still have completed; inspect its state before retrying.',
        { cause: error },
      );
    if (response?.status >= 300 && response.status < 400) throw error;
    throw new Error('Local API connection failed. Check the application and API URL.', { cause: error });
  }
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new Error('HTTP ' + response.status + ': Response is not valid JSON.');
  }
  if (!response.ok) {
    const code =
      typeof data?.error?.code === 'string' && /^[a-z][a-z0-9_.-]{0,99}$/.test(data.error.code)
        ? ' (' + data.error.code + ')'
        : '';
    throw new Error('HTTP ' + response.status + code + ': Request failed.');
  }
  return data;
}
function profilesPath(options) {
  const query = new URLSearchParams({ limit: '100', pinned_first: 'false' });
  const seen = new Set();
  for (let index = 0; index < options.length; index += 2) {
    const option = options[index];
    const value = options[index + 1];
    if (!['--cursor', '--limit'].includes(option) || !value || value.startsWith('--') || seen.has(option))
      throw new Error('Usage: profiles [--limit 1..100] [--cursor CURSOR]');
    seen.add(option);
    if (option === '--limit' && (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 100))
      throw new Error('Profile limit must be from 1 to 100.');
    query.set(option.slice(2), value);
  }
  return '/api/v1/profiles?' + query;
}

const MCP_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function validRpcId(value) {
  return typeof value === 'string' || (typeof value === 'number' && Number.isSafeInteger(value));
}
function validRpcMessage(value) {
  if (!isRecord(value) || value.jsonrpc !== '2.0') return false;
  if ('method' in value)
    return (
      typeof value.method === 'string' &&
      value.method.length > 0 &&
      (!('id' in value) || validRpcId(value.id)) &&
      (!('params' in value) || isRecord(value.params)) &&
      !('result' in value) &&
      !('error' in value)
    );
  return (
    validRpcId(value.id) &&
    'result' in value !== 'error' in value &&
    (!('error' in value) ||
      (isRecord(value.error) &&
        Number.isInteger(value.error.code) &&
        typeof value.error.message === 'string'))
  );
}
const MAX_LINE_BYTES = 20 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 20 * 1024 * 1024;
const MAX_PENDING = 8;
const MAX_QUEUED = 128;
const VERSION_META = 'io.modelcontextprotocol/protocolVersion';
const REMOTE_MCP_PATH =
  /^\/remote-mcp\/v1\/(?:(?:oauth\/)?mcp|pairs\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/mcp)$/i;
const VALID_TOOLSET_RE = /^[a-z0-9_-]{1,32}$/i;
const VALID_CAPS_RE = /^[a-z0-9_,-]{1,256}$/i;
function allowedSearch(url) {
  if (!url.search) return true;
  const seen = new Set();
  for (const [key, value] of url.searchParams.entries()) {
    if (seen.has(key)) return false;
    seen.add(key);
    if (key === 'toolset') {
      if (!VALID_TOOLSET_RE.test(value)) return false;
    } else if (key === 'caps') {
      if (!VALID_CAPS_RE.test(value)) return false;
    } else if (key === 'page_size') {
      if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 500) return false;
    } else {
      return false;
    }
  }
  return true;
}
function transportErrorMessage(caught, aborted) {
  if (aborted) return 'MCP-Verbindung beendet';
  const error = caught instanceof Error ? caught : null;
  const cause = error && 'cause' in error && error.cause instanceof Error ? error.cause : null;
  const code = cause?.code ?? error?.code;
  if (error?.name === 'TimeoutError' || cause?.name === 'TimeoutError')
    return 'MCP-Anfrage hat das Zeitlimit überschritten';
  if (error?.name === 'AbortError' || cause?.name === 'AbortError') return 'MCP-Anfrage abgebrochen';
  if (code === 'ECONNREFUSED' || code === 'ENOENT' || code === 'EHOSTUNREACH' || code === 'ENOTFOUND')
    return 'TabGecko MCP-Dienst nicht erreichbar (' + String(code) + ')';
  if (code === 'ECONNRESET' || code === 'UND_ERR_SOCKET' || code === 'EPIPE')
    return 'Verbindung zum MCP-Dienst unterbrochen (' + String(code) + ')';
  if (
    error?.message === 'HTTP-Antwort zu groß' ||
    error?.message === 'SSE-Ereignis zu groß' ||
    error?.message === 'Leere HTTP-Antwort' ||
    error?.message === 'SSE-Verbindung ohne Abschluss beendet' ||
    error?.message === 'Ungültige MCP-Antwort' ||
    error?.message === 'Unerwartete Serveranfrage' ||
    error?.message === 'Falsche Anfragekennung' ||
    error?.message === 'Nicht unterstützte MCP-Protokollversion'
  )
    return error.message;
  if (error instanceof SyntaxError) return 'Ungültige JSON-Antwort vom MCP-Dienst';
  return 'MCP-Übertragung fehlgeschlagen';
}
function encodeMcpHeader(value) {
  return /^[\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?$/.test(value) &&
    !(value.startsWith('=?base64?') && value.endsWith('?='))
    ? value
    : '=?base64?' + Buffer.from(value).toString('base64') + '?=';
}

const DEFAULT_REQUEST_TIMEOUT_MS = 150000;
function mcpRequestTimeout(env) {
  const mcpValue = readEnvDefined('MCP_TIMEOUT_MS', env);
  const value = mcpValue !== undefined ? mcpValue : readEnvDefined('API_TIMEOUT_MS', env);
  if (value === undefined) return DEFAULT_REQUEST_TIMEOUT_MS;
  const label =
    mcpValue !== undefined
      ? 'TABGECKO_MCP_TIMEOUT_MS / ADBR_MCP_TIMEOUT_MS'
      : 'TABGECKO_API_TIMEOUT_MS / ADBR_API_TIMEOUT_MS';
  if (!/^\d+$/.test(value) || Number(value) < 1000 || Number(value) > 600000)
    throw new Error(`${label} must be an integer from 1000 to 600000.`);
  return Number(value);
}
function resolveMcpUrl(env, overrides = {}) {
  let address = readEnv('MCP_URL', env) || readEnv('API_URL', env);
  if (!address) {
    let bootstrapDir = readEnv('BOOTSTRAP_DIR', env);
    if (!bootstrapDir) {
      try {
        bootstrapDir = defaultBootstrapDir(env);
      } catch {
        return null;
      }
    }
    const bootstrap = readJsonSync(join(bootstrapDir, 'bootstrap.json'));
    const root =
      typeof bootstrap?.data_root === 'string' && bootstrap.data_root ? bootstrap.data_root : bootstrapDir;
    const runtime = readJsonSync(join(root, 'runtime', 'api.json'));
    address = runtime?.mcp?.url ?? runtime?.native?.url;
  }
  if (typeof address !== 'string') return null;
  try {
    const url = new URL(address);
    if (url.username || url.password || url.hash) return null;
    const isRemote = url.protocol === 'https:';
    if (isRemote) {
      if (!url.hostname || !REMOTE_MCP_PATH.test(url.pathname)) return null;
    } else {
      if (
        url.protocol !== 'http:' ||
        !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
        !['/', '/mcp', '/mcp/'].includes(url.pathname)
      )
        return null;
      url.pathname = '/mcp';
    }
    const envToolset = readEnv('MCP_TOOLSET', env);
    const envCaps = readEnv('MCP_CAPS', env);
    if (overrides.toolset !== undefined) {
      if (!VALID_TOOLSET_RE.test(overrides.toolset)) return null;
      url.searchParams.set('toolset', overrides.toolset);
    } else if (!url.searchParams.has('toolset') && envToolset) {
      if (!VALID_TOOLSET_RE.test(envToolset)) return null;
      url.searchParams.set('toolset', envToolset);
    }
    if (overrides.caps !== undefined) {
      if (!VALID_CAPS_RE.test(overrides.caps)) return null;
      url.searchParams.set('caps', overrides.caps);
    } else if (!url.searchParams.has('caps') && envCaps) {
      if (!VALID_CAPS_RE.test(envCaps)) return null;
      url.searchParams.set('caps', envCaps);
    }
    if (!allowedSearch(url)) return null;
    return url.href;
  } catch {
    return null;
  }
}
async function responseMessages(response, onMessage, options = {}) {
  if (!response.body) throw new Error('Leere HTTP-Antwort');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const sse =
    response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() === 'text/event-stream';
  const chunks = [];
  let bytes = 0;
  let data = [];
  let eventBytes = 0;
  let complete = false;
  let skipLf = false;
  let eventId;
  const line = async (value) => {
    if (value === '') {
      if (data.length) {
        const message = JSON.parse(data.join('\n'));
        await onMessage(message);
        if (eventId !== undefined) options.onEventId?.(eventId);
        if (isRecord(message) && !('method' in message)) complete = true;
      }
      data = [];
      eventBytes = 0;
    } else if (value === 'id' || value.startsWith('id:')) {
      const candidate = value.slice(3).replace(/^ /, '');
      if (!candidate.includes('\0')) eventId = candidate;
    } else if (value === 'data' || value.startsWith('data:')) {
      const part = value.slice(5).replace(/^ /, '');
      eventBytes += Buffer.byteLength(part) + 1;
      if (eventBytes > MAX_RESPONSE_BYTES) throw new Error('SSE-Ereignis zu groß');
      data.push(part);
    }
  };
  const append = (text, size) => {
    bytes += size;
    if (bytes > MAX_RESPONSE_BYTES) throw new Error('HTTP-Antwort zu groß');
    if (text) chunks.push(text);
  };
  const consumeSse = async (text) => {
    if (!text) return;
    if (skipLf && text.startsWith('\n')) text = text.slice(1);
    skipLf = false;
    let start = 0;
    for (const match of text.matchAll(/\r\n?|\n/g)) {
      const part = text.slice(start, match.index);
      append(part, Buffer.byteLength(part));
      const value = chunks.join('');
      chunks.length = 0;
      bytes = 0;
      await line(value);
      if (complete) return;
      start = match.index + match[0].length;
      skipLf = match[0] === '\r' && start === text.length;
    }
    const tail = text.slice(start);
    append(tail, Buffer.byteLength(tail));
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const text = decoder.decode(value, { stream: true });
      if (sse) await consumeSse(text);
      else append(text, value.byteLength);
      if (complete) return;
    }
    if (sse) {
      await consumeSse(decoder.decode());
      if (!complete && options.requireResult !== false)
        throw new Error('SSE-Verbindung ohne Abschluss beendet');
    } else {
      append(decoder.decode(), 0);
      await onMessage(JSON.parse(chunks.join('')));
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
async function runStdioBridge(input, output, env, options = {}) {
  const mcpOverrides = {
    ...(options.toolset !== undefined ? { toolset: options.toolset } : {}),
    ...(options.caps !== undefined ? { caps: options.caps } : {}),
  };
  const token = resolveToken(env);
  const requestTimeoutMs = options.requestTimeoutMs ?? mcpRequestTimeout(env);
  const abort = new AbortController();
  const pending = new Set();
  let version;
  let session;
  let notificationsAbort;
  let notificationsTask;
  const subscriptions = new Set();
  const requests = new Map();
  const listens = new Set();
  const closing = new Set();
  const resetSession = (expected) => {
    if (expected && session !== expected) return;
    session = undefined;
    notificationsAbort?.abort();
    notificationsAbort = undefined;
    subscriptions.clear();
  };
  const closeSession = (url, id, protocol) => {
    const work = fetch(url, {
      method: 'DELETE',
      headers: {
        authorization: 'Bearer ' + token,
        'mcp-session-id': id,
        ...(protocol ? { 'mcp-protocol-version': protocol } : {}),
      },
      signal: AbortSignal.timeout(2000),
    })
      .then((r) => r.body?.cancel())
      .catch(() => undefined)
      .finally(() => closing.delete(work));
    closing.add(work);
    return work;
  };
  const slots = new Set();
  let active = 0;
  const acquire = async (signal) => {
    while (active >= MAX_PENDING) {
      signal.throwIfAborted();
      await new Promise((resolve) => {
        const wake = () => {
          slots.delete(wake);
          signal.removeEventListener('abort', wake);
          resolve();
        };
        slots.add(wake);
        signal.addEventListener('abort', wake, { once: true });
      });
    }
    signal.throwIfAborted();
    active++;
  };
  const release = () => {
    active--;
    slots.values().next().value?.();
  };
  let outputFailed = false;
  let shutdownTimer;
  const stop = () => {
    abort.abort();
    input.destroy();
  };
  const failOutput = () => {
    outputFailed = true;
    stop();
  };
  const onEnd = () => {
    shutdownTimer = setTimeout(() => abort.abort(), options.shutdownTimeoutMs ?? 5000);
    shutdownTimer.unref();
  };
  const write = (message) =>
    new Promise((resolve) => {
      if (outputFailed || output.destroyed || output.writableEnded) {
        failOutput();
        resolve();
        return;
      }
      const timer = setTimeout(() => {
        failOutput();
        resolve();
      }, options.writeTimeoutMs ?? 5000);
      timer.unref();
      const finish = (error) => {
        clearTimeout(timer);
        if (error) failOutput();
        resolve();
      };
      try {
        output.write(JSON.stringify(message) + '\n', finish);
      } catch (error) {
        finish(error);
      }
    });
  const rpcError = (id, code, message) => write({ jsonrpc: '2.0', id, error: { code, message } });
  const listenLegacy = (url, sessionId, protocol) => {
    notificationsAbort?.abort();
    notificationsAbort = new AbortController();
    const signal = AbortSignal.any([abort.signal, notificationsAbort.signal]);
    subscriptions.clear();
    notificationsTask = (async () => {
      let lastId;
      let reconnect = false;
      let retry = 250;
      let rateLimited = 0;
      while (!signal.aborted) {
        try {
          const response = await fetch(url, {
            method: 'GET',
            redirect: 'error',
            signal,
            headers: {
              authorization: 'Bearer ' + token,
              accept: 'text/event-stream',
              'mcp-session-id': sessionId,
              'mcp-protocol-version': protocol,
              ...(lastId ? { 'last-event-id': lastId } : {}),
            },
          });
          if (!response.ok) {
            const retryAfter = response.headers.get('retry-after');
            await response.body?.cancel();
            if (response.status === 409 && lastId) {
              lastId = undefined;
              reconnect = true;
              continue;
            }
            if (response.status === 404) {
              resetSession(sessionId);
              return;
            }
            if ([400, 401, 403, 405, 406].includes(response.status)) return;
            if (response.status === 429) {
              rateLimited++;
              if (rateLimited >= 5) return;
              const parsed =
                retryAfter && /^\d+$/.test(retryAfter.trim()) ? Number(retryAfter.trim()) * 1000 : 0;
              retry = Math.max(retry, Math.min(Math.max(parsed, 5000), 60000));
            }
            throw new Error('SSE-Verbindung fehlgeschlagen');
          }
          if (reconnect && !signal.aborted) {
            await write({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
            for (const uri of subscriptions)
              await write({ jsonrpc: '2.0', method: 'notifications/resources/updated', params: { uri } });
          }
          retry = 250;
          rateLimited = 0;
          await responseMessages(
            response,
            async (message) => {
              if (signal.aborted) return;
              if (!validRpcMessage(message) || !('method' in message) || message.id !== undefined)
                throw new Error('Ungültige SSE-Benachrichtigung');
              await write(message);
            },
            {
              requireResult: false,
              onEventId: (id) => {
                lastId = id;
              },
            },
          );
        } catch {
          if (signal.aborted) return;
        }
        reconnect = true;
        await new Promise((resolve) => {
          const done = () => {
            clearTimeout(timer);
            signal.removeEventListener('abort', done);
            resolve();
          };
          const timer = setTimeout(done, retry);
          signal.addEventListener('abort', done, { once: true });
          if (signal.aborted) done();
        });
        retry = Math.min(retry * 2, rateLimited > 0 ? 60000 : 15000);
      }
    })();
  };
  const forward = async (line, message) => {
    if (!validRpcMessage(message)) {
      await rpcError(null, -32600, 'Ungültige JSON-RPC-Nachricht');
      return;
    }
    const request = message;
    const expectsResponse = request.method !== undefined && request.id !== undefined;
    const error = async (text) => {
      if (expectsResponse) await rpcError(request.id, -32000, text);
    };
    if (request.method === 'notifications/cancelled') {
      const cancelled = request.params?.requestId;
      if (typeof cancelled === 'string' || typeof cancelled === 'number') requests.get(cancelled)?.abort();
      if (!session) return;
    }
    const metadata = isRecord(request.params?._meta) ? request.params._meta : {};
    const modern = typeof metadata[VERSION_META] === 'string';
    const controller = new AbortController();
    if (expectsResponse) {
      if (requests.has(request.id) || requests.size >= MAX_QUEUED) {
        await error('Zu viele oder doppelte MCP-Anfragen');
        return;
      }
      requests.set(request.id, controller);
    }
    const url = resolveMcpUrl(env, mcpOverrides);
    if (!url) {
      await error('Keine gültige lokale MCP-Adresse verfügbar');
      requests.delete(request.id);
      return;
    }
    if (!token) {
      await error('TABGECKO_API_TOKEN (oder ADBR_API_TOKEN) fehlt');
      requests.delete(request.id);
      return;
    }
    const listening = modern && request.method === 'subscriptions/listen';
    const signal = AbortSignal.any([
      abort.signal,
      controller.signal,
      ...(listening ? [] : [AbortSignal.timeout(requestTimeoutMs)]),
    ]);
    let acquired = false;
    if (listening) listens.add(controller);
    try {
      if (!listening) {
        await acquire(signal);
        acquired = true;
      }
      const sentSession = !modern && request.method !== 'initialize' ? session : undefined;
      const response = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        headers: {
          authorization: 'Bearer ' + token,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...(modern
            ? {
                'mcp-protocol-version': String(metadata[VERSION_META]),
                'mcp-method': request.method,
                ...(request.method === 'resources/read'
                  ? { 'mcp-name': encodeMcpHeader(String(request.params?.uri ?? '')) }
                  : ['tools/call', 'prompts/get'].includes(request.method ?? '')
                    ? { 'mcp-name': encodeMcpHeader(String(request.params?.name ?? '')) }
                    : {}),
              }
            : {
                ...(version ? { 'mcp-protocol-version': version } : {}),
                ...(sentSession ? { 'mcp-session-id': sentSession } : {}),
              }),
        },
        body: line,
        signal,
      });
      if (response.status === 404 && sentSession) resetSession(sentSession);
      if (!expectsResponse) {
        await response.body?.cancel();
        return;
      }
      if (response.status === 202 || response.status === 204) {
        await response.body?.cancel();
        await error('MCP-Anfrage ohne Antwort');
        return;
      }
      if (!response.ok && !response.headers.get('content-type')?.toLowerCase().includes('application/json')) {
        await response.body?.cancel();
        await error(
          response.status === 404 && sentSession
            ? 'HTTP 404: MCP-Sitzung abgelaufen; bitte neu initialisieren'
            : 'HTTP ' + response.status,
        );
        return;
      }
      let final = false;
      await responseMessages(response, async (body) => {
        if (controller.signal.aborted) return;
        if (
          !response.ok &&
          isRecord(body) &&
          !('jsonrpc' in body) &&
          isRecord(body.error) &&
          typeof body.error.code === 'string'
        ) {
          const message =
            typeof body.error.message === 'string' ? body.error.message : 'Anfrage fehlgeschlagen';
          const details = isRecord(body.error.details) ? body.error.details : {};
          const requestId = typeof body.request_id === 'string' ? body.request_id : undefined;
          await write({
            jsonrpc: '2.0',
            id: request.id,
            error: {
              code: -32000,
              message: `HTTP ${response.status}: ${body.error.code}: ${message}`,
              data: {
                http_status: response.status,
                code: body.error.code,
                details,
                ...(requestId ? { request_id: requestId } : {}),
              },
            },
          });
          final = true;
          return;
        }
        if (!response.ok && isRecord(body) && body.id === null && isRecord(body.error)) {
          const code =
            typeof body.error.code === 'number' && Number.isInteger(body.error.code)
              ? body.error.code
              : -32000;
          const message =
            typeof body.error.message === 'string' && body.error.message
              ? body.error.message
              : response.status === 404 && sentSession
                ? 'HTTP 404: MCP-Sitzung abgelaufen; bitte neu initialisieren'
                : 'HTTP ' + response.status;
          await write({
            jsonrpc: '2.0',
            id: request.id,
            error: {
              code,
              message,
              ...(body.error.data !== undefined ? { data: body.error.data } : {}),
            },
          });
          final = true;
          return;
        }
        if (!validRpcMessage(body)) throw Error('Ungültige MCP-Antwort');
        if ('method' in body) {
          if (body.id !== undefined) throw Error('Unerwartete Serveranfrage');
          await write(body);
          return;
        }
        if (body.id !== request.id) throw Error('Falsche Anfragekennung');
        if (request.method === 'initialize' && isRecord(body.result)) {
          const negotiated = body.result.protocolVersion;
          if (typeof negotiated !== 'string' || !MCP_PROTOCOL_VERSIONS.includes(negotiated))
            throw Error('Nicht unterstützte MCP-Protokollversion');
          const previous = { session, version };
          version = negotiated;
          session = response.headers.get('mcp-session-id') ?? undefined;
          if (previous.session && previous.session !== session)
            void closeSession(url, previous.session, previous.version);
          if (session) listenLegacy(url, session, negotiated);
        }
        if (!body.error && typeof request.params?.uri === 'string') {
          if (request.method === 'resources/subscribe') subscriptions.add(request.params.uri);
          if (request.method === 'resources/unsubscribe') subscriptions.delete(request.params.uri);
        }
        final = true;
        await write(body);
      });
      if (!final && !controller.signal.aborted) await error('MCP-Antwort fehlt');
    } catch (caught) {
      if (!controller.signal.aborted) await error(transportErrorMessage(caught, abort.signal.aborted));
    } finally {
      if (acquired) release();
      listens.delete(controller);
      if (expectsResponse) requests.delete(request.id);
    }
  };
  output.on('error', failOutput);
  output.on('close', failOutput);
  input.once('end', onEnd);
  input.once('error', stop);
  const decoder = new StringDecoder('utf8');
  let buffer = '';
  let oversized = false;
  const accept = async (line) => {
    if (!line.trim() || abort.signal.aborted) return;
    if (pending.size >= MAX_QUEUED + MAX_PENDING) {
      await rpcError(null, -32000, 'Zu viele MCP-Anfragen');
      return;
    }
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      await rpcError(null, -32700, 'Ungültiges JSON');
      return;
    }
    const task = forward(line, message).finally(() => pending.delete(task));
    pending.add(task);
    if (isRecord(message) && message.method === 'initialize') await task;
  };
  try {
    for await (const chunk of input) {
      buffer += typeof chunk === 'string' ? chunk : decoder.write(chunk);
      let newline;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, '');
        buffer = buffer.slice(newline + 1);
        if (!oversized && Buffer.byteLength(line) > MAX_LINE_BYTES)
          await rpcError(null, -32600, 'MCP-Nachricht zu groß');
        else if (!oversized) await accept(line);
        oversized = false;
      }
      if (Buffer.byteLength(buffer) > MAX_LINE_BYTES) {
        if (!oversized) await rpcError(null, -32600, 'MCP-Nachricht zu groß');
        oversized = true;
        buffer = '';
      }
    }
    buffer += decoder.end();
    if (buffer.trim() && !oversized && !abort.signal.aborted)
      await rpcError(null, -32600, 'Unvollständige MCP-Zeile');
  } catch {
    abort.abort();
  } finally {
    for (const listen of listens) listen.abort();
    await Promise.allSettled([...pending]);
    notificationsAbort?.abort();
    await notificationsTask;
    if (session) {
      const url = resolveMcpUrl(env, mcpOverrides);
      if (url) await closeSession(url, session, version);
    }
    await Promise.allSettled([...closing]);
    if (shutdownTimer) clearTimeout(shutdownTimer);
    input.off('end', onEnd);
    input.off('error', stop);
    output.off('error', failOutput);
    output.off('close', failOutput);
  }
  if (outputFailed) throw new Error('MCP-Ausgabe fehlgeschlagen');
}

function parseProxyOption(raw) {
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)) {
    return { mode: 'ref', proxy_id: raw };
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('Usage: --proxy PROTOCOL://[USER:PASS@]HOST:PORT or PROXY_UUID');
  }
  const protocol = parsed.protocol.replace(/:$/, '').toLowerCase();
  if (!['http', 'https', 'socks4', 'socks4a', 'socks5', 'socks5h', 'ssh'].includes(protocol)) {
    throw new Error('Unsupported proxy protocol: ' + protocol);
  }
  const port = Number(parsed.port);
  if (!parsed.hostname || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Proxy URL requires a valid host and port.');
  }
  const proxy = {
    mode: 'inline',
    protocol,
    host: parsed.hostname.replace(/^\[|\]$/g, ''),
    port,
  };
  if (parsed.username) proxy.username = decodeURIComponent(parsed.username);
  if (parsed.password) proxy.password = decodeURIComponent(parsed.password);
  return proxy;
}

function parseOnceArgs(options) {
  const body = {};
  const profile = {};
  const urls = [];
  for (let i = 0; i < options.length; i++) {
    const arg = options[i];
    if (arg === '--headless') body.headless = true;
    else if (arg === '--no-auto-close') body.auto_close = false;
    else if (arg === '--skip-proxy-check') body.skip_proxy_check = true;
    else if (arg === '--stop-on-disconnect') body.stop_on_disconnect = true;
    else if (arg === '--duration') {
      const next = options[++i];
      if (!next || !/^\d+$/.test(next)) throw new Error('Usage: --duration SECONDS');
      body.duration_seconds = Number(next);
    } else if (arg === '--engine') {
      const next = options[++i];
      if (!['chromium', 'firefox'].includes(next)) throw new Error('Usage: --engine chromium|firefox');
      profile.engine = next;
    } else if (arg === '--os') {
      const next = options[++i];
      if (!['windows', 'macos', 'linux', 'android', 'ios'].includes(next))
        throw new Error('Usage: --os windows|macos|linux|android|ios');
      profile.os = next;
    } else if (arg === '--url') {
      const next = options[++i];
      if (!next || next.startsWith('--')) throw new Error('Usage: --url URL');
      urls.push(next);
    } else if (arg === '--proxy') {
      const next = options[++i];
      if (!next || next.startsWith('--')) throw new Error('Usage: --proxy PROXY_URL');
      profile.proxy = parseProxyOption(next);
    } else {
      throw new Error(
        'Usage: once [--headless] [--engine chromium|firefox] [--os OS] [--duration SEC] [--no-auto-close] [--url URL]... [--proxy URL] [--skip-proxy-check] [--stop-on-disconnect]',
      );
    }
  }
  if (Object.keys(profile).length > 0) body.profile = profile;
  if (urls.length > 0) body.urls = urls;
  return body;
}

function parseCookieRobotArgs(options) {
  const profileId = options[0];
  if (!profileId || profileId.startsWith('--'))
    throw new Error(
      'Usage: cookie-robot PROFILE_ID URL... [--headless] [--dwell-ms N] [--no-scroll] [--keep-open] [--shuffle] [--accept-consent]',
    );
  const body = { profile_id: profileId };
  const urls = [];
  for (let i = 1; i < options.length; i++) {
    const arg = options[i];
    if (arg === '--headless') body.headless = true;
    else if (arg === '--no-scroll') body.scroll = false;
    else if (arg === '--keep-open') body.close_after = false;
    else if (arg === '--shuffle') body.shuffle = true;
    else if (arg === '--accept-consent') body.accept_consent = true;
    else if (arg === '--dwell-ms') {
      const next = options[++i];
      if (!next || !/^\d+$/.test(next)) throw new Error('Usage: --dwell-ms MILLISECONDS');
      body.dwell_ms = Number(next);
    } else if (arg.startsWith('--')) {
      throw new Error(
        'Usage: cookie-robot PROFILE_ID URL... [--headless] [--dwell-ms N] [--no-scroll] [--keep-open] [--shuffle] [--accept-consent]',
      );
    } else {
      urls.push(arg);
    }
  }
  if (urls.length === 0) throw new Error('cookie-robot requires at least one URL.');
  body.urls = urls;
  return body;
}

const COOKIE_IMPORT_FORMATS = new Set(['auto', 'json', 'netscape', 'header', 'storage_state', 'base64']);

async function cookieImportBody(path) {
  let raw;
  try {
    raw = await readFile(path, 'utf8');
  } catch (error) {
    throw new Error('Cookies file could not be read.', { cause: error });
  }
  const text = raw.replace(/^\uFEFF/, '');
  const trimmed = text.trim();
  if (!trimmed) throw new Error('Cookies file is empty.');
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('Cookies JSON file is not valid UTF-8 JSON.');
    }
    if (Array.isArray(parsed)) return { cookies: parsed };
    if (isRecord(parsed)) {
      const keys = Object.keys(parsed);
      const isExportEnvelope =
        ('count' in parsed || 'content' in parsed) &&
        keys.every((key) => ['format', 'count', 'cookies', 'content'].includes(key));
      if (isExportEnvelope) {
        if (Array.isArray(parsed.cookies)) return { cookies: parsed.cookies };
        if (typeof parsed.content === 'string' && parsed.content.trim()) {
          return typeof parsed.format === 'string' && COOKIE_IMPORT_FORMATS.has(parsed.format)
            ? { cookies: parsed.content, format: parsed.format }
            : { cookies: parsed.content };
        }
      }
      if (
        Array.isArray(parsed.cookies) &&
        Array.isArray(parsed.origins) &&
        keys.every((key) => key === 'cookies' || key === 'origins')
      ) {
        return { cookies: text, format: 'storage_state' };
      }
      if ('cookies' in parsed) return parsed;
      if (typeof parsed.name === 'string' && ('domain' in parsed || 'host' in parsed || 'Domain' in parsed)) {
        return { cookies: [parsed] };
      }
    }
    return parsed;
  }
  return { cookies: text };
}

const MCP_CATEGORY_ALIASES = {
  profile: 'profiles',
  profiles: 'profiles',
  proxy: 'proxies',
  proxies: 'proxies',
  proxys: 'proxies',
  extension: 'extensions',
  extensions: 'extensions',
  runtime: 'runtime',
  group: 'groups',
  groups: 'groups',
  bookmark: 'bookmarks',
  bookmarks: 'bookmarks',
  trash: 'trash',
  kernel: 'kernels',
  kernels: 'kernels',
  backup: 'backups',
  backups: 'backups',
  audit: 'audit',
  automation: 'automation',
  rpa: 'automation',
  workflow: 'automation',
  workflows: 'automation',
  cookie: 'cookies',
  cookies: 'cookies',
  page: 'page',
  tabs: 'page',
  devtools: 'devtools',
  discovery: 'discovery',
  team: 'team',
  tag: 'tags',
  tags: 'tags',
  snapshot: 'snapshots',
  snapshots: 'snapshots',
  system: 'system',
  account: 'account',
  webhook: 'webhooks',
  webhooks: 'webhooks',
  task: 'tasks',
  tasks: 'tasks',
  storage: 'storage',
};

function normalizeMcpCategory(value) {
  if (typeof value !== 'string') return '';
  const cleaned = value.trim().toLowerCase();
  return Object.hasOwn(MCP_CATEGORY_ALIASES, cleaned) ? MCP_CATEGORY_ALIASES[cleaned] : cleaned;
}

function catalogCategory(tool) {
  const category =
    normalizeMcpCategory(tool._meta?.['io.tabgecko/category']) || normalizeMcpCategory(tool.category);
  if (category) return category;
  const { name } = tool;
  if (name === 'get_search') return 'system';
  if (name.includes('_profiles_id_snapshots')) return 'snapshots';
  if (['list_mcp_tools', 'describe_mcp_tool', 'get_mcp_guide', 'call_mcp_tool'].includes(name))
    return 'discovery';
  if (name.startsWith('page_')) return 'page';
  if (name.startsWith('devtools_')) return 'devtools';
  const [method, resource] = name.split('_', 2);
  return ['get', 'post', 'put', 'patch', 'delete'].includes(method) && resource ? resource : 'api';
}

function validateToolset(value) {
  if (!['core', 'compact', 'browser', 'full'].includes(value))
    throw new Error('Invalid --toolset value. Expected core, compact, browser, or full.');
  return value;
}

function validateCaps(value) {
  if (typeof value !== 'string' || !VALID_CAPS_RE.test(value))
    throw new Error('Invalid --caps value. Expected comma-separated capability names.');
  return value;
}

function splitOptionToken(raw) {
  if (!raw.startsWith('--')) return { flag: raw, inline: undefined };
  const eq = raw.indexOf('=');
  if (eq < 0) return { flag: raw, inline: undefined };
  return { flag: raw.slice(0, eq), inline: raw.slice(eq + 1) };
}

function readOptionValue(list, index, inline, usage) {
  if (inline !== undefined) {
    if (!inline) throw new Error(usage);
    return { value: inline, nextIndex: index };
  }
  const next = list[index + 1];
  if (next === undefined || next.startsWith('--')) throw new Error(usage);
  return { value: next, nextIndex: index + 1 };
}

async function parseJsonOrFile(raw, label, kind) {
  let text;
  if (raw.startsWith('@')) {
    const filePath = raw.slice(1);
    if (!filePath) throw new Error(label + ' file path is missing.');
    try {
      text = (await readFile(filePath, 'utf8')).replace(/^\uFEFF/, '');
    } catch (error) {
      throw new Error(label + ' file could not be read.', { cause: error });
    }
  } else {
    text = raw;
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(label + ' must be valid JSON.');
  }
  if (kind === 'object' && !isRecord(parsed)) throw new Error(label + ' must be a JSON object.');
  if (kind === 'array' && !Array.isArray(parsed)) throw new Error(label + ' must be a JSON array.');
  return parsed;
}

function extractTextContent(result) {
  if (!isRecord(result) || !Array.isArray(result.content)) return '';
  return result.content
    .filter((entry) => isRecord(entry) && entry.type === 'text' && typeof entry.text === 'string')
    .map((entry) => entry.text)
    .join('\n');
}

function extractImageContent(result) {
  if (isRecord(result) && Array.isArray(result.content)) {
    const image = result.content.find(
      (entry) => isRecord(entry) && entry.type === 'image' && typeof entry.data === 'string',
    );
    if (image) return { data: image.data, mimeType: typeof image.mimeType === 'string' ? image.mimeType : 'image/png' };
  }
  if (isRecord(result?.structuredContent)) {
    const sc = result.structuredContent;
    if (typeof sc.data === 'string')
      return { data: sc.data, mimeType: typeof sc.mime_type === 'string' ? sc.mime_type : 'image/png' };
    if (typeof sc.base64 === 'string')
      return { data: sc.base64, mimeType: typeof sc.mime_type === 'string' ? sc.mime_type : 'image/png' };
  }
  return null;
}

async function writeTextOutput(outPath, content, meta) {
  const absolute = resolve(outPath);
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, content, 'utf8');
  return {
    ok: true,
    ...meta,
    out: absolute,
    bytes: Buffer.byteLength(content, 'utf8'),
    lines: content.length === 0 ? 0 : content.split(/\r?\n/).length,
    preview: content.slice(0, 400),
  };
}

async function writeBinaryOutput(outPath, buffer, meta) {
  const absolute = resolve(outPath);
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, buffer);
  return {
    ok: true,
    ...meta,
    out: absolute,
    bytes: buffer.length,
  };
}

async function mcpRpc(method, params = {}, options = {}) {
  const url = resolveMcpUrl(process.env, {
    ...(options.toolset !== undefined ? { toolset: options.toolset } : {}),
    ...(options.caps !== undefined ? { caps: options.caps } : {}),
  });
  if (!url) throw new Error('No valid local or Remote MCP URL available. Start TabGecko or set TABGECKO_MCP_URL.');
  if (!token.trim()) throw new Error('TABGECKO_API_TOKEN (or ADBR_API_TOKEN) is required.');
  if (hasControlCharacters(token))
    throw new Error('TABGECKO_API_TOKEN / ADBR_API_TOKEN contains invalid characters.');
  const timeout = mcpRequestTimeout(process.env);
  const id = 1;
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        authorization: 'Bearer ' + token,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      signal: AbortSignal.timeout(timeout),
    });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw new Error('HTTP ' + response.status + ': Redirects are not allowed.');
    }
  } catch (error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError')
      throw new Error('MCP request timed out.', { cause: error });
    if (response?.status >= 300 && response.status < 400) throw error;
    throw new Error('MCP connection failed. Check the application and MCP URL.', { cause: error });
  }
  let reply;
  const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
  if (!response.ok && !contentType.includes('application/json') && !contentType.includes('text/event-stream')) {
    await response.body?.cancel();
    throw new Error('HTTP ' + response.status + ': MCP request failed.');
  }
  await responseMessages(
    response,
    async (message) => {
      if (!validRpcMessage(message)) {
        if (!response.ok) {
          const error = message?.error;
          const code = typeof error?.code === 'string' ? error.code + ': ' : '';
          const text = typeof error?.message === 'string' ? error.message : 'MCP request failed.';
          throw new Error('HTTP ' + response.status + ': ' + code + text);
        }
        throw new Error('Invalid JSON-RPC response.');
      }
      if ('method' in message) {
        if ('id' in message) throw new Error('Invalid JSON-RPC response: unexpected server request.');
        return;
      }
      if (message.id !== id) throw new Error('Invalid JSON-RPC response ID.');
      reply = message;
    },
    { requireResult: true },
  );
  if (!isRecord(reply)) throw new Error('MCP response is missing a result.');
  if ('error' in reply) {
    const { code, message } = reply.error;
    const prefix = response.ok ? '' : 'HTTP ' + response.status + ': ';
    const err = new Error(prefix + 'MCP error (' + code + '): ' + message);
    if (response.ok) err.mcpCode = code;
    throw err;
  }
  if (!response.ok) throw new Error('HTTP ' + response.status + ': MCP request failed.');
  if (!isRecord(reply.result)) throw new Error('Invalid ' + method + ' result.');
  return reply.result;
}

async function mcpCallTool(name, toolArgs = {}, options = {}) {
  const result = await mcpRpc('tools/call', { name, arguments: toolArgs }, options);
  if (!Array.isArray(result.content)) throw new Error('Invalid tools/call result: expected a content array.');
  if (result.isError === true) {
    const scErr = isRecord(result.structuredContent?.error) ? result.structuredContent.error : null;
    const code = typeof scErr?.code === 'string' ? scErr.code : '';
    const message =
      (typeof scErr?.message === 'string' && scErr.message) || extractTextContent(result) || 'MCP tool call failed.';
    throw new Error(code ? code + ': ' + message : message);
  }
  return result;
}

async function mcpListAllTools(options = {}) {
  const all = [];
  const seen = new Set();
  let cursor;
  for (let page = 0; page < 1_000; page++) {
    const params = cursor ? { cursor } : {};
    const result = await mcpRpc('tools/list', params, options);
    if (!Array.isArray(result?.tools)) throw new Error('Invalid tools/list response: expected a tools array.');
    for (const tool of result.tools) {
      if (!isRecord(tool) || typeof tool.name !== 'string' || !tool.name.trim())
        throw new Error('Invalid tools/list entry: expected a non-empty tool name.');
      all.push(tool);
    }
    cursor = result.nextCursor;
    if (cursor == null || cursor === '') return all;
    if (typeof cursor !== 'string') throw new Error('Invalid tools/list cursor.');
    if (seen.has(cursor)) throw new Error('MCP tools/list returned a repeated cursor.');
    seen.add(cursor);
  }
  throw new Error('MCP tools/list exceeded the pagination limit.');
}

async function handleMcpCommand(subArgs) {
  if (subArgs.length === 0) {
    await runStdioBridge(process.stdin, process.stdout, process.env);
    return undefined;
  }
  const first = subArgs[0];
  if (first.startsWith('--')) {
    const usage = 'Usage: mcp [--toolset core|compact|browser|full] [--caps LIST]';
    let toolset;
    let caps;
    for (let i = 0; i < subArgs.length; i++) {
      const { flag, inline } = splitOptionToken(subArgs[i]);
      if (flag === '--toolset') {
        const read = readOptionValue(subArgs, i, inline, usage);
        toolset = validateToolset(read.value);
        i = read.nextIndex;
      } else if (flag === '--caps') {
        const read = readOptionValue(subArgs, i, inline, usage);
        caps = validateCaps(read.value);
        i = read.nextIndex;
      } else {
        throw new Error(usage);
      }
    }
    await runStdioBridge(process.stdin, process.stdout, process.env, { toolset, caps });
    return undefined;
  }
  if (first === 'list') {
    const usage =
      'Usage: mcp list [--toolset core|compact|browser|full] [--caps LIST] [--category CAT] [--search QUERY]';
    let toolset;
    let caps;
    let category;
    let search;
    for (let i = 1; i < subArgs.length; i++) {
      const { flag, inline } = splitOptionToken(subArgs[i]);
      if (flag === '--toolset') {
        const read = readOptionValue(subArgs, i, inline, usage);
        toolset = validateToolset(read.value);
        i = read.nextIndex;
      } else if (flag === '--caps') {
        const read = readOptionValue(subArgs, i, inline, usage);
        caps = validateCaps(read.value);
        i = read.nextIndex;
      } else if (flag === '--category') {
        const read = readOptionValue(subArgs, i, inline, usage);
        category = normalizeMcpCategory(read.value);
        i = read.nextIndex;
      } else if (flag === '--search') {
        const read = readOptionValue(subArgs, i, inline, usage);
        search = read.value.trim().toLowerCase();
        i = read.nextIndex;
      } else {
        throw new Error(usage);
      }
    }
    const tools = await mcpListAllTools({ toolset, caps });
    const searchTokens = search ? search.split(/\s+/).filter(Boolean) : [];
    const items = tools
      .map((tool) => {
        return {
          name: tool.name,
          category: catalogCategory(tool),
          description: typeof tool.description === 'string' ? tool.description : '',
          read_only: Boolean(tool.annotations?.readOnlyHint),
        };
      })
      .filter((item) => {
        if (category && item.category !== category) return false;
        if (searchTokens.length > 0) {
          const haystack = (item.name + ' ' + item.description + ' ' + item.category).toLowerCase();
          if (!searchTokens.every((t) => haystack.includes(t))) return false;
        }
        return true;
      });
    return {
      ...(toolset ? { toolset } : {}),
      ...(caps ? { caps } : {}),
      ...(category ? { category } : {}),
      ...(search ? { search } : {}),
      total: items.length,
      items,
    };
  }
  if (first === 'describe') {
    const usage = 'Usage: mcp describe TOOL_NAME [--toolset core|compact|browser|full] [--caps LIST]';
    const toolName = subArgs[1];
    if (!toolName || toolName.startsWith('--')) throw new Error(usage);
    let toolset;
    let caps;
    for (let i = 2; i < subArgs.length; i++) {
      const { flag, inline } = splitOptionToken(subArgs[i]);
      if (flag === '--toolset') {
        const read = readOptionValue(subArgs, i, inline, usage);
        toolset = validateToolset(read.value);
        i = read.nextIndex;
      } else if (flag === '--caps') {
        const read = readOptionValue(subArgs, i, inline, usage);
        caps = validateCaps(read.value);
        i = read.nextIndex;
      } else {
        throw new Error(usage);
      }
    }
    try {
      const described = await mcpCallTool('describe_mcp_tool', { name: toolName }, { toolset, caps });
      if (isRecord(described?.structuredContent)) return described.structuredContent;
      const text = extractTextContent(described);
      if (text) {
        try {
          return JSON.parse(text);
        } catch {
          return { name: toolName, text };
        }
      }
      throw new Error('Invalid describe_mcp_tool response: missing description.');
    } catch (error) {
      if (error?.mcpCode !== -32601) throw error;
    }
    const tools = await mcpListAllTools({ toolset, caps });
    const found = tools.find((item) => item?.name === toolName);
    if (!found) throw new Error('MCP tool not found: ' + toolName);
    return {
      name: found.name,
      category: catalogCategory(found),
      source: 'tools/list',
      reduced: true,
      description: found.description ?? '',
      inputSchema: found.inputSchema ?? null,
      ...(found.outputSchema ? { outputSchema: found.outputSchema } : {}),
      ...(found.annotations ? { annotations: found.annotations } : {}),
    };
  }
  if (first === 'call') {
    const usage =
      'Usage: mcp call TOOL_NAME [--args JSON|@FILE] [--toolset core|compact|browser|full] [--caps LIST] [--out FILE]';
    const toolName = subArgs[1];
    if (!toolName || toolName.startsWith('--')) throw new Error(usage);
    let rawArgs;
    let toolset;
    let caps;
    let outPath;
    for (let i = 2; i < subArgs.length; i++) {
      const { flag, inline } = splitOptionToken(subArgs[i]);
      if (flag === '--args') {
        const read = readOptionValue(subArgs, i, inline, usage);
        rawArgs = read.value;
        i = read.nextIndex;
      } else if (flag === '--toolset') {
        const read = readOptionValue(subArgs, i, inline, usage);
        toolset = validateToolset(read.value);
        i = read.nextIndex;
      } else if (flag === '--caps') {
        const read = readOptionValue(subArgs, i, inline, usage);
        caps = validateCaps(read.value);
        i = read.nextIndex;
      } else if (flag === '--out') {
        const read = readOptionValue(subArgs, i, inline, usage);
        outPath = read.value;
        i = read.nextIndex;
      } else {
        throw new Error(usage);
      }
    }
    const toolArgs = rawArgs !== undefined ? await parseJsonOrFile(rawArgs, '--args', 'object') : {};
    const result = await mcpCallTool(toolName, toolArgs, { toolset, caps });
    if (outPath) {
      const image = extractImageContent(result);
      if (image) {
        return writeBinaryOutput(outPath, Buffer.from(image.data, 'base64'), {
          tool: toolName,
          mime_type: image.mimeType,
        });
      }
      const payload = isRecord(result?.structuredContent) ? result.structuredContent : result;
      return writeTextOutput(outPath, JSON.stringify(payload, null, 2) + '\n', { tool: toolName });
    }
    return isRecord(result?.structuredContent) ? result.structuredContent : result;
  }
  throw new Error(
    'Usage: mcp [--toolset NAME] [--caps LIST] | mcp list [...] | mcp describe TOOL | mcp call TOOL [--args JSON|@FILE]',
  );
}

function selectorOrRefArgs(target) {
  return target.startsWith('@') ? { ref: target } : { selector: target };
}

async function handlePageCommand(subArgs) {
  const action = subArgs[0];
  const profileId = subArgs[1];
  if (!action || !profileId || profileId.startsWith('--')) {
    throw new Error(
      'Usage: page snapshot|markdown|text|navigate|click|click-at|type|batch|screenshot PROFILE_ID ...',
    );
  }
  if (action === 'snapshot') {
    const usage = 'Usage: page snapshot PROFILE_ID [--out FILE] [--target TAB_ID] [--wrap-untrusted]';
    let outPath;
    let targetId;
    let wrapUntrusted;
    for (let i = 2; i < subArgs.length; i++) {
      const { flag, inline } = splitOptionToken(subArgs[i]);
      if (flag === '--out') {
        const read = readOptionValue(subArgs, i, inline, usage);
        outPath = read.value;
        i = read.nextIndex;
      } else if (flag === '--target') {
        const read = readOptionValue(subArgs, i, inline, usage);
        targetId = read.value;
        i = read.nextIndex;
      } else if (flag === '--wrap-untrusted') {
        wrapUntrusted = true;
      } else {
        throw new Error(usage);
      }
    }
    const toolArgs = {
      profile_id: profileId,
      ...(targetId ? { target_id: targetId } : {}),
      ...(wrapUntrusted ? { wrap_untrusted: true } : {}),
    };
    const result = await mcpCallTool('page_snapshot', toolArgs);
    const sc = isRecord(result?.structuredContent) ? result.structuredContent : null;
    if (outPath) {
      const content =
        typeof sc?.snapshot === 'string'
          ? sc.snapshot
          : extractTextContent(result) || JSON.stringify(sc ?? result, null, 2);
      return writeTextOutput(outPath, content, {
        tool: 'page_snapshot',
        profile_id: profileId,
        ...(typeof sc?.target_id === 'string' ? { target_id: sc.target_id } : {}),
        ...(typeof sc?.url === 'string' ? { url: sc.url } : {}),
        ...(typeof sc?.title === 'string' ? { title: sc.title } : {}),
        ...(typeof sc?.refs_count === 'number' ? { refs_count: sc.refs_count } : {}),
      });
    }
    return sc ?? result;
  }
  if (action === 'markdown') {
    const usage =
      'Usage: page markdown PROFILE_ID [--main-only|--no-main-only] [--selector CSS] [--max-chars N] [--target TAB_ID] [--wrap-untrusted] [--out FILE]';
    let mainOnly;
    let selector;
    let maxChars;
    let targetId;
    let wrapUntrusted;
    let outPath;
    for (let i = 2; i < subArgs.length; i++) {
      const { flag, inline } = splitOptionToken(subArgs[i]);
      if (flag === '--main-only') {
        mainOnly = true;
      } else if (flag === '--no-main-only') {
        mainOnly = false;
      } else if (flag === '--selector') {
        const read = readOptionValue(subArgs, i, inline, usage);
        selector = read.value;
        i = read.nextIndex;
      } else if (flag === '--max-chars') {
        const read = readOptionValue(subArgs, i, inline, usage);
        if (!/^\d+$/.test(read.value) || Number(read.value) < 1) throw new Error(usage);
        maxChars = Number(read.value);
        i = read.nextIndex;
      } else if (flag === '--target') {
        const read = readOptionValue(subArgs, i, inline, usage);
        targetId = read.value;
        i = read.nextIndex;
      } else if (flag === '--wrap-untrusted') {
        wrapUntrusted = true;
      } else if (flag === '--out') {
        const read = readOptionValue(subArgs, i, inline, usage);
        outPath = read.value;
        i = read.nextIndex;
      } else {
        throw new Error(usage);
      }
    }
    const toolArgs = {
      profile_id: profileId,
      ...(mainOnly !== undefined ? { main_only: mainOnly } : {}),
      ...(selector ? { selector } : {}),
      ...(maxChars !== undefined ? { max_chars: maxChars } : {}),
      ...(targetId ? { target_id: targetId } : {}),
      ...(wrapUntrusted ? { wrap_untrusted: true } : {}),
    };
    const result = await mcpCallTool('page_markdown', toolArgs);
    const sc = isRecord(result?.structuredContent) ? result.structuredContent : null;
    if (outPath) {
      const content =
        typeof sc?.markdown === 'string'
          ? sc.markdown
          : extractTextContent(result) || JSON.stringify(sc ?? result, null, 2);
      return writeTextOutput(outPath, content, {
        tool: 'page_markdown',
        profile_id: profileId,
        ...(typeof sc?.target_id === 'string' ? { target_id: sc.target_id } : {}),
        ...(typeof sc?.url === 'string' ? { url: sc.url } : {}),
        ...(typeof sc?.title === 'string' ? { title: sc.title } : {}),
      });
    }
    return sc ?? result;
  }
  if (action === 'text') {
    const usage =
      'Usage: page text PROFILE_ID [--format text|markdown] [--selector CSS] [--max-chars N] [--target TAB_ID] [--wrap-untrusted] [--out FILE]';
    let format;
    let selector;
    let maxChars;
    let targetId;
    let wrapUntrusted;
    let outPath;
    for (let i = 2; i < subArgs.length; i++) {
      const { flag, inline } = splitOptionToken(subArgs[i]);
      if (flag === '--format') {
        const read = readOptionValue(subArgs, i, inline, usage);
        if (!['text', 'markdown'].includes(read.value)) throw new Error(usage);
        format = read.value;
        i = read.nextIndex;
      } else if (flag === '--selector') {
        const read = readOptionValue(subArgs, i, inline, usage);
        selector = read.value;
        i = read.nextIndex;
      } else if (flag === '--max-chars') {
        const read = readOptionValue(subArgs, i, inline, usage);
        if (!/^\d+$/.test(read.value) || Number(read.value) < 1) throw new Error(usage);
        maxChars = Number(read.value);
        i = read.nextIndex;
      } else if (flag === '--target') {
        const read = readOptionValue(subArgs, i, inline, usage);
        targetId = read.value;
        i = read.nextIndex;
      } else if (flag === '--wrap-untrusted') {
        wrapUntrusted = true;
      } else if (flag === '--out') {
        const read = readOptionValue(subArgs, i, inline, usage);
        outPath = read.value;
        i = read.nextIndex;
      } else {
        throw new Error(usage);
      }
    }
    const toolArgs = {
      profile_id: profileId,
      ...(format ? { format } : {}),
      ...(selector ? { selector } : {}),
      ...(maxChars !== undefined ? { max_chars: maxChars } : {}),
      ...(targetId ? { target_id: targetId } : {}),
      ...(wrapUntrusted ? { wrap_untrusted: true } : {}),
    };
    const result = await mcpCallTool('page_text', toolArgs);
    const sc = isRecord(result?.structuredContent) ? result.structuredContent : null;
    if (outPath) {
      const content =
        typeof sc?.text === 'string'
          ? sc.text
          : typeof sc?.markdown === 'string'
            ? sc.markdown
            : extractTextContent(result);
      return writeTextOutput(outPath, content, {
        tool: 'page_text',
        profile_id: profileId,
        ...(typeof sc?.target_id === 'string' ? { target_id: sc.target_id } : {}),
        ...(typeof sc?.format === 'string' ? { format: sc.format } : format ? { format } : {}),
      });
    }
    return sc ?? result;
  }
  if (action === 'navigate') {
    const usage = 'Usage: page navigate PROFILE_ID URL [--target TAB_ID] [--timeout-ms N]';
    const url = subArgs[2];
    if (!url || url.startsWith('--')) throw new Error(usage);
    let targetId;
    let timeoutMs;
    for (let i = 3; i < subArgs.length; i++) {
      const { flag, inline } = splitOptionToken(subArgs[i]);
      if (flag === '--target') {
        const read = readOptionValue(subArgs, i, inline, usage);
        targetId = read.value;
        i = read.nextIndex;
      } else if (flag === '--timeout-ms') {
        const read = readOptionValue(subArgs, i, inline, usage);
        if (!/^\d+$/.test(read.value)) throw new Error(usage);
        timeoutMs = Number(read.value);
        i = read.nextIndex;
      } else {
        throw new Error(usage);
      }
    }
    const result = await mcpCallTool('page_navigate', {
      profile_id: profileId,
      url,
      ...(targetId ? { target_id: targetId } : {}),
      ...(timeoutMs !== undefined ? { timeout_ms: timeoutMs } : {}),
    });
    return isRecord(result?.structuredContent) ? result.structuredContent : result;
  }
  if (action === 'click') {
    const usage = 'Usage: page click PROFILE_ID REF_OR_SELECTOR [--humanized] [--target TAB_ID]';
    const target = subArgs[2];
    if (!target || target.startsWith('--')) throw new Error(usage);
    let humanized;
    let targetId;
    for (let i = 3; i < subArgs.length; i++) {
      const { flag, inline } = splitOptionToken(subArgs[i]);
      if (flag === '--humanized') {
        humanized = true;
      } else if (flag === '--target') {
        const read = readOptionValue(subArgs, i, inline, usage);
        targetId = read.value;
        i = read.nextIndex;
      } else {
        throw new Error(usage);
      }
    }
    const result = await mcpCallTool('page_click', {
      profile_id: profileId,
      ...selectorOrRefArgs(target),
      ...(humanized ? { humanized: true } : {}),
      ...(targetId ? { target_id: targetId } : {}),
    });
    return isRecord(result?.structuredContent) ? result.structuredContent : result;
  }
  if (action === 'click-at') {
    const usage =
      'Usage: page click-at PROFILE_ID X Y [--button left|right|middle] [--click-count 1|2|3] [--humanized] [--target TAB_ID]';
    const rawX = subArgs[2];
    const rawY = subArgs[3];
    if (rawX === undefined || rawY === undefined) throw new Error(usage);
    const x = Number(rawX);
    const y = Number(rawY);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0) throw new Error(usage);
    let button;
    let clickCount;
    let humanized;
    let targetId;
    for (let i = 4; i < subArgs.length; i++) {
      const { flag, inline } = splitOptionToken(subArgs[i]);
      if (flag === '--button') {
        const read = readOptionValue(subArgs, i, inline, usage);
        if (!['left', 'right', 'middle'].includes(read.value)) throw new Error(usage);
        button = read.value;
        i = read.nextIndex;
      } else if (flag === '--click-count') {
        const read = readOptionValue(subArgs, i, inline, usage);
        if (!['1', '2', '3'].includes(read.value)) throw new Error(usage);
        clickCount = Number(read.value);
        i = read.nextIndex;
      } else if (flag === '--humanized') {
        humanized = true;
      } else if (flag === '--target') {
        const read = readOptionValue(subArgs, i, inline, usage);
        targetId = read.value;
        i = read.nextIndex;
      } else {
        throw new Error(usage);
      }
    }
    const result = await mcpCallTool('page_click_at', {
      profile_id: profileId,
      x,
      y,
      ...(button ? { button } : {}),
      ...(clickCount !== undefined ? { click_count: clickCount } : {}),
      ...(humanized ? { humanized: true } : {}),
      ...(targetId ? { target_id: targetId } : {}),
    });
    return isRecord(result?.structuredContent) ? result.structuredContent : result;
  }
  if (action === 'type') {
    const usage = 'Usage: page type PROFILE_ID REF_OR_SELECTOR TEXT [--humanized] [--clear] [--target TAB_ID]';
    const target = subArgs[2];
    const text = subArgs[3];
    if (!target || target.startsWith('--') || text === undefined) throw new Error(usage);
    let humanized;
    let clear;
    let targetId;
    for (let i = 4; i < subArgs.length; i++) {
      const { flag, inline } = splitOptionToken(subArgs[i]);
      if (flag === '--humanized') {
        humanized = true;
      } else if (flag === '--clear') {
        clear = true;
      } else if (flag === '--target') {
        const read = readOptionValue(subArgs, i, inline, usage);
        targetId = read.value;
        i = read.nextIndex;
      } else {
        throw new Error(usage);
      }
    }
    const result = await mcpCallTool('page_type', {
      profile_id: profileId,
      ...selectorOrRefArgs(target),
      text,
      ...(humanized ? { humanized: true } : {}),
      ...(clear ? { clear: true } : {}),
      ...(targetId ? { target_id: targetId } : {}),
    });
    return isRecord(result?.structuredContent) ? result.structuredContent : result;
  }
  if (action === 'batch') {
    const usage =
      'Usage: page batch PROFILE_ID --actions JSON|@FILE [--stop-on-error|--no-stop-on-error] [--humanized] [--timeout-ms N] [--target TAB_ID] [--out FILE]';
    let rawActions;
    let stopOnError;
    let humanized;
    let timeoutMs;
    let targetId;
    let outPath;
    for (let i = 2; i < subArgs.length; i++) {
      const { flag, inline } = splitOptionToken(subArgs[i]);
      if (flag === '--actions') {
        const read = readOptionValue(subArgs, i, inline, usage);
        rawActions = read.value;
        i = read.nextIndex;
      } else if (flag === '--stop-on-error') {
        stopOnError = true;
      } else if (flag === '--no-stop-on-error' || flag === '--continue-on-error') {
        stopOnError = false;
      } else if (flag === '--humanized') {
        humanized = true;
      } else if (flag === '--timeout-ms') {
        const read = readOptionValue(subArgs, i, inline, usage);
        if (!/^\d+$/.test(read.value)) throw new Error(usage);
        timeoutMs = Number(read.value);
        i = read.nextIndex;
      } else if (flag === '--target') {
        const read = readOptionValue(subArgs, i, inline, usage);
        targetId = read.value;
        i = read.nextIndex;
      } else if (flag === '--out') {
        const read = readOptionValue(subArgs, i, inline, usage);
        outPath = read.value;
        i = read.nextIndex;
      } else {
        throw new Error(usage);
      }
    }
    if (rawActions === undefined) throw new Error(usage);
    const actions = await parseJsonOrFile(rawActions, '--actions', 'array');
    const result = await mcpCallTool('page_batch', {
      profile_id: profileId,
      actions,
      ...(stopOnError !== undefined ? { stop_on_error: stopOnError } : {}),
      ...(humanized ? { humanized: true } : {}),
      ...(timeoutMs !== undefined ? { timeout_ms: timeoutMs } : {}),
      ...(targetId ? { target_id: targetId } : {}),
    });
    const payload = isRecord(result?.structuredContent) ? result.structuredContent : result;
    if (outPath) {
      return writeTextOutput(outPath, JSON.stringify(payload, null, 2) + '\n', {
        tool: 'page_batch',
        profile_id: profileId,
      });
    }
    return payload;
  }
  if (action === 'screenshot') {
    const usage =
      'Usage: page screenshot PROFILE_ID [--full-page] [--selector CSS] [--format png|jpeg] [--quality 0..100] [--target TAB_ID] [--out FILE]';
    let fullPage;
    let selector;
    let format;
    let quality;
    let targetId;
    let outPath;
    for (let i = 2; i < subArgs.length; i++) {
      const { flag, inline } = splitOptionToken(subArgs[i]);
      if (flag === '--full-page') {
        fullPage = true;
      } else if (flag === '--selector') {
        const read = readOptionValue(subArgs, i, inline, usage);
        selector = read.value;
        i = read.nextIndex;
      } else if (flag === '--format') {
        const read = readOptionValue(subArgs, i, inline, usage);
        if (!['png', 'jpeg'].includes(read.value)) throw new Error(usage);
        format = read.value;
        i = read.nextIndex;
      } else if (flag === '--quality') {
        const read = readOptionValue(subArgs, i, inline, usage);
        if (!/^\d+$/.test(read.value) || Number(read.value) > 100) throw new Error(usage);
        quality = Number(read.value);
        i = read.nextIndex;
      } else if (flag === '--target') {
        const read = readOptionValue(subArgs, i, inline, usage);
        targetId = read.value;
        i = read.nextIndex;
      } else if (flag === '--out') {
        const read = readOptionValue(subArgs, i, inline, usage);
        outPath = read.value;
        i = read.nextIndex;
      } else {
        throw new Error(usage);
      }
    }
    const result = await mcpCallTool('page_screenshot', {
      profile_id: profileId,
      ...(fullPage ? { full_page: true } : {}),
      ...(selector ? { selector } : {}),
      ...(format ? { format } : {}),
      ...(quality !== undefined ? { quality } : {}),
      ...(targetId ? { target_id: targetId } : {}),
    });
    if (outPath) {
      const image = extractImageContent(result);
      if (!image) throw new Error('page_screenshot did not return image data.');
      return writeBinaryOutput(outPath, Buffer.from(image.data, 'base64'), {
        tool: 'page_screenshot',
        profile_id: profileId,
        mime_type: image.mimeType,
      });
    }
    return isRecord(result?.structuredContent) ? result.structuredContent : result;
  }
  throw new Error(
    'Usage: page snapshot|markdown|text|navigate|click|click-at|type|batch|screenshot PROFILE_ID ...',
  );
}

async function main() {
  const [command, value, payload] = args;
  if (!command || ['help', '--help', '-h'].includes(command)) {
    console.log(
      [
        'TabGecko Local API & MCP CLI - Node.js 22+',
        'Set TABGECKO_API_TOKEN (or legacy ADBR_API_TOKEN) and optionally TABGECKO_API_URL, TABGECKO_MCP_URL, TABGECKO_MCP_TOOLSET (e.g. core), or TABGECKO_MCP_CAPS. Start the desktop app first for local access.',
        '',
        'status',
        'profiles [--limit 1..100] [--cursor CURSOR]',
        'start PROFILE_ID [--headless]',
        'stop PROFILE_ID [--force]',
        'restart PROFILE_ID [--headless] [--force]',
        'stop-all [--force]',
        'once [--headless] [--engine chromium|firefox] [--os OS] [--duration SEC] [--no-auto-close] [--url URL]... [--proxy URL] [--skip-proxy-check] [--stop-on-disconnect]',
        'cdp PROFILE_ID',
        'pages PROFILE_ID',
        'page snapshot PROFILE_ID [--out FILE] [--target TAB_ID]',
        'page markdown PROFILE_ID [--main-only|--no-main-only] [--selector CSS] [--max-chars N] [--out FILE]',
        'page text PROFILE_ID [--format text|markdown] [--selector CSS] [--max-chars N] [--out FILE]',
        'page navigate PROFILE_ID URL [--target TAB_ID] [--timeout-ms N]',
        'page click PROFILE_ID REF_OR_SELECTOR [--humanized] [--target TAB_ID]',
        'page click-at PROFILE_ID X Y [--button left|right|middle] [--click-count 1|2|3] [--humanized]',
        'page type PROFILE_ID REF_OR_SELECTOR TEXT [--humanized] [--clear] [--target TAB_ID]',
        'page batch PROFILE_ID --actions JSON|@FILE [--stop-on-error|--no-stop-on-error] [--humanized] [--out FILE]',
        'page screenshot PROFILE_ID [--full-page] [--selector CSS] [--format png|jpeg] [--out FILE]',
        'cookies export|import|clear PROFILE_ID [FILE]',
        'proxies [list | check PROXY_ID]',
        'windows arrange [--mode layout|grid|cascade] [--layout-id ID] [--display-id N] [--area X,Y,W,H] [--columns N] [--gap N] [--ids ID1,ID2]',
        'windows show|hide|focus|normal [PROFILE_ID]',
        'disk',
        'account',
        'cookie-robot PROFILE_ID URL... [--headless] [--dwell-ms N] [--no-scroll] [--keep-open] [--shuffle] [--accept-consent]',
        'request METHOD /api/v1/PATH [JSON_FILE]',
        'mcp [--toolset core|compact|browser|full] [--caps LIST]',
        'mcp list [--toolset core|compact|browser|full] [--caps LIST] [--category CAT] [--search QUERY]',
        'mcp describe TOOL_NAME [--toolset NAME] [--caps LIST]',
        'mcp call TOOL_NAME [--args JSON|@FILE] [--toolset NAME] [--caps LIST] [--out FILE]',
        '',
        'The bare mcp command runs a stdio bridge (honors --toolset, --caps, TABGECKO_MCP_TOOLSET, TABGECKO_MCP_CAPS). It does not launch the desktop app.',
      ].join('\n'),
    );
    return;
  }
  if (command === 'mcp') {
    const mcpResult = await handleMcpCommand(args.slice(1));
    if (mcpResult !== undefined) console.log(JSON.stringify(mcpResult, null, 2));
    return;
  }
  let result;
  if (command === 'page') {
    result = await handlePageCommand(args.slice(1));
  } else if (command === 'status') {
    if (args.length !== 1) throw new Error('Usage: status');
    result = await restRequest('GET', '/status');
  } else if (command === 'profiles') {
    result = await restRequest('GET', profilesPath(args.slice(1)));
  } else if (command === 'start') {
    if (!value || value.startsWith('--') || args.length > 3)
      throw new Error('Usage: start PROFILE_ID [--headless]');
    const body = {};
    if (args.length === 3) {
      if (args[2] !== '--headless') throw new Error('Usage: start PROFILE_ID [--headless]');
      body.headless = true;
    }
    result = await restRequest('POST', '/api/v1/profiles/' + encodeURIComponent(value) + '/start', body);
  } else if (command === 'stop') {
    if (!value || value.startsWith('--') || args.length > 3)
      throw new Error('Usage: stop PROFILE_ID [--force]');
    let force = false;
    if (args.length === 3) {
      if (args[2] !== '--force') throw new Error('Usage: stop PROFILE_ID [--force]');
      force = true;
    }
    const route = '/api/v1/profiles/' + encodeURIComponent(value) + (force ? '/kill' : '/stop');
    result = await restRequest('POST', route, {});
  } else if (command === 'restart') {
    if (!value || value.startsWith('--')) throw new Error('Usage: restart PROFILE_ID [--headless] [--force]');
    const body = {};
    for (const flag of args.slice(2)) {
      if (flag === '--headless') body.headless = true;
      else if (flag === '--force') body.force = true;
      else throw new Error('Usage: restart PROFILE_ID [--headless] [--force]');
    }
    result = await restRequest('POST', '/api/v1/profiles/' + encodeURIComponent(value) + '/restart', body);
  } else if (command === 'stop-all') {
    const body = {};
    for (const flag of args.slice(1)) {
      if (flag === '--force') body.force = true;
      else throw new Error('Usage: stop-all [--force]');
    }
    result = await restRequest('POST', '/api/v1/runtime/stop-all', body);
  } else if (command === 'once') {
    result = await restRequest('POST', '/api/v1/runtime/once', parseOnceArgs(args.slice(1)));
  } else if (command === 'cdp') {
    if (!value || value.startsWith('--') || args.length !== 2) throw new Error('Usage: cdp PROFILE_ID');
    const info = await restRequest('GET', '/api/v1/profiles/' + encodeURIComponent(value) + '/runtime');
    result = {
      profile_id: value,
      running: Boolean(info?.running),
      ws_endpoint: info?.session?.ws_endpoint ?? info?.ws_endpoint ?? null,
      debug_port: info?.session?.debug_port ?? info?.debug_port ?? null,
      http: info?.session?.http ?? info?.http ?? null,
      webdriver: info?.session?.webdriver ?? info?.webdriver ?? null,
    };
  } else if (command === 'pages') {
    if (!value || value.startsWith('--') || args.length !== 2) throw new Error('Usage: pages PROFILE_ID');
    result = await restRequest('GET', '/api/v1/profiles/' + encodeURIComponent(value) + '/pages');
  } else if (command === 'cookies') {
    const sub = value;
    const profileId = payload;
    if (!profileId || profileId.startsWith('--'))
      throw new Error('Usage: cookies export|import|clear PROFILE_ID [FILE]');
    const base = '/api/v1/profiles/' + encodeURIComponent(profileId) + '/cookies';
    if (sub === 'export' && args.length === 3) {
      result = await restRequest('GET', base);
    } else if (sub === 'clear' && args.length === 3) {
      result = await restRequest('DELETE', base);
    } else if (sub === 'import' && args.length === 4) {
      const body = await cookieImportBody(args[3]);
      result = await restRequest('PUT', base, body);
    } else {
      throw new Error('Usage: cookies export|import|clear PROFILE_ID [FILE]');
    }
  } else if (command === 'proxies') {
    if (!value || (value === 'list' && args.length === 2)) {
      result = await restRequest('GET', '/api/v1/proxies');
    } else if (value === 'check' && payload && !payload.startsWith('--') && args.length === 3) {
      result = await restRequest('POST', '/api/v1/proxies/' + encodeURIComponent(payload) + '/test', {});
    } else {
      throw new Error('Usage: proxies [list | check PROXY_ID]');
    }
  } else if (command === 'windows') {
    if (value === 'arrange') {
      const usage =
        'Usage: windows arrange [--mode layout|grid|cascade] [--layout-id ID] [--display-id N] [--area X,Y,W,H] [--columns N] [--gap N] [--ids ID1,ID2]';
      let mode;
      let layoutId;
      let displayId;
      let area;
      let columns;
      let gap;
      let profileIds;
      for (let i = 2; i < args.length; i += 2) {
        const flag = args[i];
        const flagVal = args[i + 1];
        if (!flagVal || flagVal.startsWith('--')) throw new Error(usage);
        if (flag === '--mode' || flag === '--layout') {
          if (!['layout', 'grid', 'cascade'].includes(flagVal)) throw new Error(usage);
          mode = flagVal;
        } else if (flag === '--layout-id') {
          layoutId = flagVal;
        } else if (flag === '--display-id') {
          if (!/^-?\d+$/.test(flagVal)) throw new Error(usage);
          displayId = Number(flagVal);
        } else if (flag === '--columns') {
          if (!/^\d+$/.test(flagVal) || Number(flagVal) < 1 || Number(flagVal) > 20) throw new Error(usage);
          columns = Number(flagVal);
        } else if (flag === '--gap') {
          if (!/^\d+$/.test(flagVal) || Number(flagVal) > 200) throw new Error(usage);
          gap = Number(flagVal);
        } else if (flag === '--area') {
          const parts = flagVal.split(',').map((part) => Number(part.trim()));
          if (
            parts.length !== 4 ||
            parts.some((n) => !Number.isInteger(n)) ||
            parts[2] < 200 ||
            parts[3] < 200
          )
            throw new Error(usage);
          area = { x: parts[0], y: parts[1], width: parts[2], height: parts[3] };
        } else if (flag === '--ids') {
          profileIds = flagVal.split(',').filter(Boolean);
        } else {
          throw new Error(usage);
        }
      }
      if (!mode) mode = area !== undefined || columns !== undefined || gap !== undefined ? 'grid' : 'layout';
      let body;
      if (mode === 'layout') {
        if (area !== undefined || columns !== undefined || gap !== undefined) throw new Error(usage);
        body = {
          mode: 'layout',
          ...(layoutId !== undefined ? { layout_id: layoutId } : {}),
          ...(displayId !== undefined ? { display_id: displayId } : {}),
          ...(profileIds !== undefined ? { profile_ids: profileIds } : {}),
        };
      } else {
        if (layoutId !== undefined || displayId !== undefined) throw new Error(usage);
        if (!area) {
          const displays = await restRequest('GET', '/api/v1/displays').catch(() => null);
          const list = Array.isArray(displays?.items) ? displays.items : [];
          const primary = list.find((d) => d?.primary) ?? list[0];
          area = primary?.work_area ?? { x: 0, y: 0, width: 1920, height: 1080 };
        }
        body = {
          mode,
          area,
          ...(columns !== undefined ? { columns } : {}),
          ...(gap !== undefined ? { gap } : {}),
          ...(profileIds !== undefined ? { profile_ids: profileIds } : {}),
        };
      }
      result = await restRequest('POST', '/api/v1/windows/arrange', body);
    } else if (['show', 'hide', 'focus', 'normal'].includes(value) && args.length <= 3) {
      const body = { action: value };
      if (payload) {
        if (payload.startsWith('--')) throw new Error('Usage: windows show|hide|focus|normal [PROFILE_ID]');
        body.profile_id = payload;
      }
      result = await restRequest('POST', '/api/v1/windows/visibility', body);
    } else {
      throw new Error(
        'Usage: windows arrange [--mode layout|grid|cascade] ... | windows show|hide|focus|normal [PROFILE_ID]',
      );
    }
  } else if (command === 'disk') {
    if (args.length !== 1) throw new Error('Usage: disk');
    result = await restRequest('GET', '/api/v1/system/disk');
  } else if (command === 'account') {
    if (args.length !== 1) throw new Error('Usage: account');
    result = await restRequest('GET', '/api/v1/account/status');
  } else if (command === 'cookie-robot') {
    result = await restRequest(
      'POST',
      '/api/v1/automation/cookie-robot/run',
      parseCookieRobotArgs(args.slice(1)),
    );
  } else if (command === 'request') {
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(value)) throw new Error('Invalid HTTP method');
    if (!payload || args.length > 4) throw new Error('Usage: request METHOD /api/v1/PATH [JSON_FILE]');
    restPath(payload);
    if (value === 'GET' && args[3]) throw new Error('GET requests cannot include a JSON file.');
    const body = args[3] ? await jsonFile(args[3], 'Request JSON file') : undefined;
    result = await restRequest(value, payload, body);
  } else throw new Error('Unknown command. Run help.');
  console.log(JSON.stringify(result, null, 2));
}
main().catch((error) => {
  const message = typeof error?.message === 'string' ? error.message : String(error);
  console.error(token ? message.split(token).join('[REDACTED]') : message);
  process.exitCode = 1;
});
