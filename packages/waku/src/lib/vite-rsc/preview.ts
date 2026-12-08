import type { IncomingMessage, ServerResponse } from 'node:http';
import * as vite from 'vite';

type PreviewServerMiddlewares = {
  use: (
    fn: (
      req: IncomingMessage,
      res: ServerResponse,
      next: (err?: unknown) => void,
    ) => void,
  ) => void;
};

export type PreviewServer = {
  baseUrl: string;
  middlewares: PreviewServerMiddlewares;
  close: () => Promise<void>;
};

export async function runPreviewServer(
  plugins: vite.PluginOption,
): Promise<PreviewServer> {
  const server = await vite.preview({ configFile: false, plugins: [plugins] });
  return {
    baseUrl: server.resolvedUrls!.local[0]!,
    middlewares: {
      use: (fn) => server.middlewares.use(fn),
    },
    close: () => server.close(),
  };
}
