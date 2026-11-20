// In-memory stand-in for users-db. It answers exactly the SQL statements the routes export,
// with the same behaviour as PostgreSQL for what the tests check (unique and foreign keys,
// filtering by user, ordering).
import { randomUUID } from 'node:crypto';
import { DELETE_ALERT_SQL, INSERT_ALERT_SQL, LIST_ALERTS_SQL } from '../src/routes/alerts.js';
import {
  DELETE_FAVORITE_SQL,
  INSERT_FAVORITE_SQL,
  LIST_FAVORITES_SQL,
  UPDATE_FAVORITE_SQL,
} from '../src/routes/favorites.js';
import { ME_SQL, UPDATE_ME_SQL } from '../src/routes/me.js';

export const ANE = '11111111-1111-4111-8111-111111111111';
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
    this.clock = Date.parse('2026-11-20T11:00:00Z');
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
        const row = { id: randomUUID(), user_id, query_text, filters, frequency, last_sent_at: null, created_at: this.now() };
        this.alerts.push(row);
        return { rows: [publicAlert(row)] };
      }
      case DELETE_ALERT_SQL:
        return this.delete('alerts', params);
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
