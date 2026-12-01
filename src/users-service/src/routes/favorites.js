// Saved grants ("Mis ayudas"): GET/POST /favorites, PATCH/DELETE /favorites/{id} (task 2.2).
// Every query filters by user_id, so a user can never read or change another user's rows.
import { FOREIGN_KEY_VIOLATION, requireUser, userNotFound } from '../current-user.js';
import { httpError, requireSomeField } from '../errors.js';
import {
  createFavoriteSchema,
  deleteFavoriteSchema,
  listFavoritesSchema,
  updateFavoriteSchema,
} from '../schemas/favorites.js';

const COLUMNS = 'id, grant_id, title_snapshot, deadline_snapshot, status, notes, saved_at';

export const LIST_FAVORITES_SQL = `
SELECT ${COLUMNS} FROM saved_grants WHERE user_id = $1
ORDER BY deadline_snapshot ASC NULLS LAST, saved_at DESC`;

export const INSERT_FAVORITE_SQL = `
INSERT INTO saved_grants (user_id, grant_id, title_snapshot, deadline_snapshot, status, notes)
VALUES ($1, $2, $3, $4, $5, $6)
RETURNING ${COLUMNS}`;

// $4 says whether `notes` was sent: notes can be cleared with null, status cannot.
export const UPDATE_FAVORITE_SQL = `
UPDATE saved_grants
SET status = coalesce($3, status), notes = CASE WHEN $4 THEN $5 ELSE notes END
WHERE user_id = $1 AND id = $2
RETURNING ${COLUMNS}`;

export const DELETE_FAVORITE_SQL = 'DELETE FROM saved_grants WHERE user_id = $1 AND id = $2';

const UNIQUE_VIOLATION = '23505';

function notFound() {
  return httpError(404, 'NOT_FOUND', 'No saved grant with that id');
}

export default async function favoritesRoutes(app, { db }) {
  app.addHook('onRequest', requireUser);

  app.get('/favorites', { schema: listFavoritesSchema }, async (request) => {
    const { rows } = await db.query(LIST_FAVORITES_SQL, [request.userId]);
    return { favorites: rows };
  });

  app.post('/favorites', { schema: createFavoriteSchema }, async (request, reply) => {
    const { grant_id, title_snapshot, deadline_snapshot = null, status = 'interested', notes = null } =
      request.body;
    try {
      const { rows: [favorite] } = await db.query(INSERT_FAVORITE_SQL, [
        request.userId, grant_id, title_snapshot.trim(), deadline_snapshot, status, notes,
      ]); // prettier-ignore
      return reply.status(201).send(favorite);
    } catch (err) {
      if (err.code === UNIQUE_VIOLATION) {
        throw httpError(409, 'ALREADY_SAVED', `Grant ${grant_id} is already saved`);
      }
      if (err.code === FOREIGN_KEY_VIOLATION) throw userNotFound();
      throw err;
    }
  });

  app.patch('/favorites/:id', { schema: updateFavoriteSchema }, async (request) => {
    requireSomeField(request.body);
    const { status = null } = request.body;
    const { rows: [favorite] } = await db.query(UPDATE_FAVORITE_SQL, [
      request.userId, request.params.id, status, 'notes' in request.body, request.body.notes ?? null,
    ]); // prettier-ignore
    if (!favorite) throw notFound();
    return favorite;
  });

  app.delete('/favorites/:id', { schema: deleteFavoriteSchema }, async (request, reply) => {
    const { rowCount } = await db.query(DELETE_FAVORITE_SQL, [request.userId, request.params.id]);
    if (rowCount === 0) throw notFound();
    return reply.status(204).send();
  });
}
