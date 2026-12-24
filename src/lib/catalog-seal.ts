import { createHmac, timingSafeEqual } from 'node:crypto'

// Games are shared by everyone in Up Next, so what a search result says about a game (its
// Steam and IGDB numbers, name, cover) must come from the catalogs, not from the browser that
// sends it back. Each result carries a seal over those facts; adding a game checks it. Without
// a valid seal only the typed name is used, like any game added by hand.

export type CatalogFacts = {
  game_id: number | null
  igdb_id: number | null
  steam_appid: number | null
  title: string
  cover_url: string | null
  cover_fallback: string | null
  genres: string[]
  release_year: number | null
}

function mac(key: Buffer, f: CatalogFacts) {
  const facts = [f.game_id, f.igdb_id, f.steam_appid, f.title, f.cover_url, f.cover_fallback, f.genres, f.release_year]
  return createHmac('sha256', key).update(JSON.stringify(facts)).digest()
}

export function seal(key: Buffer, facts: CatalogFacts): string {
  return mac(key, facts).toString('base64url')
}

export function sealed(key: Buffer, facts: CatalogFacts, value: unknown): boolean {
  if (typeof value !== 'string' || value.length > 100) return false
  const given = Buffer.from(value, 'base64url')
  const real = mac(key, facts)
  return given.length === real.length && timingSafeEqual(given, real)
}
