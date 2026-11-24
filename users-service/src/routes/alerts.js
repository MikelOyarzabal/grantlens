// Alerts (tasks 2.2 and 3.3): saved searches, their new grants (alert_matches) and
// "Comprobar ahora". The job that runs them is in ../alerts-job.js.
import { CheckInProgress, SearchUnavailable, checkAlerts } from '../alerts-job.js';
import { FOREIGN_KEY_VIOLATION, requireUser, userNotFound } from '../current-user.js';
import { httpError } from '../errors.js';
import {
  checkAlertsSchema,
  countMatchesSchema,
  createAlertSchema,
  deleteAlertSchema,
  listAlertsSchema,
  listMatchesSchema,
  markAllSeenSchema,
  updateAlertSchema,
  updateMatchSchema,
} from '../schemas/alerts.js';

const COLUMNS = 'id, query_text, filters, frequency, last_sent_at, last_checked_at, created_at';

export const LIST_ALERTS_SQL = `
SELECT ${COLUMNS} FROM alerts WHERE user_id = $1 ORDER BY created_at DESC`;

export const INSERT_ALERT_SQL = `
INSERT INTO alerts (user_id, query_text, filters, frequency) VALUES ($1, $2, $3, $4)
RETURNING ${COLUMNS}`;

export const UPDATE_ALERT_SQL = `
UPDATE alerts SET frequency = $3 WHERE user_id = $1 AND id = $2
RETURNING ${COLUMNS}`;

export const DELETE_ALERT_SQL = 'DELETE FROM alerts WHERE user_id = $1 AND id = $2';

// Each match with the text of its alert, newest first. $2: true = only the unseen ones.
export const LIST_MATCHES_SQL = `
SELECT m.id, m.alert_id, a.query_text, m.grant_id, m.title_snapshot, m.deadline_snapshot,
       m.matched_at, m.seen_at
FROM alert_matches m JOIN alerts a ON a.id = m.alert_id
WHERE a.user_id = $1 AND ($2::boolean IS NOT TRUE OR m.seen_at IS NULL)
ORDER BY m.matched_at DESC, m.score DESC
LIMIT 100`;

export const COUNT_UNSEEN_SQL = `
SELECT count(*)::int AS unseen
FROM alert_matches m JOIN alerts a ON a.id = m.alert_id
WHERE a.user_id = $1 AND m.seen_at IS NULL`;

// $3: true = seen now, false = unseen again.
export const UPDATE_MATCH_SQL = `
UPDATE alert_matches m SET seen_at = CASE WHEN $3 THEN now() ELSE NULL END
FROM alerts a
WHERE a.id = m.alert_id AND a.user_id = $1 AND m.id = $2
RETURNING m.id, m.alert_id, a.query_text, m.grant_id, m.title_snapshot, m.deadline_snapshot,
          m.matched_at, m.seen_at`;

export const MARK_ALL_SEEN_SQL = `
UPDATE alert_matches m SET seen_at = now()
FROM alerts a
WHERE a.id = m.alert_id AND a.user_id = $1 AND m.seen_at IS NULL`;

// `searchUrl`: search-service, for "Comprobar ahora". `fetchImpl`: replaced in the tests.
export default async function alertsRoutes(app, { db, searchUrl, fetchImpl }) {
  app.addHook('onRequest', requireUser);

  app.get('/alerts', { schema: listAlertsSchema }, async (request) => {
    const { rows } = await db.query(LIST_ALERTS_SQL, [request.userId]);
    return { alerts: rows };
  });

  app.post('/alerts', { schema: createAlertSchema }, async (request, reply) => {
    const { query_text, filters = {}, frequency = 'weekly' } = request.body;
    try {
      const { rows: [alert] } = await db.query(INSERT_ALERT_SQL, [
        request.userId, query_text.trim(), filters, frequency,
      ]); // prettier-ignore
      return reply.status(201).send(alert);
    } catch (err) {
      if (err.code === FOREIGN_KEY_VIOLATION) throw userNotFound();
      throw err;
    }
  });

  // Static paths first: /alerts/matches is not an alert id.
  app.get('/alerts/matches', { schema: listMatchesSchema }, async (request) => {
    const { rows } = await db.query(LIST_MATCHES_SQL, [request.userId, request.query.unseen === true]);
    return { matches: rows };
  });

  app.get('/alerts/matches/count', { schema: countMatchesSchema }, async (request) => {
    const { rows: [{ unseen }] } = await db.query(COUNT_UNSEEN_SQL, [request.userId]); // prettier-ignore
    return { unseen };
  });

  // "Marcar todas como vistas".
  app.post('/alerts/matches/seen', { schema: markAllSeenSchema }, async (request) => {
    const { rowCount } = await db.query(MARK_ALL_SEEN_SQL, [request.userId]);
    return { updated: rowCount };
  });

  app.patch('/alerts/matches/:id', { schema: updateMatchSchema }, async (request) => {
    const { rows: [match] } = await db.query(UPDATE_MATCH_SQL, [
      request.userId, request.params.id, request.body.seen,
    ]); // prettier-ignore
    if (!match) throw httpError(404, 'NOT_FOUND', 'No alert match with that id');
    return match;
  });

  // "Comprobar ahora" (demo): all the user's alerts, now, without waiting for the job.
  app.post('/alerts/check', { schema: checkAlertsSchema }, async (request) => {
    try {
      const { checked, newMatches } = await checkAlerts(db, {
        searchUrl, userId: request.userId, fetchImpl, log: request.log,
      }); // prettier-ignore
      return { checked, new_matches: newMatches };
    } catch (err) {
      if (err instanceof CheckInProgress) {
        throw httpError(409, 'CHECK_IN_PROGRESS', 'The alerts are being checked right now; try again in a minute');
      }
      if (err instanceof SearchUnavailable) {
        throw httpError(503, 'SERVICE_UNAVAILABLE', 'search-service is not available, try again later');
      }
      throw err;
    }
  });

  app.patch('/alerts/:id', { schema: updateAlertSchema }, async (request) => {
    const { rows: [alert] } = await db.query(UPDATE_ALERT_SQL, [
      request.userId, request.params.id, request.body.frequency,
    ]); // prettier-ignore
    if (!alert) throw httpError(404, 'NOT_FOUND', 'No alert with that id');
    return alert;
  });

  app.delete('/alerts/:id', { schema: deleteAlertSchema }, async (request, reply) => {
    const { rowCount } = await db.query(DELETE_ALERT_SQL, [request.userId, request.params.id]);
    if (rowCount === 0) throw httpError(404, 'NOT_FOUND', 'No alert with that id');
    return reply.status(204).send();
  });
}
