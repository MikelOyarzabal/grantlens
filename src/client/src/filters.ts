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

// The fixed list of interests of the profile ("Convocatorias para ti"): the same ids as
// users-service (src/schemas/common.js) and search-service (app/recommend.py), where each one
// has its search written by hand. The labels are the same as search-service's.
export const INTERESTS = {
  educacion: 'Educación y becas',
  movilidad: 'Estudiar en el extranjero',
  investigacion: 'Investigación',
  emprender: 'Emprender',
  empleo: 'Empleo y formación',
  innovacion: 'Innovación y digitalización',
  vivienda: 'Vivienda',
  familia: 'Familia e infancia',
  social: 'Acción social',
  cultura: 'Cultura',
  deporte: 'Deporte',
  medio_ambiente: 'Energía y medio ambiente',
  agricultura: 'Agricultura y medio rural',
} as const;

export type Interest = keyof typeof INTERESTS;

export const AGE_RANGES = {
  under_18: 'Menos de 18 años',
  '18_25': 'De 18 a 25 años',
  '26_35': 'De 26 a 35 años',
  '36_50': 'De 36 a 50 años',
  '51_65': 'De 51 a 65 años',
  over_65: 'Más de 65 años',
} as const;
