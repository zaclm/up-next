import 'server-only'
import postgres from 'postgres'
import { databaseUrl, isLocalDatabase } from './env'

type Sql = ReturnType<typeof postgres>
export type Tx = postgres.TransactionSql

const globalForDb = globalThis as unknown as { upNextSql?: Sql }

function connect(): Sql {
  // The database is reached over the internet: always encrypted, never falling back to plain
  // text. (The driver's own default is no encryption at all.) A stricter sslmode in
  // DATABASE_URL is kept.
  const strict = /[?&]sslmode=verify-/.test(databaseUrl())
  return postgres(databaseUrl(), {
    ...(isLocalDatabase() || strict ? {} : { ssl: 'require' as const }),
    // Works with Supabase's transaction pooler (port 6543), which can't use prepared statements.
    prepare: false,
    max: process.env.NODE_ENV === 'production' ? 3 : 5,
    idle_timeout: 20,
    connect_timeout: 10,
  })
}

export function db(): Sql {
  if (!globalForDb.upNextSql) globalForDb.upNextSql = connect()
  return globalForDb.upNextSql
}

/**
 * Runs queries as a signed-in player. Inside the transaction, auth.uid() returns this
 * player, exactly as it does for requests through Supabase, so the database functions
 * apply blind scoring and membership checks for them. A query that runs too long is stopped
 * (maxMs), so one slow request can't hold the few connections everyone shares.
 */
export async function asUser<T>(userId: string, fn: (tx: Tx) => Promise<T>, maxMs = 8000): Promise<T> {
  const claims = JSON.stringify({ sub: userId, role: 'authenticated' })
  return db().begin(async (tx) => {
    await tx`
      select set_config('request.jwt.claim.sub', ${userId}, true),
             set_config('request.jwt.claims', ${claims}, true),
             set_config('statement_timeout', ${String(maxMs)}, true),
             set_config('lock_timeout', '4000', true),
             set_config('idle_in_transaction_session_timeout', '15000', true)
    `
    return fn(tx)
  }) as Promise<T>
}

export function isPostgresError(e: unknown): e is postgres.PostgresError {
  // Not by its name: the library takes that from the class, and a production build shortens it.
  // Every error from Postgres carries a five-character code and a severity.
  if (typeof e !== 'object' || e === null) return false
  const { code, severity } = e as { code?: unknown; severity?: unknown }
  return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) && typeof severity === 'string'
}
