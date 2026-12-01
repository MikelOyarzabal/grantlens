// Pieces shared by the JSON Schemas of several routes.

// Same values as search-service (common/models.py, Region): the profile region is used as the
// `region` filter of /grants/search, so it must be one of the values grants-db stores.
export const REGIONS = [
  'España', 'Andalucía', 'Aragón', 'Asturias', 'Canarias', 'Cantabria', 'Castilla y León',
  'Castilla-La Mancha', 'Cataluña', 'Ceuta', 'Comunidad de Madrid', 'Comunidad Valenciana',
  'Extremadura', 'Galicia', 'Islas Baleares', 'La Rioja', 'Melilla', 'Navarra', 'País Vasco',
  'Región de Murcia',
]; // prettier-ignore

// The BDNS beneficiary categories (docs/architecture.md). 'sin_especificar' is not offered:
// a user is always one of these four.
export const BENEFICIARY_TYPES = ['persona_fisica', 'asociacion', 'pyme_autonomo', 'gran_empresa'];

// The fixed list of interests of the profile ("Convocatorias para ti"). Same ids as search-service
// (app/recommend.py, INTERESTS), which keeps the search written by hand for each one, and the client.
export const INTERESTS = [
  'educacion', 'movilidad', 'investigacion', 'emprender', 'empleo', 'innovacion', 'vivienda',
  'familia', 'social', 'cultura', 'deporte', 'medio_ambiente', 'agricultura',
]; // prettier-ignore

export const uuid = { type: 'string', format: 'uuid' };

// Set by the gateway after checking the JWT (PLAN.md, rule 3). Documented on every protected route.
export const userHeader = {
  type: 'object',
  required: ['x-user-id'],
  properties: {
    'x-user-id': { ...uuid, description: 'Id of the logged-in user, set by the gateway from the JWT' },
  },
};

export const idParam = {
  type: 'object',
  required: ['id'],
  properties: { id: uuid },
};

// A value that may also be null, to clear it: nullable('string', { maxLength: 10 }).
export function nullable(type, extra = {}) {
  const schema = { type: [type, 'null'], ...extra };
  if (extra.enum) schema.enum = [...extra.enum, null];
  return schema;
}
