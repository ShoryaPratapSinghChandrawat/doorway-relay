import { isAbsolute } from 'node:path';
import { z } from 'zod';

const nullableText = z.string().trim().optional().transform((value) => value || null);
const blankToUndefined = (value: unknown): unknown => (typeof value === 'string' && value.trim() === '' ? undefined : value);
const OFFICIAL_RING_API_ORIGIN = 'https://api.amazonvision.com';
const OFFICIAL_RING_OAUTH_ORIGIN = 'https://oauth.ring.com';
const PUBLIC_HOSTNAME_PATTERN = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const HEX_SECRET_HINT = 'Generate 64-hex (32-byte) keys with: node -p "require(\'node:crypto\').randomBytes(32).toString(\'hex\')"';

function validateRingBaseOrigin(url: URL, variable: string): string {
  if (url.protocol !== 'https:') throw new Error(`${variable} must use HTTPS.`);
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`${variable} must be an HTTPS origin without credentials, path, query, or fragment.`);
  }
  return url.origin;
}

const environmentSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.preprocess(blankToUndefined, z.string().trim().min(1).default('127.0.0.1')),
  PORT: z.preprocess(blankToUndefined, z.coerce.number().int().min(1).max(65_535).default(3001)),
  TRUST_PROXY: z.preprocess(blankToUndefined, z.coerce.number().int().min(0).max(5).default(0)),
  WEB_ORIGIN: z.preprocess(blankToUndefined, z.url().optional()),
  RAILWAY_PUBLIC_DOMAIN: nullableText,
  SESSION_SECRET: z.string().min(32),
  TOKEN_ENCRYPTION_KEY: nullableText,
  DATABASE_PATH: z.preprocess(blankToUndefined, z.string().trim().min(1).default('./data/doorway-relay.sqlite')),
  DEMO_EMAIL: z.preprocess(blankToUndefined, z.email().default('demo@doorway.local')),
  DEMO_PASSWORD: nullableText,
  RING_SIMULATOR_HMAC_KEY: nullableText,
  RING_CLIENT_ID: nullableText,
  RING_CLIENT_SECRET: nullableText,
  RING_HMAC_SIGNING_KEY: nullableText,
  RING_EVENT_SOURCE: z.preprocess(blankToUndefined, z.enum(['ring_live', 'ring_playground']).optional()),
  RING_API_BASE_URL: z.preprocess(blankToUndefined, z.url().default('https://api.amazonvision.com')),
  RING_OAUTH_BASE_URL: z.preprocess(blankToUndefined, z.url().default('https://oauth.ring.com')),
  RING_TOKEN_URL: nullableText,
  RING_OAUTH_CONTRACT_VERIFIED: z.preprocess(blankToUndefined, z.enum(['true', 'false']).default('true')).transform((value) => value === 'true'),
  RING_TOKEN_EXCHANGE_ROUTE_ENABLED: z.preprocess(blankToUndefined, z.enum(['true', 'false']).default('false')).transform((value) => value === 'true'),
  RING_ACCESS_TOKEN: nullableText,
  RING_HISTORY_DEVICE_ID: nullableText,
  RING_HISTORY_POLLING_ENABLED: z.preprocess(blankToUndefined, z.enum(['true', 'false']).default('false')).transform((value) => value === 'true'),
  RING_POLL_INTERVAL_SECONDS: z.preprocess(blankToUndefined, z.coerce.number().int().min(10).max(86_400).default(60)),
  STALL_THRESHOLD_HOURS: z.preprocess(blankToUndefined, z.coerce.number().int().min(1).max(24 * 30).default(24)),
});

export type AppConfig = {
  nodeEnv: 'development' | 'test' | 'production';
  host: string;
  port: number;
  trustProxy: number;
  webOrigin: string;
  sessionSecret: string;
  tokenEncryptionKey: string | null;
  databasePath: string;
  demoEmail: string;
  demoPassword: string | null;
  simulatorHmacKey: string | null;
  ringClientId: string | null;
  ringClientSecret: string | null;
  ringHmacSigningKey: string | null;
  ringEventSource: 'ring_live' | 'ring_playground' | null;
  ringApiBaseUrl: string;
  ringOauthBaseUrl: string;
  ringTokenUrl: string;
  ringOAuthContractVerified: boolean;
  ringTokenExchangeRouteEnabled: boolean;
  ringAccessToken: string | null;
  ringHistoryDeviceId: string | null;
  ringHistoryPollingEnabled: boolean;
  ringPollIntervalSeconds: number;
  stallThresholdHours: number;
};

export function parseConfig(input: NodeJS.ProcessEnv | Record<string, string | undefined>): AppConfig {
  const parsed = environmentSchema.safeParse(input);
  if (!parsed.success) {
    const issueNames = [...new Set(parsed.error.issues.map((issue) => issue.path.join('.')))].join(', ');
    const hint = parsed.error.issues.some((issue) => issue.path[0] === 'SESSION_SECRET')
      ? ` ${HEX_SECRET_HINT}`
      : '';
    throw new Error(`Invalid environment configuration (${issueNames}). Check your server environment variables or ignored .env file.${hint}`);
  }

  const env = parsed.data;
  const ringSourceConfigured = Boolean(
    env.RING_ACCESS_TOKEN || env.RING_CLIENT_ID || env.RING_CLIENT_SECRET || env.RING_HMAC_SIGNING_KEY || env.RING_HISTORY_DEVICE_ID || env.RING_HISTORY_POLLING_ENABLED,
  );
  if (ringSourceConfigured && !env.RING_EVENT_SOURCE) {
    throw new Error('Set RING_EVENT_SOURCE explicitly to ring_live or ring_playground when configuring Ring credentials or device history.');
  }
  if (env.RING_HISTORY_POLLING_ENABLED && env.RING_EVENT_SOURCE !== 'ring_live') {
    throw new Error('RING_HISTORY_POLLING_ENABLED is available only for ring_live; Playground history stays off pending probe review.');
  }
  let resolvedWebOrigin = env.WEB_ORIGIN;
  if (!resolvedWebOrigin) {
    if (env.RAILWAY_PUBLIC_DOMAIN) {
      if (!PUBLIC_HOSTNAME_PATTERN.test(env.RAILWAY_PUBLIC_DOMAIN)) {
        throw new Error('RAILWAY_PUBLIC_DOMAIN is not a valid hostname. Set WEB_ORIGIN explicitly to your bare HTTPS origin.');
      }
      resolvedWebOrigin = `https://${env.RAILWAY_PUBLIC_DOMAIN.toLowerCase()}`;
    } else {
      resolvedWebOrigin = 'http://localhost:5173';
    }
  }
  const webOriginUrl = new URL(resolvedWebOrigin);
  const ringApiUrl = new URL(env.RING_API_BASE_URL);
  const ringOauthUrl = new URL(env.RING_OAUTH_BASE_URL);
  const ringApiBaseUrl = validateRingBaseOrigin(ringApiUrl, 'RING_API_BASE_URL');
  const ringOauthBaseUrl = validateRingBaseOrigin(ringOauthUrl, 'RING_OAUTH_BASE_URL');
  const ringTokenUrl = new URL(env.RING_TOKEN_URL ?? `${ringOauthBaseUrl}/oauth/token`);
  if (ringTokenUrl.protocol !== 'https:' || ringTokenUrl.username || ringTokenUrl.password || ringTokenUrl.search || ringTokenUrl.hash) {
    throw new Error('RING_TOKEN_URL must be an HTTPS URL without credentials, query, or fragment.');
  }
  if (ringTokenUrl.origin !== ringOauthBaseUrl) {
    throw new Error('RING_TOKEN_URL must use the same HTTPS origin as RING_OAUTH_BASE_URL.');
  }
  if (webOriginUrl.protocol !== 'http:' && webOriginUrl.protocol !== 'https:') {
    throw new Error('WEB_ORIGIN must use HTTP or HTTPS.');
  }
  if (webOriginUrl.username || webOriginUrl.password || webOriginUrl.pathname !== '/' || webOriginUrl.search || webOriginUrl.hash) {
    throw new Error('WEB_ORIGIN must be an origin without credentials, path, query, or fragment.');
  }
  if (env.NODE_ENV === 'production') {
    const productionErrors: string[] = [];
    if (env.RING_SIMULATOR_HMAC_KEY) {
      productionErrors.push('Do not enable the local webhook simulator key in production.');
    }
    if (webOriginUrl.protocol !== 'https:') {
      productionErrors.push('WEB_ORIGIN must use HTTPS in production (set WEB_ORIGIN=https://<your-domain> or generate a Railway public domain).');
    }
    if (ringApiBaseUrl !== OFFICIAL_RING_API_ORIGIN) {
      productionErrors.push('Production RING_API_BASE_URL must use the documented official Ring API origin.');
    }
    if (ringOauthBaseUrl !== OFFICIAL_RING_OAUTH_ORIGIN || ringTokenUrl.origin !== OFFICIAL_RING_OAUTH_ORIGIN) {
      productionErrors.push('Production Ring OAuth URLs must use the documented official Ring OAuth origin.');
    }
    if (!/^[a-f0-9]{64}$/i.test(env.SESSION_SECRET)) {
      productionErrors.push('SESSION_SECRET must be 64 hexadecimal characters (32 bytes) in production.');
    }
    if (env.DATABASE_PATH === ':memory:' || !isAbsolute(env.DATABASE_PATH)) {
      productionErrors.push('DATABASE_PATH must be an absolute path on persistent storage in production (for example /data/doorway-relay.sqlite).');
    }
    if (env.RING_TOKEN_EXCHANGE_ROUTE_ENABLED) {
      productionErrors.push('RING_TOKEN_EXCHANGE_ROUTE_ENABLED must remain false in production until Ring confirms the inbound contract.');
    }
    if (!env.TOKEN_ENCRYPTION_KEY || !/^[a-f0-9]{64}$/i.test(env.TOKEN_ENCRYPTION_KEY) || /replace|placeholder/i.test(env.TOKEN_ENCRYPTION_KEY)) {
      productionErrors.push('TOKEN_ENCRYPTION_KEY must be configured as 64 hexadecimal characters (32 bytes) in production.');
    }
    if (productionErrors.length > 0) {
      const needsKeyHint = productionErrors.some((message) => message.includes('64 hexadecimal'));
      throw new Error(
        `Invalid production environment configuration:\n- ${productionErrors.join('\n- ')}${needsKeyHint ? `\n${HEX_SECRET_HINT}` : ''}`,
      );
    }
  }
  if (/replace|placeholder/i.test(env.SESSION_SECRET)) {
    throw new Error('SESSION_SECRET is a placeholder. Set a random value in the ignored .env file.');
  }
  if (env.TOKEN_ENCRYPTION_KEY && !/^[a-f0-9]{64}$/i.test(env.TOKEN_ENCRYPTION_KEY)) {
    throw new Error('TOKEN_ENCRYPTION_KEY must be exactly 64 hexadecimal characters (32 bytes).');
  }
  if (env.RING_SIMULATOR_HMAC_KEY && /replace|placeholder|change/i.test(env.RING_SIMULATOR_HMAC_KEY)) {
    throw new Error('RING_SIMULATOR_HMAC_KEY is a placeholder. Set a random local-only value in the ignored .env file.');
  }
  if (env.RING_SIMULATOR_HMAC_KEY && env.RING_HMAC_SIGNING_KEY && env.RING_SIMULATOR_HMAC_KEY === env.RING_HMAC_SIGNING_KEY) {
    throw new Error('The simulator HMAC key must be different from the Ring HMAC signing key.');
  }

  return {
    nodeEnv: env.NODE_ENV,
    host: env.HOST,
    port: env.PORT,
    trustProxy: env.TRUST_PROXY,
    webOrigin: webOriginUrl.origin,
    sessionSecret: env.SESSION_SECRET,
    tokenEncryptionKey: env.TOKEN_ENCRYPTION_KEY,
    databasePath: env.DATABASE_PATH,
    demoEmail: env.DEMO_EMAIL.toLowerCase(),
    demoPassword: env.DEMO_PASSWORD,
    simulatorHmacKey: env.RING_SIMULATOR_HMAC_KEY,
    ringClientId: env.RING_CLIENT_ID,
    ringClientSecret: env.RING_CLIENT_SECRET,
    ringHmacSigningKey: env.RING_HMAC_SIGNING_KEY,
    ringEventSource: env.RING_EVENT_SOURCE ?? null,
    ringApiBaseUrl,
    ringOauthBaseUrl,
    ringTokenUrl: ringTokenUrl.href,
    ringOAuthContractVerified: env.RING_OAUTH_CONTRACT_VERIFIED,
    ringTokenExchangeRouteEnabled: env.RING_TOKEN_EXCHANGE_ROUTE_ENABLED,
    ringAccessToken: env.RING_ACCESS_TOKEN,
    ringHistoryDeviceId: env.RING_HISTORY_DEVICE_ID,
    ringHistoryPollingEnabled: env.RING_HISTORY_POLLING_ENABLED,
    ringPollIntervalSeconds: env.RING_POLL_INTERVAL_SECONDS,
    stallThresholdHours: env.STALL_THRESHOLD_HOURS,
  };
}
