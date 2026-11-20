// GET /me and PATCH /me: the logged-in user and their profile (task 2.2).
import { requireUser, userNotFound } from '../current-user.js';
import { requireSomeField } from '../errors.js';
import { getMeSchema, patchMeSchema } from '../schemas/me.js';

export const ME_SQL = `
SELECT u.id, u.email, u.name, u.created_at,
       p.region, p.beneficiary_type, p.age_range,
       coalesce(p.interests, '{}') AS interests, coalesce(p.language, 'es') AS language
FROM users u LEFT JOIN profiles p ON p.user_id = u.id
WHERE u.id = $1`;

// Writes the whole row: PATCH merges the changes into the current values first.
// The profile is upserted in case the user was created without one.
export const UPDATE_ME_SQL = `
WITH updated_user AS (UPDATE users SET name = $2 WHERE id = $1)
INSERT INTO profiles (user_id, region, beneficiary_type, age_range, interests, language)
VALUES ($1, $3, $4, $5, $6, $7)
ON CONFLICT (user_id) DO UPDATE SET
  region = EXCLUDED.region, beneficiary_type = EXCLUDED.beneficiary_type,
  age_range = EXCLUDED.age_range, interests = EXCLUDED.interests, language = EXCLUDED.language`;

function toMe(row) {
  const { id, email, name, created_at, region, beneficiary_type, age_range, interests, language } = row;
  return { id, email, name, created_at, profile: { region, beneficiary_type, age_range, interests, language } };
}

export default async function meRoutes(app, { db }) {
  app.addHook('onRequest', requireUser);

  async function loadMe(userId) {
    const { rows: [row] } = await db.query(ME_SQL, [userId]);
    if (!row) throw userNotFound();
    return toMe(row);
  }

  app.get('/me', { schema: getMeSchema }, async (request) => loadMe(request.userId));

  app.patch('/me', { schema: patchMeSchema }, async (request) => {
    requireSomeField(request.body);
    const current = await loadMe(request.userId);
    const { name = current.name, ...changes } = request.body;
    const profile = { ...current.profile, ...changes };
    await db.query(UPDATE_ME_SQL, [
      request.userId, name.trim(), profile.region, profile.beneficiary_type,
      profile.age_range, profile.interests, profile.language,
    ]); // prettier-ignore
    return { ...current, name: name.trim(), profile };
  });
}
