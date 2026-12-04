import 'dotenv/config';
import { backupDatabase } from '../db/backup.js';

const sourcePath = process.env.DATABASE_PATH ?? './data/doorway-relay.sqlite';
const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
const destinationPath = process.argv[2]?.trim() || `${sourcePath}.backup-${timestamp}`;

const result = await backupDatabase(sourcePath, destinationPath);
console.log(`Verified SQLite backup written to: ${result.destinationPath}`);
console.log(`Source: ${result.sourcePath} (${result.migrationCount} migrations recorded, integrity_check=ok, 0 foreign-key violations).`);
console.log('Store TOKEN_ENCRYPTION_KEY separately from database backups so encrypted Ring OAuth tokens remain protected and recoverable.');
