import { describe, it, expect } from 'vitest';
import { pendingMigrations } from '../src/migrate.js';

describe('pendingMigrations', () => {
  it('returns only new .sql files, in filename order', () => {
    const files = ['002_alerts.sql', 'README.md', '001_init.sql', '003_more.sql'];
    const applied = new Set(['001_init.sql']);

    expect(pendingMigrations(files, applied)).toEqual(['002_alerts.sql', '003_more.sql']);
  });

  it('returns nothing when everything is applied', () => {
    expect(pendingMigrations(['001_init.sql'], new Set(['001_init.sql']))).toEqual([]);
  });
});
