import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from './index.js';
import { backupDatabase } from './backup.js';
import { runMigrations } from './migrate.js';
import { insertTestUser } from '../test-support.js';
import { createManualHandoff, getHandoff } from '../domain/handoffs.js';
import { RingTokenStore } from '../ring/token-store.js';

let directory: string | null = null;
let opened: ReturnType<typeof openDatabase> | null = null;
afterEach(() => {
  opened?.close();
  opened = null;
  if (directory) rmSync(directory, { recursive: true, force: true });
  directory = null;
});

describe('SQLite migrations and persistence', () => {
  it('applies migrations from empty and persists data after reopening the database', () => {
    directory = mkdtempSync(join(tmpdir(), 'doorway-relay-test-'));
    const path = join(directory, 'doorway.sqlite');
    opened = openDatabase(path);
    expect(runMigrations(opened)).toEqual([]);
    insertTestUser(opened);
    const created = createManualHandoff(opened, 'user-owner', {
      category: 'other', summary: 'Check the common entrance light', priority: 'normal', dueAt: null,
    });
    opened.close();

    opened = openDatabase(path);
    const reopenedDb = opened;
    expect(getHandoff(reopenedDb, created.id).summary).toBe('Check the common entrance light');
    expect((reopenedDb.prepare('SELECT COUNT(*) AS count FROM activity WHERE handoff_id = ?').get(created.id) as { count: number }).count).toBe(1);
    expect(() => reopenedDb.prepare('UPDATE handoffs SET source_event_id = NULL WHERE id = ?').run(created.id)).toThrow(/source events are immutable/);
    expect(() => reopenedDb.prepare("UPDATE handoffs SET status = 'assigned' WHERE id = ?").run(created.id)).toThrow(/status fields are inconsistent/);
    const activityId = (reopenedDb.prepare('SELECT id FROM activity WHERE handoff_id = ?').get(created.id) as { id: string }).id;
    expect(() => reopenedDb.prepare("UPDATE activity SET action = 'edited' WHERE id = ?").run(activityId)).toThrow(/append-only/);
    expect(() => reopenedDb.prepare('DELETE FROM activity WHERE id = ?').run(activityId)).toThrow(/append-only/);
    expect(getHandoff(reopenedDb, created.id).status).toBe('new');
  });

  it('rolls back a failing migration transactionally without partial schema changes or version record', () => {
    directory = mkdtempSync(join(tmpdir(), 'doorway-relay-mig-fail-'));
    const path = join(directory, 'doorway.sqlite');
    opened = openDatabase(path, false);
    const fsMigrations = mkdtempSync(join(directory, 'm-'));
    writeFileSync(join(fsMigrations, '001_good.sql'), 'CREATE TABLE sample_ok (id TEXT PRIMARY KEY);');
    writeFileSync(join(fsMigrations, '002_broken.sql'), 'CREATE TABLE should_rollback (id TEXT PRIMARY KEY); INSERT INTO nonexistent_table VALUES (1);');

    expect(() => runMigrations(opened!, fsMigrations)).toThrow();
    const versions = opened.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as Array<{ version: number }>;
    expect(versions).toEqual([{ version: 1 }]);
    const tables = opened.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('sample_ok', 'should_rollback') ORDER BY name")
      .all() as Array<{ name: string }>;
    expect(tables).toEqual([{ name: 'sample_ok' }]);
  });

  it('rejects duplicate numeric migration version prefixes before applying them', () => {
    directory = mkdtempSync(join(tmpdir(), 'doorway-relay-mig-dup-'));
    const path = join(directory, 'doorway.sqlite');
    const migrationsDir = mkdtempSync(join(directory, 'm-'));
    opened = openDatabase(path, false);
    writeFileSync(join(migrationsDir, '001_first.sql'), 'CREATE TABLE first_t (id TEXT PRIMARY KEY);');
    writeFileSync(join(migrationsDir, '001_duplicate.sql'), 'CREATE TABLE second_t (id TEXT PRIMARY KEY);');

    expect(() => runMigrations(opened!, migrationsDir)).toThrow(/Duplicate migration version 1/);
    const versions = opened.prepare('SELECT version FROM schema_migrations').all();
    expect(versions).toEqual([]);
  });

  it('persists webhook receipts, pending inbox events, encrypted Ring tokens, and sessions across reopen', () => {
    directory = mkdtempSync(join(tmpdir(), 'doorway-relay-restart-'));
    const path = join(directory, 'doorway.sqlite');
    const encryptionKey = 'b'.repeat(64);
    opened = openDatabase(path);
    insertTestUser(opened);
    opened.prepare(`INSERT INTO webhook_receipts (request_id, payload_sha256, provenance, received_at)
      VALUES ('req-restart-1', 'deadbeef', 'ring_simulated', '2026-10-20T12:00:00.000Z')`).run();
    opened.prepare(`INSERT INTO source_events
      (id, provenance, ring_event_type, external_event_id, request_id, device_id, occurred_at, received_at,
       summary, classification_status, classified_at, is_synthetic, created_at)
      VALUES ('evt-restart-1', 'ring_simulated', 'button_press', 'ext-restart-1', 'req-restart-1', 'sim-1',
       '2026-10-20T12:00:00.000Z', '2026-10-20T12:00:00.000Z', 'Button pressed.', 'pending', NULL, 0, '2026-10-20T12:00:00.000Z')`).run();
    opened.prepare(`INSERT INTO sessions (session_hash, user_id, csrf_token, created_at, expires_at)
      VALUES ('hash-restart-1', 'user-owner', 'csrf-restart-1', '2026-10-20T12:00:00.000Z', '2099-01-01T00:00:00.000Z')`).run();
    new RingTokenStore(opened, encryptionKey).saveUnclaimedPair({
      accessToken: 'restart-access-token',
      refreshToken: 'restart-refresh-token',
      expiresAt: '2099-01-01T00:00:00.000Z',
    }, 'ava1.ring.account.restart');
    opened.close();

    opened = openDatabase(path);
    expect(opened.prepare('SELECT request_id FROM webhook_receipts WHERE request_id = ?').get('req-restart-1')).toBeTruthy();
    expect(opened.prepare('SELECT classification_status FROM source_events WHERE id = ?').get('evt-restart-1'))
      .toEqual({ classification_status: 'pending' });
    expect(opened.prepare('SELECT user_id FROM sessions WHERE session_hash = ?').get('hash-restart-1'))
      .toEqual({ user_id: 'user-owner' });
    const rawTokenRow = opened.prepare('SELECT access_token_encrypted, refresh_token_encrypted FROM ring_tokens WHERE id = 1')
      .get() as { access_token_encrypted: string; refresh_token_encrypted: string };
    expect(rawTokenRow.access_token_encrypted).not.toContain('restart-access-token');
    expect(rawTokenRow.refresh_token_encrypted).not.toContain('restart-refresh-token');
    const decrypted = new RingTokenStore(opened, encryptionKey).getPair();
    expect(decrypted).toMatchObject({ accessToken: 'restart-access-token', refreshToken: 'restart-refresh-token' });
  });

  it('creates and verifies an online WAL-safe SQLite backup copy', async () => {
    directory = mkdtempSync(join(tmpdir(), 'doorway-relay-backup-'));
    const sourcePath = join(directory, 'doorway.sqlite');
    const backupPath = join(directory, 'backups', 'doorway-backup.sqlite');
    opened = openDatabase(sourcePath);
    insertTestUser(opened);
    const created = createManualHandoff(opened, 'user-owner', {
      category: 'delivery',
      summary: 'Verify WAL backup preserves live writes',
      priority: 'normal',
      dueAt: null,
    });

    const result = await backupDatabase(sourcePath, backupPath);
    expect(result.migrationCount).toBe(3);

    const restored = openDatabase(backupPath, false);
    try {
      expect(getHandoff(restored, created.id).summary).toBe('Verify WAL backup preserves live writes');
    } finally {
      restored.close();
    }

    await expect(backupDatabase(':memory:', backupPath)).rejects.toThrow('in-memory');
    await expect(backupDatabase(sourcePath, sourcePath)).rejects.toThrow('different from the source');
  });
});
