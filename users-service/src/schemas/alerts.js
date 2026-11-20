import { errorResponse } from '../errors.js';
import { BENEFICIARY_TYPES, REGIONS, idParam, nullable, userHeader } from './common.js';

// The same filters as /grants/search, so the daily job (task 3.3) can pass them on as they are.
const filters = {
  type: 'object',
  additionalProperties: false,
  properties: {
    region: { type: 'string', enum: REGIONS },
    beneficiary: { type: 'string', enum: BENEFICIARY_TYPES },
  },
  examples: [{ region: 'País Vasco', beneficiary: 'persona_fisica' }],
};

const frequency = { type: 'string', enum: ['daily', 'weekly'] };

const alert = {
  type: 'object',
  required: ['id', 'query_text', 'filters', 'frequency', 'last_sent_at', 'created_at'],
  properties: {
    id: { type: 'string', format: 'uuid' },
    query_text: { type: 'string' },
    filters,
    frequency,
    last_sent_at: nullable('string', { format: 'date-time', description: 'Last time it found new grants' }),
    created_at: { type: 'string', format: 'date-time' },
  },
};

const unauthorized = { 401: { description: 'No X-User-Id header', ...errorResponse } };

export const listAlertsSchema = {
  tags: ['alerts'],
  summary: 'Saved searches that notify new grants',
  description: 'Newest first.',
  headers: userHeader,
  response: {
    200: { type: 'object', required: ['alerts'], properties: { alerts: { type: 'array', items: alert } } },
    ...unauthorized,
  },
};

export const createAlertSchema = {
  tags: ['alerts'],
  summary: 'Create an alert',
  description: 'A search (text + filters) that is run again daily or weekly to find new grants (task 3.3).',
  headers: userHeader,
  body: {
    type: 'object',
    required: ['query_text'],
    properties: {
      query_text: { type: 'string', minLength: 2, maxLength: 500, examples: ['becas Erasmus para máster'] },
      filters,
      frequency,
    },
  },
  response: { 201: alert, ...unauthorized, 422: { description: 'Invalid body', ...errorResponse } },
};

export const deleteAlertSchema = {
  tags: ['alerts'],
  summary: 'Delete an alert',
  headers: userHeader,
  params: idParam,
  response: {
    204: { description: 'Deleted', type: 'null' },
    ...unauthorized,
    404: { description: 'No alert with that id for this user', ...errorResponse },
    422: { description: 'Invalid id', ...errorResponse },
  },
};
