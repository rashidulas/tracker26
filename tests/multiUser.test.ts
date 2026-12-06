/**
 * Several people, one database each (lib/auth/config.ts, lib/prisma.ts).
 *
 * The point of these tests: a request only ever reaches the database of the
 * person who signed in, and code with nobody signed in reaches none.
 */
import { afterEach, beforeEach, test, vi } from 'vitest';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { sealData } from 'iron-session';
import { NextRequest } from 'next/server';
import { readAuthConfig } from '../lib/auth/config';
import { encodePasswordHash, findUserByPassword } from '../lib/auth/password';
import { SESSION_COOKIE, createSessionToken, verifySessionToken } from '../lib/auth/token';

const SECRET = 'test-secret-test-secret-test-secret-1234';
const OWNER_DB = 'mongodb://localhost/tracker26';
const RAFI_DB = 'mongodb://localhost/tracker26_rafi';

const cookieJar = new Map<string, string>();
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (cookieJar.has(name) ? { name, value: cookieJar.get(name)! } : undefined),
    set: (name: string, value: string) => void cookieJar.set(name, value),
    delete: (name: string) => void cookieJar.delete(name),
  }),
  headers: async () => new Headers(),
}));

// A stand-in client that answers with the database it was created for.
vi.mock('@prisma/client', () => {
  class PrismaClient {
    url: string;
    transaction: { findMany: () => Promise<string> };
    constructor(options: { datasources: { db: { url: string } } }) {
      this.url = options.datasources.db.url;
      this.transaction = { findMany: async () => this.url };
    }
    async $transaction(fn: (tx: PrismaClient) => Promise<unknown>) {
      return fn(this);
    }
    async $disconnect() {}
  }
  return { PrismaClient, Prisma: { dmmf: { datamodel: { enums: [] } }, ModelName: {} } };
});

// The cron's work: records whose database it ran against.
const recurringRunsFor: string[] = [];
vi.mock('@/lib/recurring', () => ({
  runDueRecurring: async () => {
    const { prisma } = await import('../lib/prisma');
    recurringRunsFor.push(String(await prisma.transaction.findMany()));
    return { posted: 1, errors: [] };
  },
}));

function configureTwoPeople() {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('AUTH_SECRET', SECRET);
  vi.stubEnv('AUTH_PASSWORD_HASH', 'owner-hash');
  vi.stubEnv('DATABASE_URL', OWNER_DB);
  vi.stubEnv('EXTRA_USERS', 'rafi');
  vi.stubEnv('AUTH_PASSWORD_HASH_RAFI', 'rafi-hash');
  vi.stubEnv('DATABASE_URL_RAFI', RAFI_DB);
}

beforeEach(() => {
  cookieJar.clear();
  recurringRunsFor.length = 0;
});

afterEach(() => {
  vi.unstubAllEnvs();
});

// ==================== CONFIGURATION ====================

test('extra people come from EXTRA_USERS with their own hash and database', () => {
  const config = readAuthConfig({
    AUTH_SECRET: SECRET,
    AUTH_PASSWORD_HASH: 'h',
    EXTRA_USERS: ' Rafi , nadia,rafi, Bad-Id, owner, sam',
    AUTH_PASSWORD_HASH_RAFI: 'hr',
    DATABASE_URL_RAFI: RAFI_DB,
    AUTH_PASSWORD_HASH_NADIA: 'hn',
    DATABASE_URL_SAM: 'mongodb://localhost/sam',
  });
  assert.ok(config.configured);
  assert.deepEqual(config.users, [
    { id: 'owner', passwordHash: 'h' },
    { id: 'rafi', passwordHash: 'hr' },
  ]);
  assert.equal(config.problems.length, 4);
  assert.match(config.problems.join('\n'), /nadia cannot sign in: set DATABASE_URL_NADIA/);
  assert.match(config.problems.join('\n'), /sam cannot sign in: set AUTH_PASSWORD_HASH_SAM/);
  assert.match(config.problems.join('\n'), /"bad-id" in EXTRA_USERS is not a valid id/);
  assert.match(config.problems.join('\n'), /"owner" in EXTRA_USERS is not a valid id/);
});

test('sign-in finds the person by their password', async () => {
  const hash = (password: string) => encodePasswordHash(bcrypt.hashSync(password, 4));
  const users = [
    { id: 'owner', passwordHash: hash('owner-password') },
    { id: 'rafi', passwordHash: hash('rafi-password') },
  ];
  assert.equal((await findUserByPassword('owner-password', users))?.id, 'owner');
  assert.equal((await findUserByPassword('rafi-password', users))?.id, 'rafi');
  assert.equal(await findUserByPassword('wrong-password', users), null);
});

// ==================== SESSION ====================

test('the session token carries who signed in', async () => {
  const token = await createSessionToken(SECRET, { persist: true, userId: 'rafi' });
  assert.equal((await verifySessionToken(token, SECRET))?.u, 'rafi');
});

test('a session from before there were several people belongs to the owner', async () => {
  const now = Date.now();
  const legacy = await sealData(
    { v: 1, iat: now, exp: now + 60_000, persist: true },
    { password: SECRET, ttl: 60 }
  );
  assert.equal((await verifySessionToken(legacy, SECRET))?.u, 'owner');
});

test('a session for someone no longer configured is signed out', async () => {
  configureTwoPeople();
  const { getSessionState } = await import('../lib/auth/session');
  const { middleware } = await import('../middleware');
  const token = await createSessionToken(SECRET, { persist: true, userId: 'nadia' });

  cookieJar.set(SESSION_COOKIE, token);
  assert.deepEqual(await getSessionState(), { status: 'signed-out' });

  const headers = new Headers({ cookie: `${SESSION_COOKIE}=${token}` });
  const response = await middleware(new NextRequest('http://localhost:3000/accounts', { headers }));
  assert.equal(response.status, 307);

  const rafi = await createSessionToken(SECRET, { persist: true, userId: 'rafi' });
  cookieJar.set(SESSION_COOKIE, rafi);
  assert.deepEqual(await getSessionState(), { status: 'ok', userId: 'rafi' });
});

// ==================== DATABASE ROUTING ====================

test('each signed-in person reaches only their own database', async () => {
  configureTwoPeople();
  const { prisma } = await import('../lib/prisma');

  cookieJar.set(SESSION_COOKIE, await createSessionToken(SECRET, { persist: true, userId: 'owner' }));
  assert.equal(await prisma.transaction.findMany(), OWNER_DB);

  cookieJar.set(SESSION_COOKIE, await createSessionToken(SECRET, { persist: true, userId: 'rafi' }));
  assert.equal(await prisma.transaction.findMany(), RAFI_DB);
  // Interactive transactions get the same person's client.
  assert.equal(
    await prisma.$transaction(async (tx) => (tx as unknown as { url: string }).url),
    RAFI_DB
  );
});

test('with nobody signed in, a database call fails instead of guessing', async () => {
  configureTwoPeople();
  const { prisma } = await import('../lib/prisma');
  await assert.rejects(prisma.transaction.findMany(), /without a signed-in person/);
});

test('runAsUser picks the database regardless of the cookie', async () => {
  configureTwoPeople();
  const { prisma, runAsUser } = await import('../lib/prisma');
  cookieJar.set(SESSION_COOKIE, await createSessionToken(SECRET, { persist: true, userId: 'owner' }));
  assert.equal(await runAsUser('rafi', () => prisma.transaction.findMany()), RAFI_DB);
});

test('two people configured with the same database are refused', async () => {
  configureTwoPeople();
  vi.stubEnv('DATABASE_URL_RAFI', OWNER_DB);
  const { prisma, runAsUser } = await import('../lib/prisma');
  await assert.rejects(
    runAsUser('rafi', () => prisma.transaction.findMany()),
    /DATABASE_URL_RAFI is the same database as DATABASE_URL/
  );
});

// ==================== CRON ====================

test('the recurring cron runs once in each person’s database', async () => {
  configureTwoPeople();
  vi.stubEnv('CRON_SECRET', 'cron-secret-for-tests');
  const { POST } = await import('../app/api/recurring/run/route');
  const response = await POST(
    new NextRequest('http://localhost:3000/api/recurring/run', {
      method: 'POST',
      headers: { authorization: 'Bearer cron-secret-for-tests' },
    })
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { success: true, people: 2, failed: 0, posted: 2, errors: 0 });
  assert.deepEqual(recurringRunsFor, [OWNER_DB, RAFI_DB]);
});
