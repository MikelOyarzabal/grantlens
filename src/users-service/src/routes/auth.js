// POST /auth/register and POST /auth/login (task 2.1).
// users-service issues the JWT; the gateway checks it on every protected route (PLAN.md, rule 3).
import bcrypt from 'bcrypt';
import { httpError } from '../errors.js';
import { loginSchema, registerSchema } from '../schemas/auth.js';

// One statement, so the user and their empty profile are created together or not at all.
export const REGISTER_SQL = `
WITH new_user AS (
  INSERT INTO users (email, password_hash, name) VALUES ($1, $2, $3)
  RETURNING id, email, name, created_at
), new_profile AS (
  INSERT INTO profiles (user_id) SELECT id FROM new_user
)
SELECT id, email, name, created_at FROM new_user`;

export const FIND_USER_SQL = `
SELECT id, email, name, created_at, password_hash FROM users WHERE email = $1`;

const UNIQUE_VIOLATION = '23505'; // PostgreSQL error code

// The schema already rejects spaces (format: email), so only the case needs normalizing.
function normalizeEmail(email) {
  return email.toLowerCase();
}

export default async function authRoutes(app, { db, bcryptRounds = 12 }) {
  // Compared against when the email does not exist, so a wrong email takes as long as a
  // wrong password and the response time does not reveal which emails have an account.
  const dummyHash = await bcrypt.hash('not-a-real-password', bcryptRounds);

  function session(user) {
    const { id, email, name, created_at } = user;
    return { token: app.jwt.sign({ sub: id, email }), user: { id, email, name, created_at } };
  }

  app.post('/auth/register', { schema: registerSchema }, async (request, reply) => {
    const { password } = request.body;
    const email = normalizeEmail(request.body.email);
    const name = request.body.name.trim();
    const hash = await bcrypt.hash(password, bcryptRounds);

    let user;
    try {
      ({ rows: [user] } = await db.query(REGISTER_SQL, [email, hash, name]));
    } catch (err) {
      if (err.code === UNIQUE_VIOLATION) {
        throw httpError(409, 'EMAIL_TAKEN', 'There is already an account with that email');
      }
      throw err;
    }
    return reply.status(201).send(session(user));
  });

  app.post('/auth/login', { schema: loginSchema }, async (request) => {
    const { rows: [user] } = await db.query(FIND_USER_SQL, [normalizeEmail(request.body.email)]);
    const ok = await bcrypt.compare(request.body.password, user?.password_hash ?? dummyHash);
    if (!user || !ok) {
      throw httpError(401, 'INVALID_CREDENTIALS', 'Wrong email or password');
    }
    return session(user);
  });
}
