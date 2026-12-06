/**
 * Login configuration, read from the environment.
 *
 * Two variables, both required:
 *   AUTH_PASSWORD_HASH  the owner's password, hashed by `npm run auth:hash`
 *   AUTH_SECRET         at least 32 characters; signs and encrypts the session cookie
 *
 * More people, each with their own password and their own database:
 *   EXTRA_USERS                 comma-separated ids, e.g. "rafi,nadia"
 *   AUTH_PASSWORD_HASH_<ID>     that person's password (`npm run auth:hash -- <id>`)
 *   DATABASE_URL_<ID>           that person's database
 * The owner keeps AUTH_PASSWORD_HASH and DATABASE_URL. A person whose
 * variables are incomplete cannot sign in; everyone else is unaffected.
 *
 * When either required variable is missing the app never fails open in
 * production: every protected request gets a "login is not configured"
 * response that names the missing variables (lib/auth/gate.ts). In
 * development the app stays usable and shows a warning banner (app/layout.tsx).
 *
 * No Node-only imports here: middleware.ts (Edge runtime) uses this file.
 */

export const PASSWORD_HASH_VAR = 'AUTH_PASSWORD_HASH';
export const SECRET_VAR = 'AUTH_SECRET';
export const EXTRA_USERS_VAR = 'EXTRA_USERS';
export const DATABASE_URL_VAR = 'DATABASE_URL';
/** The person configured by AUTH_PASSWORD_HASH and DATABASE_URL. */
export const OWNER_ID = 'owner';
const USER_ID = /^[a-z][a-z0-9_]{0,31}$/;
/** iron-session refuses shorter passwords. */
export const MIN_SECRET_LENGTH = 32;

export type AuthUser = { id: string; passwordHash: string };

export type AuthConfig =
  | {
      configured: true;
      secret: string;
      /** Everyone who can sign in, the owner first. */
      users: AuthUser[];
      /** Extra people left out because their variables are wrong or incomplete. */
      problems: string[];
    }
  | { configured: false; missing: string[] };

type Env = Record<string, string | undefined>;

export function readAuthConfig(env: Env = process.env): AuthConfig {
  const passwordHash = (env[PASSWORD_HASH_VAR] ?? '').trim();
  const secret = (env[SECRET_VAR] ?? '').trim();
  const missing: string[] = [];
  if (!passwordHash) missing.push(PASSWORD_HASH_VAR);
  if (!secret) missing.push(SECRET_VAR);
  else if (secret.length < MIN_SECRET_LENGTH) {
    missing.push(`${SECRET_VAR} (must be at least ${MIN_SECRET_LENGTH} characters)`);
  }
  if (missing.length > 0) return { configured: false, missing };
  const extra = readExtraUsers(env);
  return {
    configured: true,
    secret,
    users: [{ id: OWNER_ID, passwordHash }, ...extra.users],
    problems: extra.problems,
  };
}

/** `rafi` -> `RAFI`, for the per-person variable names. */
export function userEnvSuffix(id: string): string {
  return id.toUpperCase();
}

export function passwordHashVar(id: string): string {
  return id === OWNER_ID ? PASSWORD_HASH_VAR : `${PASSWORD_HASH_VAR}_${userEnvSuffix(id)}`;
}

export function databaseUrlVar(id: string): string {
  return id === OWNER_ID ? DATABASE_URL_VAR : `${DATABASE_URL_VAR}_${userEnvSuffix(id)}`;
}

function readExtraUsers(env: Env): { users: AuthUser[]; problems: string[] } {
  const users: AuthUser[] = [];
  const problems: string[] = [];
  const ids = (env[EXTRA_USERS_VAR] ?? '')
    .split(',')
    .map((id) => id.trim().toLowerCase())
    .filter(Boolean);
  for (const id of ids) {
    if (!USER_ID.test(id) || id === OWNER_ID) {
      problems.push(`"${id}" in ${EXTRA_USERS_VAR} is not a valid id (lowercase letters, digits, _)`);
      continue;
    }
    if (users.some((u) => u.id === id)) continue;
    const passwordHash = (env[passwordHashVar(id)] ?? '').trim();
    const missing = [passwordHashVar(id), databaseUrlVar(id)].filter((name) => !(env[name] ?? '').trim());
    if (missing.length > 0) {
      problems.push(`${id} cannot sign in: set ${missing.join(' and ')}`);
      continue;
    }
    users.push({ id, passwordHash });
  }
  return { users, problems };
}

/** The configured person with this id, if any. */
export function findUser(config: AuthConfig, id: string): AuthUser | undefined {
  return config.configured ? config.users.find((u) => u.id === id) : undefined;
}

/**
 * Whose databases exist: everyone who can sign in, or just the owner while
 * the login is not configured (development).
 */
export function activeUserIds(env: Env = process.env): string[] {
  const config = readAuthConfig(env);
  return config.configured ? config.users.map((u) => u.id) : [OWNER_ID];
}

export function isProduction(env: Env = process.env): boolean {
  return env.NODE_ENV === 'production';
}

export function notConfiguredMessage(missing: string[]): string {
  return `Login is not configured. Set ${missing.join(' and ')} in the environment (see the README, "Login"), then restart or redeploy.`;
}
