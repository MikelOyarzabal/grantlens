// The public OpenAPI spec shown in /api/docs: the gateway's own routes plus the public
// routes of each service, read from its /openapi.json and rewritten as the client sees
// them (/grants/search -> /api/grants/search; the X-User-Id header -> a Bearer token).
import { routeFor } from './routes.js';

const TIMEOUT_MS = 5000;

async function fetchSpec(baseUrl) {
  const res = await fetch(`${baseUrl}/openapi.json`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// Adds the public routes of one service spec to `spec`.
function addService(spec, name, serviceSpec) {
  for (const [path, operations] of Object.entries(serviceSpec.paths ?? {})) {
    const route = routeFor(name, path);
    if (!route) continue; // /health, /openapi.json, /internal/...
    if (route.auth) {
      for (const op of Object.values(operations)) {
        op.parameters = op.parameters?.filter((p) => !(p.in === 'header' && p.name.toLowerCase() === 'x-user-id'));
        if (op.parameters?.length === 0) delete op.parameters;
        op.security = [{ bearerAuth: [] }];
      }
    }
    spec.paths[`/api${path}`] = operations;
  }

  // Schemas referenced with $ref (FastAPI puts them in components). Names must not clash.
  for (const [schemaName, schema] of Object.entries(serviceSpec.components?.schemas ?? {})) {
    const existing = spec.components.schemas[schemaName];
    if (existing && JSON.stringify(existing) !== JSON.stringify(schema)) {
      throw new Error(`Schema ${schemaName} of ${name} clashes with another service`);
    }
    spec.components.schemas[schemaName] = schema;
  }

  for (const tag of serviceSpec.tags ?? []) {
    if (!spec.tags.some((t) => t.name === tag.name)) spec.tags.push(tag);
  }
}

export async function buildPublicSpec(gatewaySpec, services) {
  const spec = structuredClone(gatewaySpec);
  spec.tags ??= [];
  spec.components ??= {};
  spec.components.schemas ??= {};
  spec.components.securitySchemes = {
    bearerAuth: {
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
      description: 'The `token` returned by `/api/auth/register` or `/api/auth/login`.',
    },
  };

  const names = Object.keys(services);
  const specs = await Promise.allSettled(names.map((name) => fetchSpec(services[name])));
  names.forEach((name, i) => {
    const result = specs[i];
    if (result.status === 'fulfilled') {
      addService(spec, name, result.value);
    } else {
      // The docs still open, with a note, when a service is down.
      spec.info.description += `\n\n**${name} is not available right now: its routes are missing.**`;
    }
  });
  return spec;
}
