import { existsSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfig, loadDotEnv } from './loader.js';

loadDotEnv();

export async function runStart(flags: { host?: string; port?: string }) {
  // set NODE_ENV before vite.runnerImport: https://github.com/vitejs/vite/issues/20299
  process.env.NODE_ENV ??= 'production';
  const config = await loadConfig();
  const host = flags.host;
  const configuredPort = flags.port ?? process.env.PORT;
  const port =
    configuredPort === undefined ? await getFreePort(8080) : parseInt(configuredPort, 10);
  const distDir = config?.distDir ?? 'dist';
  const serveFile = path.join(distDir, 'serve-node.js');
  if (!existsSync(serveFile)) {
    console.error(`${serveFile} not found. Run \`waku build\` first.`);
    process.exit(1);
  }
  const serveFileUrl = pathToFileURL(path.resolve(serveFile)).href;
  if (host) {
    process.env.HOST = host;
  } else {
    delete process.env.HOST;
  }
  process.env.PORT = String(port);
  await import(serveFileUrl);
  // Defaulting '0.0.0.0' seems heuristic, and not useful.
  // Ref: https://github.com/wakujs/waku/pull/1987
  console.log(`ready: Listening on http://${host || '0.0.0.0'}:${port}/`);
}

const getFreePort = async (startPort: number): Promise<number> => {
  for (let port = startPort; ; port++) {
    try {
      await new Promise<void>((resolve, reject) => {
        const srv = net
          .createServer()
          .once('error', reject)
          .once('listening', () => srv.close(() => resolve()))
          .listen(port);
      });
      return port;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE') {
        throw err;
      }
    }
  }
};
