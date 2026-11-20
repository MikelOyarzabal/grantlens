import { errorResponse } from '../errors.js';
import { idParam, nullable, userHeader } from './common.js';

export const STATUSES = ['interested', 'applying', 'applied', 'discarded'];

const status = { type: 'string', enum: STATUSES, description: 'Where the user is with this grant' };
const notes = nullable('string', { maxLength: 2000 });

const favorite = {
  type: 'object',
  required: ['id', 'grant_id', 'title_snapshot', 'deadline_snapshot', 'status', 'notes', 'saved_at'],
  properties: {
    id: { type: 'string', format: 'uuid' },
    grant_id: { type: 'string', description: 'BDNS code of the grant (search-service)' },
    title_snapshot: { type: 'string', description: 'Title when it was saved' },
    deadline_snapshot: nullable('string', { format: 'date', description: 'Deadline when it was saved' }),
    status,
    notes,
    saved_at: { type: 'string', format: 'date-time' },
  },
};

const unauthorized = { 401: { description: 'No X-User-Id header', ...errorResponse } };
const notFound = { 404: { description: 'No saved grant with that id for this user', ...errorResponse } };
const invalid = { 422: { description: 'Invalid body or id', ...errorResponse } };

export const listFavoritesSchema = {
  tags: ['favorites'],
  summary: 'Saved grants',
  description: 'Closest deadline first; grants without a deadline date at the end.',
  headers: userHeader,
  response: {
    200: { type: 'object', required: ['favorites'], properties: { favorites: { type: 'array', items: favorite } } },
    ...unauthorized,
  },
};

export const createFavoriteSchema = {
  tags: ['favorites'],
  summary: 'Save a grant',
  description:
    'The client sends the title and deadline it shows, which are kept as a copy: the list ' +
    'still works if the grant later disappears from grants-db.',
  headers: userHeader,
  body: {
    type: 'object',
    required: ['grant_id', 'title_snapshot'],
    properties: {
      grant_id: { type: 'string', pattern: '^\\d{1,10}$', examples: ['939853'] },
      title_snapshot: { type: 'string', minLength: 1, maxLength: 1000 },
      deadline_snapshot: nullable('string', { format: 'date' }),
      status,
      notes,
    },
  },
  response: {
    201: favorite,
    ...unauthorized,
    409: { description: 'This grant is already saved', ...errorResponse },
    ...invalid,
  },
};

export const updateFavoriteSchema = {
  tags: ['favorites'],
  summary: 'Change the status or the notes of a saved grant',
  headers: userHeader,
  params: idParam,
  body: {
    type: 'object',
    minProperties: 1,
    additionalProperties: false,
    properties: { status, notes },
  },
  response: { 200: favorite, ...unauthorized, ...notFound, ...invalid },
};

export const deleteFavoriteSchema = {
  tags: ['favorites'],
  summary: 'Remove a saved grant',
  headers: userHeader,
  params: idParam,
  response: { 204: { description: 'Removed', type: 'null' }, ...unauthorized, ...notFound, ...invalid },
};
