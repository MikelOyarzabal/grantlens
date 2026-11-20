import { errorResponse } from '../errors.js';
import { BENEFICIARY_TYPES, REGIONS, nullable, userHeader } from './common.js';

export const AGE_RANGES = ['under_18', '18_25', '26_35', '36_50', '51_65', 'over_65'];
export const LANGUAGES = ['es', 'eu', 'en'];

// Every profile field may be set to null to clear it (except language).
const profileFields = {
  region: nullable('string', { enum: REGIONS, description: 'Used as the default region filter' }),
  beneficiary_type: nullable('string', { enum: BENEFICIARY_TYPES }),
  age_range: nullable('string', { enum: AGE_RANGES }),
  interests: {
    type: 'array',
    maxItems: 20,
    uniqueItems: true,
    items: { type: 'string', minLength: 1, maxLength: 50 },
    examples: [['erasmus', 'música']],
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
