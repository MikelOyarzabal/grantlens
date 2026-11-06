import Fastify from 'fastify';

const port = Number(process.env.PORT ?? 3001);
const app = Fastify({ logger: true });

// Routes are added in later tasks (0.3: /health).

try {
  await app.listen({ host: '0.0.0.0', port });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
