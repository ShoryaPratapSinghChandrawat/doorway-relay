import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import Database from 'better-sqlite3';

export interface BackupResult {
  sourcePath: string;
  destinationPath: string;
  migrationCount: number;
}

export async function backupDatabase(source: string, destination: string): Promise<BackupResult> {
  if (!source || source === ':memory:') {
    throw new Error('Cannot create a file backup from an in-memory database.');
  }
  if (!destination || destination === ':memory:') {
    throw new Error('Backup destination must be a file path.');
  }
  const sourcePath = resolve(process.cwd(), source);
  const destinationPath = resolve(process.cwd(), destination);
  if (sourcePath === destinationPath) {
    throw new Error('Backup destination must be different from the source SQLite path.');
  }
  if (!existsSync(sourcePath)) {
    throw new Error(`Source SQLite database does not exist: ${sourcePath}`);
  }
  mkdirSync(dirname(destinationPath), { recursive: true });
  const tempPath = `${destinationPath}.tmp-${process.pid}-${Date.now()}`;

  const sourceDb = new Database(sourcePath, { readonly: true, fileMustExist: true });
  try {
    sourceDb.pragma('busy_timeout = 5000');
    await sourceDb.backup(tempPath);
  } catch (error) {
    rmSync(tempPath, { force: true });
    throw error;
  } finally {
    sourceDb.close();
  }

  let migrationCount = 0;
  const verifyDb = new Database(tempPath, { readonly: true, fileMustExist: true });
  try {
    const integrity = verifyDb.pragma('integrity_check') as Array<{ integrity_check?: string }>;
    if (integrity.length !== 1 || integrity[0]?.integrity_check !== 'ok') {
      throw new Error('SQLite backup failed PRAGMA integrity_check.');
    }
    const fkViolations = verifyDb.pragma('foreign_key_check') as unknown[];
    if (fkViolations.length !== 0) {
      throw new Error(`SQLite backup failed PRAGMA foreign_key_check (${fkViolations.length} violations).`);
    }
    const hasMigrationsTable = verifyDb
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'")
      .get();
    if (hasMigrationsTable) {
      const row = verifyDb.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get() as { count: number };
      migrationCount = row.count;
    }
  } catch (error) {
    rmSync(tempPath, { force: true });
    throw error;
  } finally {
    verifyDb.close();
  }

  renameSync(tempPath, destinationPath);
  return { sourcePath, destinationPath, migrationCount };
}
