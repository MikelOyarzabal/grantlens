// Alerts: GET/POST /alerts, DELETE /alerts/{id} (task 2.2). The job that runs them is task 3.3.
import { FOREIGN_KEY_VIOLATION, requireUser, userNotFound } from '../current-user.js';
import { httpError } from '../errors.js';
import { createAlertSchema, deleteAlertSchema, listAlertsSchema } from '../schemas/alerts.js';

const COLUMNS = 'id, query_text, filters, frequency, last_sent_at, created_at';

export const LIST_ALERTS_SQL = `
SELECT ${COLUMNS} FROM alerts WHERE user_id = $1 ORDER BY created_at DESC`;

export const INSERT_ALERT_SQL = `
INSERT INTO alerts (user_id, query_text, filters, frequency) VALUES ($1, $2, $3, $4)
RETURNING ${COLUMNS}`;

export const DELETE_ALERT_SQL = 'DELETE FROM alerts WHERE user_id = $1 AND id = $2';

export default async function alertsRoutes(app, { db }) {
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

  app.delete('/alerts/:id', { schema: deleteAlertSchema }, async (request, reply) => {
    const { rowCount } = await db.query(DELETE_ALERT_SQL, [request.userId, request.params.id]);
    if (rowCount === 0) throw httpError(404, 'NOT_FOUND', 'No alert with that id');
    return reply.status(204).send();
  });
}
