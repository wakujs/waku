import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';
import { afterEach, describe, expect, test } from 'vitest';
import {
  DEBUG_CMD_EVENT,
  DEBUG_DATA_EVENT,
  DEBUG_ID_HEADER,
} from '../src/lib/utils-isomorphic/react-debug-channel.js';
import {
  type DebugChannelRegistry,
  MAX_DEBUG_ID_LENGTH_FOR_TEST,
  MAX_REMEMBERED_IDS_FOR_TEST,
  MAX_SESSIONS_FOR_TEST,
  MAX_WAITING_SESSIONS_FOR_TEST,
  rscDevtoolsPlugin,
} from '../src/lib/vite-plugins/rsc-devtools.js';

const enc = new TextEncoder();

const wait = () => new Promise((resolve) => setTimeout(resolve, 0));

type Middleware = (
  req: {
    headers: Record<string, string | string[] | undefined>;
    rawHeaders?: string[];
  },
  res: unknown,
  next: () => void,
) => void;

type Req = Parameters<Middleware>[0];

const debugGlobal = globalThis as typeof globalThis & {
  __WAKU_DEBUG_CHANNEL_REGISTRY__?: DebugChannelRegistry;
};

type Sent = { event: string; data: unknown }[];

type Client = { send: (event: string, data: unknown) => void };

const createClient = (sent: Sent): Client => ({
  send(event, data) {
    sent.push({ event, data });
  },
});

const setupPlugin = async () => {
  const hotListeners = new Map<
    string,
    (data: unknown, client?: Client) => void
  >();
  const sent: Sent = [];
  const defaultClient = createClient(sent);
  const broadcast: Sent = [];
  let middleware: Middleware | undefined;
  const server = {
    environments: {
      client: {
        hot: {
          on(event: string, cb: (data: unknown, client: Client) => void) {
            hotListeners.set(event, (data, client = defaultClient) =>
              cb(data, client),
            );
          },
          send(event: string, data: unknown) {
            broadcast.push({ event, data });
          },
        },
      },
    },
    middlewares: {
      use(fn: Middleware) {
        middleware = fn;
      },
    },
  };

  const plugin = rscDevtoolsPlugin();
  const configureServer = plugin.configureServer;
  if (!configureServer) {
    throw new Error('configureServer is not defined');
  }
  const serverHook =
    typeof configureServer === 'function'
      ? configureServer
      : configureServer.handler;
  const postConfigure = await serverHook.call({} as never, server as never);
  if (typeof postConfigure === 'function') {
    postConfigure();
  }

  return { hotListeners, sent, broadcast, middleware: middleware! };
};

const readAll = async (stream: ReadableStream<Uint8Array>) => {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(
    chunks.reduce((total, chunk) => total + chunk.byteLength, 0),
  );
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
};

const openDebugChannel = (debugId: string) => {
  const channel =
    debugGlobal.__WAKU_DEBUG_CHANNEL_REGISTRY__?.get(debugId)?.[0]();
  if (!channel) {
    throw new Error(`Missing debug channel: ${debugId}`);
  }
  return channel;
};

const finishDebugChannel = (debugId: string) => {
  debugGlobal.__WAKU_DEBUG_CHANNEL_REGISTRY__?.get(debugId)?.[1]();
};

afterEach(() => {
  delete (globalThis as any).__WAKU_DEBUG_ID__;
  delete debugGlobal.__WAKU_DEBUG_CHANNEL_REGISTRY__;
});

describe('react debug channel', () => {
  test('plugin skips non-debug non-html requests', async () => {
    const { middleware } = await setupPlugin();

    const req: Req = {
      headers: { accept: 'application/json' },
      rawHeaders: ['Accept', 'application/json'],
    };
    let nextCalled = false;
    middleware(req, {}, () => {
      nextCalled = true;
    });

    expect(nextCalled).toBe(true);
    expect(req.headers[DEBUG_ID_HEADER.toLowerCase()]).toBeUndefined();
    expect(debugGlobal.__WAKU_DEBUG_CHANNEL_REGISTRY__).toBeUndefined();
  });

  test.each([
    { i: 1 },
    { i: 'debug-id', b: 1 },
    { i: 'debug-id', d: false },
    null,
  ])('plugin ignores the malformed command %j', async (payload) => {
    const { hotListeners, middleware } = await setupPlugin();
    middleware(
      { headers: { [DEBUG_ID_HEADER.toLowerCase()]: 'debug-id' } },
      {},
      () => {},
    );
    const channel = openDebugChannel('debug-id');

    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: 'debug-id' });
    hotListeners.get(DEBUG_CMD_EVENT)?.(payload);
    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: 'debug-id', b: btoa('Q:1\n') });
    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: 'debug-id', d: true });

    expect(await readAll(channel.readable)).toBe('Q:1\n');
  });

  test('plugin ignores commands for a session that no client has asked for', async () => {
    const { hotListeners, middleware } = await setupPlugin();
    middleware(
      { headers: { [DEBUG_ID_HEADER.toLowerCase()]: 'debug-id' } },
      {},
      () => {},
    );
    const channel = openDebugChannel('debug-id');

    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: 'debug-id', b: btoa('early') });
    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: 'debug-id', d: true });
    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: 'debug-id' });
    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: 'debug-id', b: btoa('Q:1\n') });
    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: 'debug-id', d: true });

    expect(await readAll(channel.readable)).toBe('Q:1\n');
  });

  test('plugin sends debug data only to the client that asked for it', async () => {
    const { hotListeners, sent, broadcast, middleware } = await setupPlugin();
    const otherSent: Sent = [];
    hotListeners.get(DEBUG_CMD_EVENT)?.(
      { i: 'other-debug-id' },
      createClient(otherSent),
    );
    middleware(
      { headers: { [DEBUG_ID_HEADER.toLowerCase()]: 'debug-id' } },
      {},
      () => {},
    );
    const writer = openDebugChannel('debug-id').writable.getWriter();

    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: 'debug-id' });
    await writer.write(enc.encode('reply'));
    finishDebugChannel('debug-id');
    await writer.close();
    await wait();

    expect(sent).toEqual([
      { event: DEBUG_DATA_EVENT, data: { i: 'debug-id', b: btoa('reply') } },
      { event: DEBUG_DATA_EVENT, data: { i: 'debug-id', d: true } },
    ]);
    expect(otherSent).toEqual([]);
    expect(broadcast).toEqual([]);
  });

  test('plugin keeps a session with the client that asked for it first', async () => {
    const { hotListeners, sent, middleware } = await setupPlugin();
    const otherSent: Sent = [];
    const other = createClient(otherSent);
    middleware(
      { headers: { [DEBUG_ID_HEADER.toLowerCase()]: 'debug-id' } },
      {},
      () => {},
    );
    const channel = openDebugChannel('debug-id');
    const writer = channel.writable.getWriter();

    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: 'debug-id' });
    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: 'debug-id' }, other);
    hotListeners.get(DEBUG_CMD_EVENT)?.(
      { i: 'debug-id', b: btoa('other') },
      other,
    );
    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: 'debug-id', d: true }, other);
    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: 'debug-id', b: btoa('Q:1\n') });
    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: 'debug-id', d: true });
    await writer.write(enc.encode('reply'));

    expect(await readAll(channel.readable)).toBe('Q:1\n');
    expect(sent).toEqual([
      { event: DEBUG_DATA_EVENT, data: { i: 'debug-id', b: btoa('reply') } },
    ]);
    expect(otherSent).toEqual([]);
  });

  test('plugin keeps an early ready with the client that sent it first', async () => {
    const { hotListeners, sent, middleware } = await setupPlugin();
    const otherSent: Sent = [];

    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: 'debug-id' });
    hotListeners.get(DEBUG_CMD_EVENT)?.(
      { i: 'debug-id' },
      createClient(otherSent),
    );
    middleware(
      { headers: { [DEBUG_ID_HEADER.toLowerCase()]: 'debug-id' } },
      {},
      () => {},
    );
    const writer = openDebugChannel('debug-id').writable.getWriter();
    await writer.write(enc.encode('reply'));

    expect(sent).toEqual([
      { event: DEBUG_DATA_EVENT, data: { i: 'debug-id', b: btoa('reply') } },
    ]);
    expect(otherSent).toEqual([]);
  });

  test('plugin ends the sessions of a client that disconnects', async () => {
    const { hotListeners, sent, middleware } = await setupPlugin();
    for (const debugId of ['debug-id', 'early-debug-id']) {
      hotListeners.get(DEBUG_CMD_EVENT)?.({ i: debugId });
    }
    middleware(
      { headers: { [DEBUG_ID_HEADER.toLowerCase()]: 'debug-id' } },
      {},
      () => {},
    );
    const channel = openDebugChannel('debug-id');

    hotListeners.get('vite:client:disconnect')?.(undefined);
    middleware(
      { headers: { [DEBUG_ID_HEADER.toLowerCase()]: 'early-debug-id' } },
      {},
      () => {},
    );
    const writer = openDebugChannel('early-debug-id').writable.getWriter();
    await writer.write(enc.encode('reply'));

    expect(await readAll(channel.readable)).toBe('');
    expect(debugGlobal.__WAKU_DEBUG_CHANNEL_REGISTRY__?.has('debug-id')).toBe(
      false,
    );
    expect(
      sent.filter(({ data }) => (data as { i: string }).i === 'early-debug-id'),
    ).toEqual([]);
  });

  test('plugin keeps a newer session when a stopped one finishes', async () => {
    const { hotListeners, sent, middleware } = await setupPlugin();
    const request = () =>
      middleware(
        { headers: { [DEBUG_ID_HEADER.toLowerCase()]: 'debug-id' } },
        {},
        () => {},
      );
    request();
    const stoppedWriter = openDebugChannel('debug-id').writable.getWriter();
    const finishStopped =
      debugGlobal.__WAKU_DEBUG_CHANNEL_REGISTRY__!.get('debug-id')![1];
    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: 'debug-id' });
    hotListeners.get('vite:client:disconnect')?.(undefined);

    request();
    finishStopped();
    await stoppedWriter.close();
    await wait();

    expect(debugGlobal.__WAKU_DEBUG_CHANNEL_REGISTRY__?.has('debug-id')).toBe(
      true,
    );
    expect(sent).toEqual([
      { event: DEBUG_DATA_EVENT, data: { i: 'debug-id', d: true } },
    ]);
  });

  test('plugin keeps a session with one connection of a Vite server', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'waku-debug-channel-'));
    const server = await createServer({
      root,
      configFile: false,
      logLevel: 'silent',
      server: { host: '127.0.0.1' },
      plugins: [
        rscDevtoolsPlugin(),
        {
          name: 'echo',
          configureServer({ environments }) {
            environments.client.hot.on('test:echo', (_payload, client) =>
              client.send('test:echo'),
            );
          },
        },
      ],
    });
    await server.listen();
    const { port } = server.httpServer!.address() as AddressInfo;
    const connect = async () => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/`, 'vite-hmr');
      const debugData: unknown[] = [];
      let onEcho = () => {};
      socket.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.event === DEBUG_DATA_EVENT) {
          debugData.push(message.data);
        }
        if (message.event === 'test:echo') {
          onEcho();
        }
      };
      await new Promise((resolve, reject) => {
        socket.onopen = resolve;
        socket.onerror = reject;
      });
      const send = (event: string, data?: unknown) =>
        socket.send(JSON.stringify({ type: 'custom', event, data }));
      return {
        debugData,
        sendCommand: (data: unknown) => send(DEBUG_CMD_EVENT, data),
        untilHandled: () =>
          new Promise<void>((resolve) => {
            onEcho = resolve;
            send('test:echo');
          }),
        close: () => socket.close(),
      };
    };
    try {
      const [page, other] = await Promise.all([connect(), connect()]);
      for (const debugId of ['debug-id', 'closing-debug-id']) {
        await fetch(`http://127.0.0.1:${port}/debug`, {
          headers: { [DEBUG_ID_HEADER]: debugId },
        });
      }
      const channel = openDebugChannel('debug-id');
      const closingChannel = openDebugChannel('closing-debug-id');

      page.sendCommand({ i: 'debug-id' });
      await page.untilHandled();
      other.sendCommand({ i: 'debug-id' });
      other.sendCommand({ i: 'debug-id', b: btoa('other') });
      other.sendCommand({ i: 'debug-id', d: true });
      other.sendCommand({ i: 'closing-debug-id' });
      await other.untilHandled();
      page.sendCommand({ i: 'debug-id', b: btoa('Q:1\n') });
      page.sendCommand({ i: 'debug-id', d: true });
      await page.untilHandled();
      const writer = channel.writable.getWriter();
      await writer.write(enc.encode('reply'));
      finishDebugChannel('debug-id');
      await writer.close();
      await page.untilHandled();
      await other.untilHandled();
      other.close();

      expect(await readAll(channel.readable)).toBe('Q:1\n');
      expect(await readAll(closingChannel.readable)).toBe('');
      expect(page.debugData).toEqual([
        { i: 'debug-id', b: btoa('reply') },
        { i: 'debug-id', d: true },
      ]);
      expect(other.debugData).toEqual([]);
    } finally {
      await server.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('plugin handles early ready before request middleware', async () => {
    const { hotListeners, sent, middleware } = await setupPlugin();

    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: 'early-debug-id' });

    const req: Req = {
      headers: {
        accept: 'text/x-component',
        [DEBUG_ID_HEADER.toLowerCase()]: 'early-debug-id',
      },
      rawHeaders: [
        DEBUG_ID_HEADER,
        'early-debug-id',
        'Accept',
        'text/x-component',
      ],
    };
    middleware(req, {}, () => {});

    const channel = openDebugChannel('early-debug-id');
    const writer = channel.writable.getWriter();
    await writer.write(enc.encode('early'));
    await wait();

    expect(sent).toEqual([
      {
        event: DEBUG_DATA_EVENT,
        data: { i: 'early-debug-id', b: btoa('early') },
      },
    ]);
  });

  test('plugin injects the initial html debug id and buffers until ready', async () => {
    const { hotListeners, sent, middleware } = await setupPlugin();

    const req: Req = {
      headers: { accept: 'text/html' },
      rawHeaders: ['Accept', 'text/html'],
    };
    middleware(req, {}, () => {});

    const debugId = req.headers[DEBUG_ID_HEADER.toLowerCase()] as string;
    expect(typeof debugId).toBe('string');
    expect(req.rawHeaders).toContain(DEBUG_ID_HEADER);
    expect(req.rawHeaders).toContain(debugId);

    const channel = openDebugChannel(debugId);

    const writer = channel.writable.getWriter();
    await writer.write(enc.encode('reply'));
    expect(sent).toEqual([]);

    hotListeners.get(DEBUG_CMD_EVENT)?.({
      i: debugId,
    });
    await wait();
    expect(sent).toEqual([
      {
        event: DEBUG_DATA_EVENT,
        data: { i: debugId, b: btoa('reply') },
      },
    ]);

    hotListeners.get(DEBUG_CMD_EVENT)?.({
      i: debugId,
      b: btoa('Q:1\n'),
    });
    hotListeners.get(DEBUG_CMD_EVENT)?.({
      i: debugId,
      d: true,
    });
    await wait();
    expect(await readAll(channel.readable)).toBe('Q:1\n');

    finishDebugChannel(debugId);
    await writer.close();
    await wait();
    expect(sent).toEqual([
      {
        event: DEBUG_DATA_EVENT,
        data: { i: debugId, b: btoa('reply') },
      },
      {
        event: DEBUG_DATA_EVENT,
        data: { i: debugId, d: true },
      },
    ]);
  });

  test('plugin replaces a pending debug channel for a later render', async () => {
    const { hotListeners, sent, middleware } = await setupPlugin();
    const req: Req = {
      headers: { accept: 'text/html' },
      rawHeaders: ['Accept', 'text/html'],
    };
    middleware(req, {}, () => {});

    const debugId = req.headers[DEBUG_ID_HEADER.toLowerCase()] as string;
    const first = openDebugChannel(debugId);
    const firstWriter = first.writable.getWriter();
    await firstWriter.write(enc.encode('discarded'));

    const second = openDebugChannel(debugId);
    await firstWriter.close();
    const secondWriter = second.writable.getWriter();
    await secondWriter.write(enc.encode('final'));

    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: debugId });
    await wait();

    hotListeners.get(DEBUG_CMD_EVENT)?.({
      i: debugId,
      b: btoa('Q:2\n'),
    });
    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: debugId, d: true });
    await wait();

    finishDebugChannel(debugId);
    await secondWriter.close();
    await wait();

    expect(await readAll(first.readable)).toBe('');
    expect(await readAll(second.readable)).toBe('Q:2\n');
    expect(sent).toEqual([
      {
        event: DEBUG_DATA_EVENT,
        data: { i: debugId, b: btoa('final') },
      },
      {
        event: DEBUG_DATA_EVENT,
        data: { i: debugId, d: true },
      },
    ]);
  });

  test('plugin preserves readiness when replacing a debug channel', async () => {
    const { hotListeners, sent, middleware } = await setupPlugin();
    const req: Req = {
      headers: { accept: 'text/html' },
      rawHeaders: ['Accept', 'text/html'],
    };
    middleware(req, {}, () => {});

    const debugId = req.headers[DEBUG_ID_HEADER.toLowerCase()] as string;
    const first = openDebugChannel(debugId);
    const firstWriter = first.writable.getWriter();
    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: debugId });
    await firstWriter.close();
    await wait();
    expect(sent).toEqual([]);

    const second = openDebugChannel(debugId);
    const writer = second.writable.getWriter();
    await writer.write(enc.encode('replacement'));
    finishDebugChannel(debugId);
    await wait();
    expect(sent).toEqual([
      {
        event: DEBUG_DATA_EVENT,
        data: { i: debugId, b: btoa('replacement') },
      },
    ]);
    await writer.close();
    await wait();

    expect(await readAll(first.readable)).toBe('');
    expect(sent).toEqual([
      {
        event: DEBUG_DATA_EVENT,
        data: { i: debugId, b: btoa('replacement') },
      },
      {
        event: DEBUG_DATA_EVENT,
        data: { i: debugId, d: true },
      },
    ]);
  });

  test('plugin flushes buffered initial chunks even if ready arrives after server close', async () => {
    const { hotListeners, sent, middleware } = await setupPlugin();
    const req: Req = {
      headers: { accept: 'text/html' },
      rawHeaders: ['Accept', 'text/html'],
    };
    middleware(req, {}, () => {});

    const debugId = req.headers[DEBUG_ID_HEADER.toLowerCase()] as string;
    const channel = openDebugChannel(debugId);

    const writer = channel.writable.getWriter();
    await writer.write(enc.encode('late'));
    finishDebugChannel(debugId);
    await writer.close();
    await wait();

    expect(sent).toEqual([]);

    hotListeners.get(DEBUG_CMD_EVENT)?.({
      i: debugId,
    });
    await wait();

    expect(sent).toEqual([
      {
        event: DEBUG_DATA_EVENT,
        data: { i: debugId, b: btoa('late') },
      },
      {
        event: DEBUG_DATA_EVENT,
        data: { i: debugId, d: true },
      },
    ]);
  });

  test('plugin sends done immediately when stream closes after ready', async () => {
    const { hotListeners, sent, middleware } = await setupPlugin();
    const req: Req = {
      headers: { accept: 'text/html' },
      rawHeaders: ['Accept', 'text/html'],
    };
    middleware(req, {}, () => {});

    const debugId = req.headers[DEBUG_ID_HEADER.toLowerCase()] as string;
    const channel = openDebugChannel(debugId);

    hotListeners.get(DEBUG_CMD_EVENT)?.({
      i: debugId,
    });
    await wait();

    const writer = channel.writable.getWriter();
    finishDebugChannel(debugId);
    await writer.close();
    await wait();

    expect(sent).toEqual([
      {
        event: DEBUG_DATA_EVENT,
        data: { i: debugId, d: true },
      },
    ]);
  });

  test('plugin keeps a ready session for the request that follows a redirect', async () => {
    const { hotListeners, sent, middleware } = await setupPlugin();
    const request = () => {
      const req: Req = {
        headers: { [DEBUG_ID_HEADER.toLowerCase()]: 'redirected' },
        rawHeaders: [DEBUG_ID_HEADER, 'redirected'],
      };
      middleware(req, {}, () => {});
    };
    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: 'redirected' });

    request();
    finishDebugChannel('redirected');
    expect(sent).toEqual([]);

    request();
    const writer = openDebugChannel('redirected').writable.getWriter();
    await writer.write(enc.encode('destination'));
    finishDebugChannel('redirected');
    await writer.close();
    await wait();

    expect(sent).toEqual([
      {
        event: DEBUG_DATA_EVENT,
        data: { i: 'redirected', b: btoa('destination') },
      },
      { event: DEBUG_DATA_EVENT, data: { i: 'redirected', d: true } },
    ]);
  });

  test('plugin ends the oldest ready session whose request never rendered', async () => {
    const { hotListeners, sent, middleware } = await setupPlugin();
    const requestHtml = () => {
      const req: Req = {
        headers: { accept: 'text/html' },
        rawHeaders: ['Accept', 'text/html'],
      };
      middleware(req, {}, () => {});
      return req.headers[DEBUG_ID_HEADER.toLowerCase()] as string;
    };
    const debugId = requestHtml();
    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: debugId });
    finishDebugChannel(debugId);
    expect(sent).toEqual([]);

    Array.from({ length: MAX_WAITING_SESSIONS_FOR_TEST }, requestHtml);

    expect(sent).toEqual([
      { event: DEBUG_DATA_EVENT, data: { i: debugId, d: true } },
    ]);
    expect(debugGlobal.__WAKU_DEBUG_CHANNEL_REGISTRY__?.has(debugId)).toBe(
      false,
    );
  });

  test('plugin keeps a bounded number of sessions waiting for a browser', async () => {
    const { hotListeners, middleware } = await setupPlugin();
    const requestHtml = () => {
      const req: Req = {
        headers: { accept: 'text/html' },
        rawHeaders: ['Accept', 'text/html'],
      };
      middleware(req, {}, () => {});
      return req.headers[DEBUG_ID_HEADER.toLowerCase()] as string;
    };

    const readyId = requestHtml();
    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: readyId });
    const unreadyIds = Array.from(
      { length: MAX_WAITING_SESSIONS_FOR_TEST + 1 },
      requestHtml,
    );

    const registry = debugGlobal.__WAKU_DEBUG_CHANNEL_REGISTRY__!;
    expect(registry.size).toBe(MAX_WAITING_SESSIONS_FOR_TEST + 1);
    expect(registry.has(readyId)).toBe(true);
    expect(registry.has(unreadyIds[0]!)).toBe(false);
    expect(registry.has(unreadyIds.at(-1)!)).toBe(true);
  });

  test('plugin stops a dropped session whose stream is open', async () => {
    const { hotListeners, sent, middleware } = await setupPlugin();
    const requestHtml = () => {
      const req: Req = {
        headers: { accept: 'text/html' },
        rawHeaders: ['Accept', 'text/html'],
      };
      middleware(req, {}, () => {});
      return req.headers[DEBUG_ID_HEADER.toLowerCase()] as string;
    };
    const droppedId = requestHtml();
    const channel = openDebugChannel(droppedId);
    const writer = channel.writable.getWriter();
    await writer.write(enc.encode('before'));
    Array.from({ length: MAX_WAITING_SESSIONS_FOR_TEST }, requestHtml);

    const commands = channel.readable.getReader();
    expect(
      await Promise.race([commands.read(), wait().then(() => 'open')]),
    ).toEqual({ done: true, value: undefined });

    await writer.write(enc.encode('after'));
    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: droppedId });
    expect(sent).toEqual([
      { event: DEBUG_DATA_EVENT, data: { i: droppedId, d: true } },
    ]);
  });

  test('plugin ends a late ready for a dropped session whose request finished', async () => {
    const { hotListeners, sent, middleware } = await setupPlugin();
    const requestHtml = () => {
      const req: Req = {
        headers: { accept: 'text/html' },
        rawHeaders: ['Accept', 'text/html'],
      };
      middleware(req, {}, () => {});
      return req.headers[DEBUG_ID_HEADER.toLowerCase()] as string;
    };
    const droppedId = requestHtml();
    const writer = openDebugChannel(droppedId).writable.getWriter();
    await writer.write(enc.encode('lost'));
    finishDebugChannel(droppedId);
    await writer.close();
    Array.from({ length: MAX_WAITING_SESSIONS_FOR_TEST }, requestHtml);

    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: droppedId });
    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: droppedId });
    expect(sent).toEqual([
      { event: DEBUG_DATA_EVENT, data: { i: droppedId, d: true } },
    ]);
  });

  test('plugin keeps a bounded number of sessions', async () => {
    const { hotListeners, sent, middleware } = await setupPlugin();
    const ids = Array.from(
      { length: MAX_SESSIONS_FOR_TEST + 1 },
      (_, index) => `debug-${index}`,
    );
    const request = (debugId: string) =>
      middleware(
        { headers: { [DEBUG_ID_HEADER.toLowerCase()]: debugId } },
        {},
        () => {},
      );
    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: ids[0] });
    request(ids[0]!);
    const oldestChannel = openDebugChannel(ids[0]!);
    for (const id of ids.slice(1)) {
      hotListeners.get(DEBUG_CMD_EVENT)?.({ i: id });
      request(id);
    }
    await oldestChannel.writable.getWriter().write(enc.encode('late'));

    const registry = debugGlobal.__WAKU_DEBUG_CHANNEL_REGISTRY__!;
    expect(registry.size).toBe(MAX_SESSIONS_FOR_TEST);
    expect(registry.has(ids[0]!)).toBe(false);
    expect(registry.has(ids.at(-1)!)).toBe(true);
    expect(await readAll(oldestChannel.readable)).toBe('');
    expect(sent).toEqual([
      { event: DEBUG_DATA_EVENT, data: { i: ids[0], d: true } },
    ]);
  });

  test('plugin stops one session when both limits are reached', async () => {
    const { hotListeners, middleware } = await setupPlugin();
    const request = (debugId: string) =>
      middleware(
        { headers: { [DEBUG_ID_HEADER.toLowerCase()]: debugId } },
        {},
        () => {},
      );
    const readyIds = Array.from(
      { length: MAX_SESSIONS_FOR_TEST - MAX_WAITING_SESSIONS_FOR_TEST },
      (_, index) => `ready-${index}`,
    );
    for (const id of readyIds) {
      hotListeners.get(DEBUG_CMD_EVENT)?.({ i: id });
      request(id);
    }
    for (let index = 0; index <= MAX_WAITING_SESSIONS_FOR_TEST; index++) {
      request(`waiting-${index}`);
    }

    const registry = debugGlobal.__WAKU_DEBUG_CHANNEL_REGISTRY__!;
    expect(registry.size).toBe(MAX_SESSIONS_FOR_TEST);
    expect(registry.has(readyIds[0]!)).toBe(true);
    expect(registry.has('waiting-0')).toBe(false);
  });

  test('plugin replaces a debug id sent in several headers', async () => {
    const { middleware } = await setupPlugin();
    const debugIds = ['x'.repeat(MAX_DEBUG_ID_LENGTH_FOR_TEST), 'y'];
    const req: Req = {
      headers: { [DEBUG_ID_HEADER.toLowerCase()]: debugIds.join(', ') },
      rawHeaders: debugIds.flatMap((debugId) => [DEBUG_ID_HEADER, debugId]),
    };

    middleware(req, {}, () => {});

    expect(req.rawHeaders).toEqual([
      DEBUG_ID_HEADER,
      req.headers[DEBUG_ID_HEADER.toLowerCase()],
    ]);
  });

  test.each([
    ['an empty', ''],
    ['an oversized', 'x'.repeat(MAX_DEBUG_ID_LENGTH_FOR_TEST + 1)],
  ])('plugin ignores %s debug id', async (_, invalidId) => {
    const { hotListeners, sent, middleware } = await setupPlugin();
    const request = (debugId: string) =>
      middleware(
        { headers: { [DEBUG_ID_HEADER.toLowerCase()]: debugId } },
        {},
        () => {},
      );
    const longestId = 'x'.repeat(MAX_DEBUG_ID_LENGTH_FOR_TEST);

    const req: Req = {
      headers: { [DEBUG_ID_HEADER.toLowerCase()]: invalidId },
      rawHeaders: [DEBUG_ID_HEADER, invalidId],
    };
    middleware(req, {}, () => {});
    const replacedId = req.headers[DEBUG_ID_HEADER.toLowerCase()] as string;
    expect(replacedId).toMatch(
      new RegExp(`^.{1,${MAX_DEBUG_ID_LENGTH_FOR_TEST}}$`),
    );
    expect(req.rawHeaders).toEqual([DEBUG_ID_HEADER, replacedId]);
    expect(
      Array.from(debugGlobal.__WAKU_DEBUG_CHANNEL_REGISTRY__!.keys()),
    ).toEqual([replacedId]);

    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: longestId });
    for (let index = 1; index < MAX_REMEMBERED_IDS_FOR_TEST; index++) {
      hotListeners.get(DEBUG_CMD_EVENT)?.({ i: `early-${index}` });
    }
    hotListeners.get(DEBUG_CMD_EVENT)?.({ i: invalidId });
    request(longestId);
    const writer = openDebugChannel(longestId).writable.getWriter();
    await writer.write(enc.encode('reply'));

    expect(sent).toEqual([
      { event: DEBUG_DATA_EVENT, data: { i: longestId, b: btoa('reply') } },
    ]);
  });

  test('plugin remembers a bounded number of ready ids without a request', async () => {
    const { hotListeners, sent, middleware } = await setupPlugin();
    const ids = Array.from(
      { length: MAX_REMEMBERED_IDS_FOR_TEST + 1 },
      (_, index) => `early-${index}`,
    );
    for (const id of ids) {
      hotListeners.get(DEBUG_CMD_EVENT)?.({ i: id });
    }
    const write = async (debugId: string) => {
      const req: Req = {
        headers: { [DEBUG_ID_HEADER.toLowerCase()]: debugId },
        rawHeaders: [DEBUG_ID_HEADER, debugId],
      };
      middleware(req, {}, () => {});
      const writer = openDebugChannel(debugId).writable.getWriter();
      await writer.write(enc.encode(debugId));
    };

    await write(ids[0]!);
    expect(sent).toEqual([]);

    await write(ids.at(-1)!);
    expect(sent).toEqual([
      {
        event: DEBUG_DATA_EVENT,
        data: { i: ids.at(-1), b: btoa(ids.at(-1)!) },
      },
    ]);
  });
});
