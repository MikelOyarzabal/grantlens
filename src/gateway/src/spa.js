// The web client: the files of client/dist (built by the gateway's Dockerfile) on every path
// outside /api, so the browser loads the SPA and the API from the same origin, :8080.
// Paths that are not a file (/grants/123, /mis-ayudas...) get index.html from the not-found
// handler in errors.js, so reloading any page of the SPA works.
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';

export async function registerSpa(app, { clientDir }) {
  await app.register(fastifyStatic, {
    // @fastify/static needs an absolute path; CLIENT_DIR=../client/dist also works outside Docker.
    root: resolve(clientDir),
    index: 'index.html',
    // Vite puts a hash in the names of the files in /assets, so they can be cached for good.
    setHeaders(reply, filePath) {
      if (/[\\/]assets[\\/]/.test(filePath)) {
        reply.header('cache-control', 'public, max-age=31536000, immutable');
      }
    },
  });
  // Task 4.7: GraphiQL is client/public/graphiql/index.html. Without the final slash its
  // relative links (./vendor/...) would break and the SPA would answer instead.
  app.get('/graphiql', (request, reply) => reply.redirect('/graphiql/'));
}
