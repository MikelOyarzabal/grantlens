// In-memory stand-in for users-db. It answers exactly the SQL statements the routes export,
// with the same behaviour as PostgreSQL for what the tests check (unique and foreign keys,
// filtering by user, ordering).
import { randomUUID } from 'node:crypto';
import {
  DUE_ALERTS_SQL,
  INSERT_MATCH_SQL,
  LOCK_SQL,
  MARK_CHECKED_SQL,
  NOW_SQL,
  UNLOCK_SQL,
  USER_ALERTS_SQL,
} from '../src/alerts-job.js';
import {
  COUNT_UNSEEN_SQL,
  DELETE_ALERT_SQL,
  INSERT_ALERT_SQL,
  LIST_ALERTS_SQL,
  LIST_MATCHES_SQL,
  MARK_ALL_SEEN_SQL,
  UPDATE_ALERT_SQL,
  UPDATE_MATCH_SQL,
} from '../src/routes/alerts.js';
import {
  DELETE_FAVORITE_SQL,
  INSERT_FAVORITE_SQL,
  LIST_FAVORITES_SQL,
  UPDATE_FAVORITE_SQL,
} from '../src/routes/favorites.js';
import { ME_SQL, UPDATE_ME_SQL } from '../src/routes/me.js';

export const ANE = '11111111-1111-4111-8111-111111111111';
export const DAY = 24 * 60 * 60 * 1000;
export const JON = '22222222-2222-4222-8222-222222222222';

function dbError(code) {
  return Object.assign(new Error(`database error ${code}`), { code });
}

export class FakeDb {
  constructor() {
    const created_at = new Date('2026-11-20T10:00:00Z');
    this.users = [
      { id: ANE, email: 'ane@example.com', name: 'Ane', created_at },
      { id: JON, email: 'jon@example.com', name: 'Jon', created_at },
    ];
    this.profiles = [{ user_id: ANE, region: null, beneficiary_type: null, age_range: null, interests: [], language: 'es' }];
    this.favorites = [];
    this.alerts = [];
    this.matches = [];
    this.locked = false; // the advisory lock of the alerts job
    this.clock = Date.parse('2026-11-20T11:00:00Z');
  }

  // pool.connect(): the same fake, as a client that can be released.
  async connect() {
    return { query: (sql, params) => this.query(sql, params), release: () => {} };
  }

  // Moves the clock, to make alerts due.
  advance(ms) {
    this.clock += ms;
  }

  alertForJob(a) {
    const since = a.last_checked_at ?? new Date(a.created_at.getTime() - 7 * DAY);
    return { id: a.id, user_id: a.user_id, query_text: a.query_text, filters: a.filters, last_checked_at: a.last_checked_at, since };
  }

  publicMatch(m) {
    const alert = this.alerts.find((a) => a.id === m.alert_id);
    const { score: _, ...row } = m;
    return { ...row, query_text: alert.query_text };
  }

  userMatches(userId) {
    const ids = new Set(this.alerts.filter((a) => a.user_id === userId).map((a) => a.id));
    return this.matches.filter((m) => ids.has(m.alert_id));
  }

  now() {
    this.clock += 1000; // every insert one second later, so orderings are predictable
    return new Date(this.clock);
  }

  checkUser(userId) {
    if (!this.users.some((u) => u.id === userId)) throw dbError('23503');
  }

  async query(sql, params) {
    switch (sql) {
      case ME_SQL: {
        const user = this.users.find((u) => u.id === params[0]);
        if (!user) return { rows: [] };
        const profile = this.profiles.find((p) => p.user_id === user.id) ?? { interests: [], language: 'es' };
        const { user_id: _, ...fields } = profile;
        return { rows: [{ region: null, beneficiary_type: null, age_range: null, ...user, ...fields }] };
      }
      case UPDATE_ME_SQL: {
        const [user_id, name, region, beneficiary_type, age_range, interests, language] = params;
        this.users.find((u) => u.id === user_id).name = name;
        this.profiles = this.profiles.filter((p) => p.user_id !== user_id);
        this.profiles.push({ user_id, region, beneficiary_type, age_range, interests, language });
        return { rows: [] };
      }
      case LIST_FAVORITES_SQL: {
        const rows = this.favorites.filter((f) => f.user_id === params[0]);
        rows.sort((a, b) => {
          if (a.deadline_snapshot !== b.deadline_snapshot) {
            if (!a.deadline_snapshot) return 1; // NULLS LAST
            if (!b.deadline_snapshot) return -1;
            return a.deadline_snapshot < b.deadline_snapshot ? -1 : 1;
          }
          return b.saved_at - a.saved_at;
        });
        return { rows: rows.map(publicFavorite) };
      }
      case INSERT_FAVORITE_SQL: {
        const [user_id, grant_id, title_snapshot, deadline_snapshot, status, notes] = params;
        this.checkUser(user_id);
        if (this.favorites.some((f) => f.user_id === user_id && f.grant_id === grant_id)) throw dbError('23505');
        const row = { id: randomUUID(), user_id, grant_id, title_snapshot, deadline_snapshot, status, notes, saved_at: this.now() };
        this.favorites.push(row);
        return { rows: [publicFavorite(row)] };
      }
      case UPDATE_FAVORITE_SQL: {
        const [user_id, id, status, notesSent, notes] = params;
        const row = this.favorites.find((f) => f.user_id === user_id && f.id === id);
        if (!row) return { rows: [] };
        row.status = status ?? row.status;
        if (notesSent) row.notes = notes;
        return { rows: [publicFavorite(row)] };
      }
      case DELETE_FAVORITE_SQL:
        return this.delete('favorites', params);
      case LIST_ALERTS_SQL: {
        const rows = this.alerts.filter((a) => a.user_id === params[0]).sort((a, b) => b.created_at - a.created_at);
        return { rows: rows.map(publicAlert) };
      }
      case INSERT_ALERT_SQL: {
        const [user_id, query_text, filters, frequency] = params;
        this.checkUser(user_id);
        const row = { id: randomUUID(), user_id, query_text, filters, frequency, last_sent_at: null, last_checked_at: null, created_at: this.now() };
        this.alerts.push(row);
        return { rows: [publicAlert(row)] };
      }
      case DELETE_ALERT_SQL: {
        const result = this.delete('alerts', params);
        const ids = new Set(this.alerts.map((a) => a.id));
        this.matches = this.matches.filter((m) => ids.has(m.alert_id)); // ON DELETE CASCADE
        return result;
      }
      case UPDATE_ALERT_SQL: {
        const [user_id, id, frequency] = params;
        const row = this.alerts.find((a) => a.user_id === user_id && a.id === id);
        if (!row) return { rows: [] };
        row.frequency = frequency;
        return { rows: [publicAlert(row)] };
      }
      case LIST_MATCHES_SQL: {
        const [user_id, onlyUnseen] = params;
        const rows = this.userMatches(user_id)
          .filter((m) => !onlyUnseen || m.seen_at === null)
          .sort((a, b) => b.matched_at - a.matched_at || b.score - a.score);
        return { rows: rows.map((m) => this.publicMatch(m)) };
      }
      case MARK_ALL_SEEN_SQL: {
        const unseen = this.userMatches(params[0]).filter((m) => m.seen_at === null);
        for (const m of unseen) m.seen_at = this.now();
        return { rowCount: unseen.length, rows: [] };
      }
      case COUNT_UNSEEN_SQL:
        return { rows: [{ unseen: this.userMatches(params[0]).filter((m) => m.seen_at === null).length }] };
      case UPDATE_MATCH_SQL: {
        const [user_id, id, seen] = params;
        const row = this.userMatches(user_id).find((m) => m.id === id);
        if (!row) return { rows: [] };
        row.seen_at = seen ? this.now() : null;
        return { rows: [this.publicMatch(row)] };
      }
      // ---------- the alerts job ----------
      case LOCK_SQL: {
        const locked = !this.locked;
        this.locked = true;
        return { rows: [{ locked }] };
      }
      case UNLOCK_SQL:
        this.locked = false;
        return { rows: [] };
      case NOW_SQL:
        return { rows: [{ now: new Date(this.clock) }] };
      case DUE_ALERTS_SQL: {
        const age = (a) => this.clock - a.last_checked_at.getTime();
        const due = this.alerts.filter(
          (a) =>
            a.last_checked_at === null ||
            (a.frequency === 'daily' && age(a) >= DAY) ||
            (a.frequency === 'weekly' && age(a) >= 7 * DAY),
        );
        return { rows: due.map((a) => this.alertForJob(a)) };
      }
      case USER_ALERTS_SQL:
        return { rows: this.alerts.filter((a) => a.user_id === params[0]).map((a) => this.alertForJob(a)) };
      case INSERT_MATCH_SQL: {
        const [alert_id, grant_id, title_snapshot, deadline_snapshot, score, matched_at] = params;
        if (this.matches.some((m) => m.alert_id === alert_id && m.grant_id === grant_id)) return { rows: [] };
        const row = { id: randomUUID(), alert_id, grant_id, title_snapshot, deadline_snapshot, score, matched_at, seen_at: null };
        this.matches.push(row);
        return { rows: [{ id: row.id }] };
      }
      case MARK_CHECKED_SQL: {
        const [id, startedAt, found] = params;
        const row = this.alerts.find((a) => a.id === id);
        row.last_checked_at = startedAt;
        if (found) row.last_sent_at = new Date(this.clock);
        return { rows: [] };
      }
      default:
        throw new Error(`Unexpected SQL: ${sql}`);
    }
  }

  delete(table, [user_id, id]) {
    const before = this[table].length;
    this[table] = this[table].filter((r) => !(r.user_id === user_id && r.id === id));
    return { rowCount: before - this[table].length, rows: [] };
  }
}

function publicFavorite({ user_id: _, ...row }) {
  return row;
}

function publicAlert({ user_id: _, ...row }) {
  return row;
}
