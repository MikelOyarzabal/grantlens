import { errorResponse } from '../errors.js';
import { BENEFICIARY_TYPES, INTERESTS, REGIONS, nullable, userHeader } from './common.js';

export const AGE_RANGES = ['under_18', '18_25', '26_35', '36_50', '51_65', 'over_65'];
export const LANGUAGES = ['es', 'eu', 'en'];

// Every profile field may be set to null to clear it (except language).
const profileFields = {
  region: nullable('string', { enum: REGIONS, description: 'Used as the default region filter' }),
  beneficiary_type: nullable('string', { enum: BENEFICIARY_TYPES }),
  age_range: nullable('string', { enum: AGE_RANGES }),
  interests: {
    type: 'array',
    maxItems: INTERESTS.length,
    uniqueItems: true,
    items: { type: 'string', enum: INTERESTS },
    description: 'From a fixed list; used for the recommendations (GET /me/recommendations)',
    examples: [['educacion', 'movilidad']],
  },
  language: { type: 'string', enum: LANGUAGES, description: 'Language of the interface' },
};

const me = {
  type: 'object',
  required: ['id', 'email', 'name', 'created_at', 'profile'],
  properties: {
    id: { type: 'string', format: 'uuid' },
    email: { type: 'string' },
    name: { type: 'string' },
    created_at: { type: 'string', format: 'date-time' },
    profile: {
      type: 'object',
      required: Object.keys(profileFields),
      properties: profileFields,
    },
  },
};

const errors = {
  401: { description: 'No X-User-Id header', ...errorResponse },
  404: { description: 'The user no longer exists', ...errorResponse },
};

export const getMeSchema = {
  tags: ['me'],
  summary: 'The logged-in user and their profile',
  headers: userHeader,
  response: { 200: me, ...errors },
};

export const patchMeSchema = {
  tags: ['me'],
  summary: 'Change the name or the profile',
  description: 'Only the fields sent are changed. Profile fields can be cleared with null.',
  headers: userHeader,
  body: {
    type: 'object',
    minProperties: 1,
    additionalProperties: false,
    properties: {
      name: { type: 'string', minLength: 1, maxLength: 100, pattern: '\\S' },
      ...profileFields,
    },
  },
  response: { 200: me, ...errors, 422: { description: 'Invalid body', ...errorResponse } },
};

const recommendation = {
  type: 'object',
  required: ['bdns_code', 'title', 'status', 'interests', 'reason'],
  properties: {
    bdns_code: { type: 'string' },
    title: { type: 'string' },
    issuing_body: { type: ['string', 'null'] },
    region: { type: ['string', 'null'] },
    deadline: { type: ['string', 'null'], format: 'date' },
    status: { type: 'string', enum: ['open', 'unknown'] },
    score: { type: 'number' },
    snippet: { type: 'string' },
    has_summary: { type: 'boolean' },
    variant_count: { type: 'integer' },
    interests: { type: 'array', items: { type: 'string', enum: INTERESTS } },
    reason: { type: 'string', examples: ['Por tu interés en Cultura · En País Vasco'] },
  },
};

export const getRecommendationsSchema = {
  tags: ['me'],
  summary: 'Grants for the profile ("Convocatorias para ti")',
  description:
    'Up to 5 open grants (or without a deadline date) for the interests, region, type of applicant ' +
    'and age range of the profile, each with the reason it is recommended. `status` says what to ' +
    'show: `ok`; `empty_profile` (no interests chosen, nothing searched); or `no_clear_results` (no ' +
    'grant is close enough). Without a region, only grants of the State (`national_only`). ' +
    'The name and email are never sent to search-service.',
  headers: userHeader,
  response: {
    200: {
      type: 'object',
      required: ['status', 'national_only', 'recommendations'],
      properties: {
        status: { type: 'string', enum: ['ok', 'empty_profile', 'no_clear_results'] },
        national_only: { type: 'boolean', description: 'The profile has no region: only grants of the State' },
        recommendations: { type: 'array', items: recommendation },
      },
    },
    ...errors,
    503: { description: 'search-service is not available', ...errorResponse },
  },
};
