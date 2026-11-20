// JSON Schemas of the /auth routes. Fastify validates requests and serializes responses with
// them, and @fastify/swagger turns them into the OpenAPI spec.
import { errorResponse } from '../errors.js';

const email = { type: 'string', format: 'email', maxLength: 254, examples: ['ane@example.com'] };

const user = {
  type: 'object',
  required: ['id', 'email', 'name', 'created_at'],
  properties: {
    id: { type: 'string', format: 'uuid' },
    email: { type: 'string' },
    name: { type: 'string' },
    created_at: { type: 'string', format: 'date-time' },
  },
};

const session = {
  type: 'object',
  required: ['token', 'user'],
  properties: {
    token: {
      type: 'string',
      description: 'JWT to send as `Authorization: Bearer <token>`. Its `sub` is the user id',
    },
    user,
  },
};

export const registerSchema = {
  tags: ['auth'],
  summary: 'Create an account',
  description:
    'Creates the user (with an empty profile) and logs them in. The email is stored in lower case.',
  body: {
    type: 'object',
    required: ['email', 'password', 'name'],
    properties: {
      email,
      // bcrypt only uses the first 72 bytes of a password, so longer ones are rejected.
      password: { type: 'string', minLength: 8, maxLength: 72 },
      name: { type: 'string', minLength: 1, maxLength: 100, pattern: '\\S' },
    },
  },
  response: {
    201: { description: 'Account created', ...session },
    409: { description: 'There is already an account with that email', ...errorResponse },
    422: { description: 'Invalid body', ...errorResponse },
  },
};

export const loginSchema = {
  tags: ['auth'],
  summary: 'Log in',
  description: 'Checks the email and password and returns a JWT.',
  body: {
    type: 'object',
    required: ['email', 'password'],
    properties: {
      email,
      password: { type: 'string', minLength: 1, maxLength: 72 },
    },
  },
  response: {
    200: { description: 'Logged in', ...session },
    401: { description: 'Wrong email or password', ...errorResponse },
    422: { description: 'Invalid body', ...errorResponse },
  },
};
