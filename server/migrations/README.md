# SQLite migrations

Migration filenames must start with a monotonically increasing integer and end in `.sql` (`^\d+_[a-z0-9_-]+\.sql$`). `server/src/db/migrate.ts` validates that no two files share the same numeric version prefix, then applies each unapplied file once inside a SQLite transaction and records its version in `schema_migrations`. **Do not edit an already released migration; add a new file.**

## Released migrations

- `001_initial.sql` creates the users/sessions, source events, handoffs, append-only activity, webhook receipts, Ring token, and integration-state tables.
- `002_handoff_invariants.sql` makes source-event linkage immutable and guards status/owner/acknowledgement/resolution invariants even if a future caller bypasses the domain service.
- `003_ring_token_claim_state.sql` records the Ring account associated with an exchanged token pair and whether the partner account has claimed it.

## Rollback, backup, and recovery semantics

- **Forward-only migrations:** There are no automated down-migrations. Each migration runs inside a SQLite transaction, so if a migration fails with a SQL error, SQLite rolls back that file cleanly and leaves previously applied versions and `schema_migrations` intact.
- **Duplicate version protection:** If two `.sql` files share a numeric prefix, `runMigrations()` throws before executing any pending migration.
- **Single-process topology:** SQLite is opened with `foreign_keys = ON`, `journal_mode = WAL`, and `busy_timeout = 5000`. Run migrations only from a single process on a local filesystem (never concurrently across multiple hosts or shared network filesystems).
- **Backup before migrating:** Because WAL mode splits uncommitted/recent writes across `doorway-relay.sqlite`, `doorway-relay.sqlite-wal`, and `doorway-relay.sqlite-shm`, run `npm run db:backup -- <dest>` (or `npm run db:backup:prod -- <dest>` in production), which uses SQLite's online backup API and validates `PRAGMA integrity_check` and `PRAGMA foreign_key_check` before moving the backup file into place. Alternatively, stop the API server before copying the database and its `-wal`/`-shm` sidecars together.
- **Restore & key safety:** To recover from an unwanted schema change, stop the API process, restore the pre-migration SQLite backup (removing stale `-wal`/`-shm` sidecars from the failed state), and restart the matching application version. Keep `TOKEN_ENCRYPTION_KEY` backed up separately; without it, encrypted rows in `ring_tokens` cannot be decrypted. Scheduled off-host backup retention remains the operator's responsibility.

SQLite is the only application database.
