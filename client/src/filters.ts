// Values of the search filters: the same as grants-db and the API (common/models.py and
// users-service/src/schemas/common.js), with their text for the UI.

export const REGIONS = [
  'Andalucía',
  'Aragón',
  'Asturias',
  'Canarias',
  'Cantabria',
  'Castilla y León',
  'Castilla-La Mancha',
  'Cataluña',
  'Ceuta',
  'Comunidad de Madrid',
  'Comunidad Valenciana',
  'Extremadura',
  'Galicia',
  'Islas Baleares',
  'La Rioja',
  'Melilla',
  'Navarra',
  'País Vasco',
  'Región de Murcia',
] as const;

// "España" as a filter returns only the grants of the State (any region also includes them).
export const NATIONAL = 'España';

export const BENEFICIARIES = {
  persona_fisica: 'Personas (particulares, estudiantes…)',
  asociacion: 'Asociaciones y fundaciones',
  pyme_autonomo: 'Pymes y autónomos',
  gran_empresa: 'Grandes empresas',
} as const;

export type Beneficiary = keyof typeof BENEFICIARIES;

export function isRegion(value: string | null): boolean {
  return value === NATIONAL || (REGIONS as readonly string[]).includes(value ?? '');
}

export function isBeneficiary(value: string | null): value is Beneficiary {
  return value !== null && value in BENEFICIARIES;
}
