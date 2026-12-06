/**
 * The database, one per person.
 *
 * Each person who can sign in (lib/auth/config.ts) has their own database:
 * the owner's is DATABASE_URL, everyone else's DATABASE_URL_<ID>. `prisma`
 * looks the same as a single PrismaClient, but every call is sent to the
 * database of whoever the call is for:
 *
 *   - inside runAsUser(id, fn): that person (cron runs, the health check);
 *   - otherwise the signed-in person of the current request (session cookie).
 *
 * With neither, the call throws rather than guess: no request ever reads
 * another person's data, or the owner's by default.
 *
 * Node only. Interactive transactions work as before (the callback gets the
 * person's client); array-form `$transaction([...])` is not supported.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { Prisma, PrismaClient } from '@prisma/client'
import { activeUserIds, databaseUrlVar } from '@/lib/auth/config'
import { getSessionUserId } from '@/lib/auth/session'

const globalForPrisma = globalThis as unknown as {
  prismaClients?: Map<string, PrismaClient>
  prismaFingerprint?: string
}

/** Changes when the generated client shape changes (models / enums). */
function clientFingerprint() {
  const enums =
    Prisma.dmmf?.datamodel?.enums
      ?.map((e) => `${e.name}:${e.values.map((v) => v.name).join(',')}`)
      .join('|') ?? ''
  const models = Object.keys(Prisma.ModelName ?? {}).sort().join(',')
  return `${models}::${enums}`
}

/** One client per database URL, reused across requests (and dev reloads). */
function clientCache(): Map<string, PrismaClient> {
  const fingerprint = clientFingerprint()
  if (globalForPrisma.prismaClients && globalForPrisma.prismaFingerprint !== fingerprint) {
    for (const client of globalForPrisma.prismaClients.values()) {
      void client.$disconnect().catch(() => {})
    }
    globalForPrisma.prismaClients = undefined
  }
  globalForPrisma.prismaClients ??= new Map()
  globalForPrisma.prismaFingerprint = fingerprint
  return globalForPrisma.prismaClients
}

/**
 * The database URL for a person. Throws if it is missing, or if it is the
 * same database as someone else's: two people must never share data.
 */
export function databaseUrlFor(userId: string, env: Record<string, string | undefined> = process.env): string {
  const url = (env[databaseUrlVar(userId)] ?? '').trim()
  if (!url) throw new Error(`${databaseUrlVar(userId)} is not set`)
  for (const other of activeUserIds(env)) {
    if (other === userId) continue
    if ((env[databaseUrlVar(other)] ?? '').trim() === url) {
      throw new Error(`${databaseUrlVar(userId)} is the same database as ${databaseUrlVar(other)}`)
    }
  }
  return url
}

function clientFor(userId: string): PrismaClient {
  const url = databaseUrlFor(userId)
  const cache = clientCache()
  let client = cache.get(url)
  if (!client) {
    client = new PrismaClient({
      datasources: { db: { url } },
      log: process.env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error'],
    })
    cache.set(url, client)
  }
  return client
}

const userScope = new AsyncLocalStorage<string>()

/** Run `fn` with every `prisma` call going to this person's database. */
export function runAsUser<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  return userScope.run(userId, fn)
}

async function currentClient(): Promise<PrismaClient> {
  const userId = userScope.getStore() ?? (await getSessionUserId())
  if (!userId) {
    throw new Error('Database call without a signed-in person (use runAsUser outside a request)')
  }
  return clientFor(userId)
}

type AnyFn = (...args: unknown[]) => unknown

const modelProxies = new Map<string, unknown>()

/** `prisma.<model>`: each method resolves the person's client, then calls it. */
function modelProxy(model: string) {
  let proxy = modelProxies.get(model)
  if (!proxy) {
    proxy = new Proxy(
      {},
      {
        get(_target, method) {
          if (typeof method !== 'string' || method === 'then') return undefined
          return async (...args: unknown[]) => {
            const client = (await currentClient()) as unknown as Record<string, Record<string, AnyFn>>
            return client[model][method](...args)
          }
        },
      }
    )
    modelProxies.set(model, proxy)
  }
  return proxy
}

export const prisma = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    // `then`: so `await prisma` or returning it from an async function is harmless.
    if (typeof prop !== 'string' || prop === 'then') return undefined
    if (prop.startsWith('$')) {
      return async (...args: unknown[]) => {
        const client = (await currentClient()) as unknown as Record<string, AnyFn>
        return client[prop](...args)
      }
    }
    return modelProxy(prop)
  },
})

/**
 * Run `fn` once per person, each inside runAsUser. For work with no signed-in
 * person (cron runs). One person's failure does not stop the others.
 */
export async function forEachUser<T>(
  fn: (userId: string) => Promise<T>
): Promise<Array<{ userId: string; ok: true; result: T } | { userId: string; ok: false; error: unknown }>> {
  const results = []
  for (const userId of activeUserIds()) {
    try {
      results.push({ userId, ok: true as const, result: await runAsUser(userId, () => fn(userId)) })
    } catch (error) {
      results.push({ userId, ok: false as const, error })
    }
  }
  return results
}
