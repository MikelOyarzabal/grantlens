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
  required: ['id', 'query_text', 'filters', 'frequency', 'last_sent_at', 'last_checked_at', 'created_at'],
  properties: {
    id: { type: 'string', format: 'uuid' },
    query_text: { type: 'string' },
    filters,
    frequency,
    last_sent_at: nullable('string', { format: 'date-time', description: 'Last time it found new grants' }),
    last_checked_at: nullable('string', { format: 'date-time', description: 'Start of its last check (null: not checked yet)' }),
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
  description:
    'A search (text + filters) that is run again daily or weekly to find new grants (task 3.3). ' +
    'Its first check also reports the grants of the 7 days before it was created.',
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

export const updateAlertSchema = {
  tags: ['alerts'],
  summary: 'Change how often an alert is checked',
  headers: userHeader,
  params: idParam,
  body: { type: 'object', required: ['frequency'], additionalProperties: false, properties: { frequency } },
  response: {
    200: alert,
    ...unauthorized,
    404: { description: 'No alert with that id for this user', ...errorResponse },
    422: { description: 'Invalid body or id', ...errorResponse },
  },
};

// A new grant found by an alert (table alert_matches).
const match = {
  type: 'object',
  required: ['id', 'alert_id', 'query_text', 'grant_id', 'title_snapshot', 'deadline_snapshot', 'matched_at', 'seen_at'],
  properties: {
    id: { type: 'string', format: 'uuid' },
    alert_id: { type: 'string', format: 'uuid' },
    query_text: { type: 'string', description: 'The search of the alert that found it' },
    grant_id: { type: 'string', description: 'BDNS code of the grant (search-service)' },
    title_snapshot: { type: 'string' },
    deadline_snapshot: nullable('string', { format: 'date' }),
    matched_at: { type: 'string', format: 'date-time' },
    seen_at: nullable('string', { format: 'date-time', description: 'null: not seen yet' }),
  },
};

export const listMatchesSchema = {
  tags: ['alerts'],
  summary: 'New grants found by the alerts',
  description: 'Newest first, at most 100. With `unseen=true`, only those not marked as seen.',
  headers: userHeader,
  querystring: { type: 'object', properties: { unseen: { type: 'boolean', default: false } } },
  response: {
    200: { type: 'object', required: ['matches'], properties: { matches: { type: 'array', items: match } } },
    ...unauthorized,
  },
};

export const countMatchesSchema = {
  tags: ['alerts'],
  summary: 'How many new grants are not seen yet',
  description: 'For the counter in the header of the web client.',
  headers: userHeader,
  response: {
    200: { type: 'object', required: ['unseen'], properties: { unseen: { type: 'integer', minimum: 0 } } },
    ...unauthorized,
  },
};

export const updateMatchSchema = {
  tags: ['alerts'],
  summary: 'Mark a new grant as seen (or as not seen)',
  headers: userHeader,
  params: idParam,
  body: { type: 'object', required: ['seen'], additionalProperties: false, properties: { seen: { type: 'boolean' } } },
  response: {
    200: match,
    ...unauthorized,
    404: { description: 'No match with that id for this user', ...errorResponse },
    422: { description: 'Invalid body or id', ...errorResponse },
  },
};

export const checkAlertsSchema = {
  tags: ['alerts'],
  summary: 'Check my alerts now',
  description:
    'Runs all the alerts of the user now, without waiting for the job that checks them every ' +
    '15 minutes (daily or weekly, as each alert says). For the demo.',
  headers: userHeader,
  response: {
    200: {
      type: 'object',
      required: ['checked', 'new_matches'],
      properties: {
        checked: { type: 'integer', description: 'Alerts checked' },
        new_matches: { type: 'integer', description: 'New grants found' },
      },
    },
    ...unauthorized,
    409: { description: 'A check is already running', ...errorResponse },
    503: { description: 'search-service is not available', ...errorResponse },
  },
};

export const markAllSeenSchema = {
  tags: ['alerts'],
  summary: 'Mark every new grant as seen',
  headers: userHeader,
  response: {
    200: {
      type: 'object',
      required: ['updated'],
      properties: { updated: { type: 'integer', description: 'How many were not seen yet' } },
    },
    ...unauthorized,
  },
};
