import 'dotenv/config';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseConfig, type AppConfig } from './config.js';
import { openDatabase } from './db/index.js';
import { createApp } from './app.js';
import { RingTokenStore } from './ring/token-store.js';
import { RingOAuthService } from './ring/oauth.js';
import { RingTokenManager } from './ring/token-manager.js';
import { RingPartnerClient } from './ring/client.js';
import { RingHistoryPoller } from './ring/poller.js';
import { ingestHistoryPayload } from './ring/history.js';
import { recordRingApiSuccess } from './ring/health.js';

let config: AppConfig;
try {
  config = parseConfig(process.env);
} catch (error) {
  const message = error instanceof Error ? error.message : 'Invalid environment configuration.';
  console.error(`[doorway-relay] Startup configuration error:\n${message}`);
  process.exit(1);
}

const db = openDatabase(config.databasePath);

function pruneExpiredSessions(): void {
  try {
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString());
  } catch {
    // Best-effort cleanup; active session reads also filter by expires_at > now.
  }
}
pruneExpiredSessions();

const clientDistDir = fileURLToPath(new URL('../../dist', import.meta.url));
const serveStaticClient = existsSync(join(clientDistDir, 'index.html'));
const app = createApp({
  db,
  config,
  ...(serveStaticClient ? { staticDir: clientDistDir } : {}),
});

const server = app.listen(config.port, config.host, () => {
  console.log(`Doorway Relay listening on ${config.host}:${config.port} (${config.nodeEnv})`);
  console.log(`Trusted origin: ${config.webOrigin} | Trust proxy hops: ${config.trustProxy} | Static SPA: ${serveStaticClient ? 'enabled (dist/)' : 'disabled (API only)'}`);
  console.log('Ring status remains not connected until an authenticated Ring API call or verified Ring-signed webhook is recorded.');
});

const tokenStore = new RingTokenStore(db, config.tokenEncryptionKey);
const oauth = new RingOAuthService(config, tokenStore);
const tokenManager = new RingTokenManager(config, tokenStore, oauth);
const ringClient = new RingPartnerClient(config.ringApiBaseUrl, tokenManager, {
  onSuccess: (path) => {
    const kind = path === '/v1/users/me' ? 'user_profile'
      : path === '/v1/devices' ? 'devices'
        : path.startsWith('/v1/history/devices/') ? 'event_history' : 'app_integration';
    recordRingApiSuccess(db, kind);
  },
});

const refreshTimer = setInterval(() => {
  void oauth.refreshIfDue().catch(() => undefined);
}, 60_000);
refreshTimer.unref();

const sessionCleanupTimer = setInterval(pruneExpiredSessions, 60 * 60_000);
sessionCleanupTimer.unref();

let historyPoller: RingHistoryPoller | null = null;
if (config.ringHistoryPollingEnabled && config.ringEventSource === 'ring_live' && config.ringHistoryDeviceId && (config.ringAccessToken || tokenStore.getPair())) {
  historyPoller = new RingHistoryPoller({
    deviceId: config.ringHistoryDeviceId,
    intervalMs: config.ringPollIntervalSeconds * 1000,
    client: ringClient,
    onHistory: (payload) => { ingestHistoryPayload(db, payload); },
  });
  historyPoller.start();
}

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}; shutting down Doorway Relay...`);
  historyPoller?.stop();
  clearInterval(refreshTimer);
  clearInterval(sessionCleanupTimer);
  const forceExitTimer = setTimeout(() => {
    console.error('Shutdown timed out after 10s; forcing exit.');
    try { db.close(); } catch { /* ignore */ }
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();
  const serverClosed = new Promise<void>((resolve) => server.close(() => resolve()));
  server.closeIdleConnections?.();
  void Promise.allSettled([serverClosed, app.closePlaygroundWhepSessions()]).then(() => {
    clearTimeout(forceExitTimer);
    db.close();
    process.exit(0);
  });
}
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));
