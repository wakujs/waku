import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Plugin, ViteDevServer } from 'vite';
import { joinPath } from '../utils-isomorphic/path.js';

export function htmlShellPlugin(): Plugin {
  let server: ViteDevServer | undefined;
  return {
    name: 'waku:vite-plugins:html-shell',
    config() {
      return {
        environments: {
          client: {
            build: {
              rolldownOptions: {
                input: {
                  indexHtml: 'index.html',
                },
              },
            },
          },
        },
      };
    },
    configureServer(server_) {
      server = server_;
    },
    async resolveId(source, _importer, _options) {
      if (source === 'index.html') {
        // this resolve is called as fallback only when Vite didn't find an actual file `index.html`
        // Vite names the output file after its path from the root.
        assert(this.environment.name === 'client');
        assert(this.environment.mode === 'build');
        return joinPath(this.environment.config.root, 'index.html');
      }
      if (source === 'virtual:vite-rsc-waku/html-shell') {
        assert(this.environment.name === 'ssr');
        return { id: '\0' + source, moduleSideEffects: true };
      }
    },
    async load(id) {
      const indexHtmlFile = joinPath(this.environment.config.root, 'index.html');
      if (id === indexHtmlFile && !fs.existsSync(indexHtmlFile)) {
        return `<html><body></body></html>`;
      }
      if (id === '\0virtual:vite-rsc-waku/html-shell') {
        let html = `<html><body></body></html>`;
        if (this.environment.mode === 'dev') {
          if (fs.existsSync(indexHtmlFile)) {
            // TODO: inline script not invalidated properly?
            this.addWatchFile(indexHtmlFile);
            html = fs.readFileSync(indexHtmlFile, 'utf-8');
            html = await server!.transformIndexHtml('/', html);
          }
        } else {
          // skip during scan build
          if (this.environment.config.build.write) {
            const config = this.environment.getTopLevelConfig();
            const file = path.join(config.environments.client!.build.outDir, 'index.html');
            html = fs.readFileSync(file, 'utf-8');
            // remove index.html from the build to avoid default preview server serving it
            fs.rmSync(file);
          }
        }
        return `export default ${JSON.stringify(html)};`;
      }
    },
  };
}
