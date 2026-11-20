import { defineConfig } from 'vitest/config';

// The SPA only talks to the gateway (PLAN.md, architecture rule 1). In development the
// Vite server forwards /api/* to it, so the browser sees a single origin and no CORS
// is needed. GATEWAY_URL changes where the gateway is (default: the one of docker compose).
const gateway = process.env.GATEWAY_URL ?? 'http://localhost:8080';

export default defineConfig({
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
