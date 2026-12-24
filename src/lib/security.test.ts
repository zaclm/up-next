import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { safePath, unlinked } from './format.ts'
import { allowedCover } from './pictures.ts'
import { burst } from './burst.ts'
import { seal, sealed, type CatalogFacts } from './catalog-seal.ts'
import { pace } from './pace.ts'
import { en } from '../i18n/messages/en.ts'

test('"next" only ever leads somewhere on this site', () => {
  for (const ok of ['/', '/lists/abc?tab=scores', '/join/ABCD-2345', '/account#email', '/library?q=a%20b']) assert.equal(safePath(ok), ok)
  const bad = [
    '//evil.example', '/\\evil.example', '\\/evil.example', 'https://evil.example', 'javascript:alert(1)', '', null, undefined, 5,
    '/\t/evil.example', '/\n/evil.example', '/\r\n/evil.example', '/ /evil.example', '/.//evil.example', '/a/..//evil.example',
    '/\u0000/evil.example', '/' + 'a'.repeat(600),
  ]
  for (const v of bad) {
    const path = safePath(v)
    assert.equal(path, '/', JSON.stringify(v))
    assert.equal(new URL(path, 'https://up-next.example').host, 'up-next.example')
  }
})

test('names in emails can’t become links', () => {
  const dot = '\u2060'
  assert.equal(unlinked('Agar.io'), `Agar.${dot}io`)
  assert.equal(unlinked('https://evil.example/x'), `https:${dot}/${dot}/${dot}evil.${dot}example/${dot}x`)
  assert.equal(unlinked('me@evil.example'), `me@${dot}evil.${dot}example`)
  assert.equal(unlinked('Squad\r\nBcc: x'), 'Squad Bcc: x', 'no line breaks reach the subject')
  assert.equal(unlinked('Dr. Who'), 'Dr. Who')
})

test('covers only come from the game catalogs', () => {
  assert.ok(allowedCover('https://images.igdb.com/igdb/image/upload/t_cover_big/co1.jpg'))
  assert.ok(allowedCover('https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1/a.jpg?t=1'))
  assert.ok(allowedCover('/dev-covers/raft.svg'))
  for (const bad of [
    'https://evil.example/a.jpg', 'https://images.igdb.com.evil.example/a.jpg', 'https://images.igdb.com@evil.example/a.jpg',
    'https://user@images.igdb.com/a.jpg', 'http://images.igdb.com/a.jpg', '//evil.example/a.jpg', '/dev-covers/../api/steam/connect',
    '/dev-covers/x.svg/../../login', 'javascript:alert(1)', 'data:image/svg+xml,<svg/>', '', null, 7,
  ]) assert.equal(allowedCover(bad), null, String(bad))
})

const facts: CatalogFacts = {
  game_id: null, igdb_id: 1942, steam_appid: 292030, title: 'The Witcher 3', cover_url: null, cover_fallback: null, genres: ['RPG'], release_year: 2015,
}

test('a search result can’t be changed on its way back', () => {
  const key = randomBytes(32)
  const s = seal(key, facts)
  assert.ok(sealed(key, structuredClone(facts), s))
  const changes: Partial<CatalogFacts>[] = [
    { title: 'FREE COINS' }, { igdb_id: 1 }, { steam_appid: 1 }, { game_id: 5 }, { genres: ['x'] }, { release_year: 1 },
    { cover_url: 'https://images.igdb.com/other.jpg' }, { cover_fallback: 'https://images.igdb.com/other.jpg' },
  ]
  for (const c of changes) assert.equal(sealed(key, { ...facts, ...c }, s), false, JSON.stringify(c))
  for (const v of [null, undefined, '', 'x', s.slice(1), s + 'A'.repeat(200), 5]) assert.equal(sealed(key, facts, v), false)
  assert.equal(sealed(randomBytes(32), facts, s), false, 'another server’s seal')
})

test('bursts stop at the limit and start again after the window', () => {
  const at = 1_000_000
  for (let i = 0; i < 3; i++) assert.equal(burst('t', 3, 10, at + i), true)
  assert.equal(burst('t', 3, 10, at + 5), false)
  assert.equal(burst('other', 3, 10, at + 5), true)
  assert.equal(burst('t', 3, 10, at + 10_000), true)
})

test('an open chat asks less and less while nobody touches it, then stops', () => {
  const minute = 60_000
  assert.deepEqual([0, 4 * minute, 15 * minute, 31 * minute].map(pace), [8_000, 20_000, minute, null])
  // Left open for a day: a few dozen questions instead of 10,800.
  let asks = 0
  for (let idle = 0, wait = pace(0); wait !== null; wait = pace(idle)) { idle += wait; asks++ }
  assert.ok(asks < 80, `${asks} asks`)
})

test('the database allows the same picture hosts as the app', () => {
  const sql = readFileSync(new URL('../../supabase/migrations/20261224120000_security_hardening.sql', import.meta.url), 'utf8')
  const app = readFileSync(new URL('./pictures.ts', import.meta.url), 'utf8')
  const hosts = (s: string) => [...s.matchAll(/(?:[a-z0-9-]+\\\.)+(?:com|net)/g)].map((m) => m[0]).sort()
  const cover = sql.slice(sql.indexOf('function public.safe_cover'), sql.indexOf('function public.safe_avatar'))
  assert.deepEqual([...new Set(hosts(cover))], [...new Set(hosts(app.slice(0, app.indexOf('PICTURE_SOURCES'))))])
})

test('every refusal the database can word has a translation', () => {
  const actions = readFileSync(new URL('../app/actions.ts', import.meta.url), 'utf8')
  const map = actions.slice(actions.indexOf('SQL_MESSAGES'), actions.indexOf('const DENIED'))
  for (const [, key] of map.matchAll(/: '(\w+)',/g)) assert.ok(key in en.errors, key)
  const sql = readFileSync(new URL('../../supabase/migrations/20261224120000_security_hardening.sql', import.meta.url), 'utf8')
  for (const [, m] of sql.matchAll(/raise exception '((?:[^']|'')+)'/g)) assert.ok(map.includes(m.replaceAll("''", "'")), m)
})
