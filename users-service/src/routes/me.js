// GET /me and PATCH /me: the logged-in user and their profile (task 2.2), and
// GET /me/recommendations: grants for the profile, from search-service ("Convocatorias para ti").
import { requireUser, userNotFound } from '../current-user.js';
import { httpError, requireSomeField } from '../errors.js';
import { INTERESTS } from '../schemas/common.js';
import { getMeSchema, getRecommendationsSchema, patchMeSchema } from '../schemas/me.js';

export const RECOMMENDATIONS_LIMIT = 5;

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

// POST /internal/recommend of search-service. Only the profile fields it needs: never the name or
// the email. A 503 if search-service does not answer.
export async function fetchRecommendations(searchUrl, profile, interests, { fetchImpl = fetch } = {}) {
  let res = null;
  try {
    res = await fetchImpl(`${searchUrl}/internal/recommend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        interests,
        region: profile.region,
        beneficiary: profile.beneficiary_type,
        age_range: profile.age_range,
        limit: RECOMMENDATIONS_LIMIT,
      }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    // not reachable: answered below
  }
  if (!res || res.status >= 500) {
    throw httpError(503, 'SERVICE_UNAVAILABLE', 'search-service is not available, try again later');
  }
  if (!res.ok) throw new Error(`search-service answered ${res.status}: ${await res.text()}`);
  return res.json();
}

// `searchUrl`: search-service. `fetchImpl`: replaced in the tests.
export default async function meRoutes(app, { db, searchUrl, fetchImpl }) {
  app.addHook('onRequest', requireUser);

  async function loadMe(userId) {
    const { rows: [row] } = await db.query(ME_SQL, [userId]);
    if (!row) throw userNotFound();
    return toMe(row);
  }

  app.get('/me', { schema: getMeSchema }, async (request) => loadMe(request.userId));

  app.get('/me/recommendations', { schema: getRecommendationsSchema }, async (request) => {
    const { profile } = await loadMe(request.userId);
    const nationalOnly = !profile.region;
    // Interests saved before the fixed list (free text) are ignored.
    const interests = profile.interests.filter((i) => INTERESTS.includes(i));
    if (interests.length === 0) {
      return { status: 'empty_profile', national_only: nationalOnly, recommendations: [] };
    }
    const { recommendations } = await fetchRecommendations(searchUrl, profile, interests, { fetchImpl });
    return {
      status: recommendations.length ? 'ok' : 'no_clear_results',
      national_only: nationalOnly,
      recommendations,
    };
  });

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
