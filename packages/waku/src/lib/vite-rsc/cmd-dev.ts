import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as vite from 'vite';
import type { Config } from '../../config.js';
import { combinedPlugins } from '../vite-plugins/combined-plugins.js';
import { loadConfig, loadDotEnv } from './loader.js';

loadDotEnv();

const readConfigFiles = () =>
  JSON.stringify(
    ['.env', '.env.local', 'waku.config.ts', 'waku.config.js'].map((file) => {
      try {
        return readFileSync(file, 'utf8');
      } catch {
        return null;
      }
    }),
  );

let loadedConfigFiles: string;

const loadFreshConfig = () => {
  loadedConfigFiles = readConfigFiles();
  loadDotEnv();
  return loadConfig();
};

const createServerRestartHandler = (strictPort: boolean) => {
  let restartInFlight: Promise<void> | undefined;

  return (host: string | undefined, port: number, server: vite.ViteDevServer) => {
    if (restartInFlight) {
      console.log('Server restart already in progress, skipping...');
      return restartInFlight;
    }
    restartInFlight = (async () => {
      console.log('Restarting server with fresh plugin configuration...');
      const previousUrls = server.resolvedUrls;
      let startServer: (() => Promise<vite.ViteDevServer>) | undefined;
      while (!startServer) {
        try {
          startServer = await prepareDevServer(host, port, await loadFreshConfig(), strictPort);
        } catch (error) {
          console.error('Failed to restart, keeping the current server:', error);
          if (readConfigFiles() === loadedConfigFiles) {
            return;
          }
        }
      }
      await server.close();
      const newServer = await startServer();
      if (previousUrls) {
        server.resolvedUrls = newServer.resolvedUrls;
      }
    })().finally(() => {
      restartInFlight = undefined;
    });
    return restartInFlight;
  };
};

const prepareDevServer = async (
  host: string | undefined,
  port: number,
  config: Required<Config>,
  strictPort: boolean,
) => {
  let restartRequested = false;
  let restart = async () => {
    restartRequested = true;
  };
  const server = await vite.createServer({
    configFile: false,
    plugins: [
      {
        name: 'waku:defer-restart',
        enforce: 'pre',
        configureServer(server) {
          server.restart = () => restart();
        },
      },
      combinedPlugins(config),
    ],
    server: host ? { host, port, strictPort } : { port, strictPort },
  });
  return async () => {
    const handleServerRestart = createServerRestartHandler(strictPort);
    // Override Vite's restart to intercept automatic restarts (.env, tsconfig, etc.)
    restart = async () => {
      console.log('Vite server restart intercepted, reloading Waku plugins...');
      await handleServerRestart(host, port, server);
    };
    await server.listen();
    const url = server.resolvedUrls?.network?.[0] ?? server.resolvedUrls?.local?.[0];
    console.log(`ready: Listening on ${url}`);
    const handleConfigChange = async (changedFile: string) => {
      const dirname = path.dirname(changedFile);
      const filename = path.basename(changedFile);
      if (
        dirname === process.cwd() &&
        (filename === 'waku.config.ts' || filename === 'waku.config.js')
      ) {
        console.log(`Waku configuration file changed, restarting server...`);
        await server.restart();
      }
    };
    const watcher = server.watcher;
    watcher.on('change', handleConfigChange);
    watcher.on('unlink', handleConfigChange);
    watcher.on('add', handleConfigChange);

    const restartIfEdited = async () => {
      if (restartRequested || readConfigFiles() !== loadedConfigFiles) {
        await server.restart();
      }
    };
    watcher.once('ready', restartIfEdited);
    await restartIfEdited();

    return server;
  };
};

export async function runDev(flags: { host?: string; port?: string }) {
  // set NODE_ENV before vite.runnerImport: https://github.com/vitejs/vite/issues/20299
  process.env.NODE_ENV ??= 'development';
  const config = await loadFreshConfig();
  const host = flags.host;
  const configuredPort = flags.port ?? process.env.PORT;
  const port = parseInt(configuredPort ?? '3000', 10);
  const startServer = await prepareDevServer(host, port, config, configuredPort !== undefined);
  await startServer();
}
