// GET /api/health: asks every backend service for its own /health
// and returns a single summary. 200 if everything is ok, 503 otherwise.

// Long enough for a service to answer "my database is down" before the gateway
// gives up on it: when a container is stopped, Docker's DNS takes ~4 s to fail.
const TIMEOUT_MS = 5000;

const serviceStatus = {
  type: 'object',
  required: ['status'],
  properties: {
    status: { type: 'string', enum: ['ok', 'error'] },
    checks: { type: 'object', additionalProperties: { type: 'string' } },
    error: { type: 'string' },
  },
};

const healthResponse = {
  type: 'object',
  required: ['status', 'services'],
  properties: {
    status: { type: 'string', enum: ['ok', 'error'] },
    services: { type: 'object', additionalProperties: serviceStatus },
  },
};

async function checkService(baseUrl) {
  try {
    const res = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    const body = await res.json().catch(() => null);
    return {
      status: res.ok && body?.status === 'ok' ? 'ok' : 'error',
      checks: body?.checks ?? {},
    };
  } catch (err) {
    return { status: 'error', error: err.name === 'TimeoutError' ? 'timeout' : 'unreachable' };
  }
}

export default async function healthRoutes(app, { services }) {
  app.get(
    '/api/health',
    {
      schema: {
        summary: 'Health of the gateway and every backend service',
        tags: ['health'],
        response: { 200: healthResponse, 503: healthResponse },
      },
    },
    async (request, reply) => {
      const names = Object.keys(services);
      const results = await Promise.all(names.map((name) => checkService(services[name])));

      const report = { gateway: { status: 'ok' } };
      names.forEach((name, i) => {
        report[name] = results[i];
      });

      const allOk = Object.values(report).every((s) => s.status === 'ok');
      return reply.code(allOk ? 200 : 503).send({ status: allOk ? 'ok' : 'error', services: report });
    },
  );
}
