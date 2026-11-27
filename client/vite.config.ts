import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

// The SPA only talks to the gateway (PLAN.md, architecture rule 1). In development the
// Vite server forwards /api/* to it, so the browser sees a single origin and no CORS
// is needed. GATEWAY_URL changes where the gateway is (default: the one of docker compose).
const gateway = process.env.GATEWAY_URL ?? 'http://localhost:8080';

// Task 4.7: GraphiQL (public/graphiql/index.html) without a CDN. Its files come from the
// development dependencies and are copied next to the page when the client is built, so the
// gateway serves them at /graphiql/vendor/ and GraphiQL also works without internet.
const GRAPHIQL_FILES = [
  'graphiql/graphiql.min.js',
  'graphiql/graphiql.min.css',
  'react/umd/react.production.min.js',
  'react-dom/umd/react-dom.production.min.js',
];

function graphiqlVendor(): Plugin {
  let outDir = 'dist';
  return {
    name: 'graphiql-vendor',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    writeBundle() {
      const target = resolve(outDir, 'graphiql/vendor');
      mkdirSync(target, { recursive: true });
      for (const file of GRAPHIQL_FILES) {
        const source = resolve(dirname(import.meta.filename), 'node_modules', file);
        copyFileSync(source, resolve(target, file.split('/').pop()!));
      }
    },
  };
}

export default defineConfig({
  plugins: [graphiqlVendor()],
  server: {
    port: 5173,
    proxy: { '/api': gateway },
  },
  preview: {
    port: 4173,
    proxy: { '/api': gateway },
  },
  test: {
    environment: 'jsdom',
  },
});
