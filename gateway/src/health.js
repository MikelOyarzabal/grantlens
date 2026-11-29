// GET /api/health: asks every backend service for its own /health
// and returns a single summary. 200 if everything is ok, 503 if a service is down.
// 'degraded' (still 200): the services work, but the data is getting old, because the last
// successful ingestion is more than 48 hours old (or there has been none). The nightly load
// failed for 5 days in November (a PDF with NUL characters) and nothing showed it.

// Long enough for a service to answer "my database is down" before the gateway
// gives up on it: when a container is stopped, Docker's DNS takes ~4 s to fail.
const TIMEOUT_MS = 5000;
export const STALE_INGEST_HOURS = 48;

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
  required: ['status', 'services', 'last_ingest_ok_at'],
  properties: {
    status: {
      type: 'string',
      enum: ['ok', 'degraded', 'error'],
      description: "'degraded': the services work, but the last successful ingestion is over 48 h old",
    },
    warnings: { type: 'array', items: { type: 'string' }, description: 'Why the status is degraded' },
    services: { type: 'object', additionalProperties: serviceStatus },
    last_ingest_ok_at: {
      type: ['string', 'null'],
      format: 'date-time',
      description: 'End of the last successful ingestion run, as reported by search-service',
    },
  },
};

async function checkService(baseUrl) {
  try {
    const res = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    const body = await res.json().catch(() => null);
    return {
      status: res.ok && body?.status === 'ok' ? 'ok' : 'error',
      checks: body?.checks ?? {},
      lastIngestOkAt: body?.last_ingest_ok_at ?? null,
    };
  } catch (err) {
    return { status: 'error', error: err.name === 'TimeoutError' ? 'timeout' : 'unreachable' };
  }
}

// Called only when search-service answered, so a null date means "no successful load yet".
export function ingestWarnings(lastIngestOkAt, now = Date.now()) {
  if (!lastIngestOkAt) return ['No hay ninguna carga de datos correcta todavía'];
  const hours = (now - Date.parse(lastIngestOkAt)) / 3_600_000;
  if (hours <= STALE_INGEST_HOURS) return [];
  return [`La última carga de datos correcta fue hace ${Math.floor(hours)} h (más de ${STALE_INGEST_HOURS} h)`];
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
      let lastIngestOkAt = null;
      names.forEach((name, i) => {
        const { lastIngestOkAt: last, ...status } = results[i];
        report[name] = status;
        if (last) lastIngestOkAt = last; // only search-service reports it (grants-db is its database)
      });

      const allOk = Object.values(report).every((s) => s.status === 'ok');
      if (!allOk) {
        return reply.code(503).send({ status: 'error', services: report, last_ingest_ok_at: lastIngestOkAt });
      }
      const warnings = ingestWarnings(lastIngestOkAt);
      return reply.code(200).send({
        status: warnings.length ? 'degraded' : 'ok',
        ...(warnings.length ? { warnings } : {}),
        services: report,
        last_ingest_ok_at: lastIngestOkAt,
      });
    },
  );
}
