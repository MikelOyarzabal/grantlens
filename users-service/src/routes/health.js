const healthResponse = {
  type: 'object',
  required: ['status', 'service', 'checks'],
  properties: {
    status: { type: 'string', enum: ['ok', 'error'] },
    service: { type: 'string' },
    checks: {
      type: 'object',
      additionalProperties: { type: 'string', enum: ['ok', 'error'] },
    },
  },
};

export default async function healthRoutes(app, { db }) {
  app.get(
    '/health',
    {
      schema: {
        summary: 'Service health, including the users-db connection',
        tags: ['health'],
        response: { 200: healthResponse, 503: healthResponse },
      },
    },
    async (request, reply) => {
      let dbStatus = 'ok';
      try {
        await db.query('SELECT 1');
      } catch (err) {
        request.log.warn({ err }, 'users-db health check failed');
        dbStatus = 'error';
      }

      return reply.code(dbStatus === 'ok' ? 200 : 503).send({
        status: dbStatus,
        service: 'users-service',
        checks: { 'users-db': dbStatus },
      });
    },
  );
}
