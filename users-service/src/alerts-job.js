// Alerts job (task 3.3): runs each due alert against search-service (POST /internal/match) and
// keeps the new grants in alert_matches, once per alert and grant.
//
// When: a check every 15 minutes, the first one shortly after start-up. Each check runs the
// alerts that are due (daily: last checked 24 h ago or more; weekly: 7 days). This is the same
// pattern as the ingestion worker: no job at a fixed hour that is lost while the laptop sleeps
// (Docker's virtual machine is suspended and its timers stop); a check that runs as soon as the
// machine is awake again does the work that is due.
//
// Never twice at once: a PostgreSQL advisory lock (also between the timer and "Comprobar ahora",
// POST /alerts/check) and, inside the process, a flag.

export const CHECK_EVERY_MS = 15 * 60 * 1000;
export const FIRST_CHECK_DELAY_MS = 60 * 1000; // let search-service load its model first
export const ALERTS_LOCK_ID = 3301; // any number; the ingestion worker uses its own in grants-db
// The first check of a new alert also reports the grants of the week before it was created, so
// a new alert (and the demo) has something to show.
export const FIRST_LOOKBACK = "7 days";
export const MATCH_LIMIT = 20;

const ALERT_COLUMNS = `id, user_id, query_text, filters, last_checked_at,
  COALESCE(last_checked_at, created_at - interval '${FIRST_LOOKBACK}') AS since`;

export const DUE_ALERTS_SQL = `
SELECT ${ALERT_COLUMNS} FROM alerts
WHERE last_checked_at IS NULL
   OR (frequency = 'daily' AND last_checked_at <= now() - interval '1 day')
   OR (frequency = 'weekly' AND last_checked_at <= now() - interval '7 days')
ORDER BY last_checked_at NULLS FIRST`;

export const USER_ALERTS_SQL = `SELECT ${ALERT_COLUMNS} FROM alerts WHERE user_id = $1 ORDER BY created_at`;

// matched_at = start of the check: the matches of one check share it, and the list orders them
// by score within it.
export const INSERT_MATCH_SQL = `
INSERT INTO alert_matches (alert_id, grant_id, title_snapshot, deadline_snapshot, score, matched_at)
VALUES ($1, $2, $3, $4, $5, $6)
ON CONFLICT (alert_id, grant_id) DO NOTHING
RETURNING id`;

// $2: when this check started, read before calling search-service, so a grant loaded while the
// check runs is not skipped by the next one.
export const MARK_CHECKED_SQL = `
UPDATE alerts SET last_checked_at = $2, last_sent_at = CASE WHEN $3 THEN now() ELSE last_sent_at END
WHERE id = $1`;

export const NOW_SQL = 'SELECT now() AS now';
export const LOCK_SQL = 'SELECT pg_try_advisory_lock($1) AS locked';
export const UNLOCK_SQL = 'SELECT pg_advisory_unlock($1)';

export class SearchUnavailable extends Error {}
export class CheckInProgress extends Error {}

// POST /internal/match of search-service.
export async function fetchMatches(searchUrl, alert, { fetchImpl = fetch } = {}) {
  let res;
  try {
    res = await fetchImpl(`${searchUrl}/internal/match`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        query_text: alert.query_text,
        filters: alert.filters ?? {},
        since: new Date(alert.since).toISOString(),
        limit: MATCH_LIMIT,
      }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    throw new SearchUnavailable(`search-service not reachable: ${err.message}`);
  }
  if (res.status >= 500) throw new SearchUnavailable(`search-service answered ${res.status}`);
  if (!res.ok) throw new Error(`search-service answered ${res.status}: ${await res.text()}`);
  return (await res.json()).matches;
}

// One check: the due alerts (or, with userId, all the alerts of that user: "Comprobar ahora").
// Returns { checked, newMatches }. Throws CheckInProgress if another check holds the lock, and
// SearchUnavailable if search-service is down (the alerts not checked stay due).
export async function checkAlerts(db, { searchUrl, userId = null, fetchImpl, log = console } = {}) {
  const client = await db.connect(); // an advisory lock belongs to one connection
  try {
    const { rows: [{ locked }] } = await client.query(LOCK_SQL, [ALERTS_LOCK_ID]); // prettier-ignore
    if (!locked) throw new CheckInProgress('An alert check is already running');
    try {
      const { rows: alerts } = userId
        ? await client.query(USER_ALERTS_SQL, [userId])
        : await client.query(DUE_ALERTS_SQL);
      let newMatches = 0;
      let checked = 0;
      for (const alert of alerts) {
        const { rows: [{ now: startedAt }] } = await client.query(NOW_SQL); // prettier-ignore
        let matches;
        try {
          matches = await fetchMatches(searchUrl, alert, { fetchImpl });
        } catch (err) {
          if (err instanceof SearchUnavailable) throw err; // stop: the rest stay due
          log.warn?.(`Alert ${alert.id} failed: ${err.message}`);
          continue;
        }
        let added = 0;
        for (const m of matches) {
          const { rows } = await client.query(INSERT_MATCH_SQL, [
            alert.id, m.bdns_code, m.title, m.deadline ?? null, m.score, startedAt,
          ]); // prettier-ignore
          added += rows.length;
        }
        await client.query(MARK_CHECKED_SQL, [alert.id, startedAt, added > 0]);
        newMatches += added;
        checked += 1;
      }
      return { checked, newMatches };
    } finally {
      await client.query(UNLOCK_SQL, [ALERTS_LOCK_ID]);
    }
  } finally {
    client.release();
  }
}

// The timer: a check at start-up (after a short delay) and then every 15 minutes.
export function startAlertsScheduler(db, { searchUrl, log = console, every = CHECK_EVERY_MS, firstAfter = FIRST_CHECK_DELAY_MS } = {}) {
  let running = false;
  const run = async () => {
    if (running) return; // the previous check is still going
    running = true;
    try {
      const { checked, newMatches } = await checkAlerts(db, { searchUrl, log });
      if (checked > 0) log.info(`Alerts: ${checked} checked, ${newMatches} new matches`);
    } catch (err) {
      if (err instanceof CheckInProgress) log.info('Alerts: a check is already running');
      else log.warn(`Alerts check failed, retried in 15 minutes: ${err.message}`);
    } finally {
      running = false;
    }
  };
  const first = setTimeout(run, firstAfter);
  const timer = setInterval(run, every);
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
