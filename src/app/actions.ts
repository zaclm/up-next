'use server'

import { redirect } from 'next/navigation'
import { refresh, revalidatePath } from 'next/cache'
import { cookies, headers } from 'next/headers'
import { asUser, db, isPostgresError, type Tx } from '@/lib/db'
import { DEV_COOKIE, getMe, requireMe, type Me } from '@/lib/auth'
import { authMode } from '@/lib/env'
import { createSupabaseServer } from '@/lib/supabase/server'
import { isValidScore, safePath } from '@/lib/format'
import { steamArt } from '@/lib/search/steam'
import { sendAfterReminders, sendInviteEmail } from '@/lib/email'
import { syncSteam } from '@/lib/connect/steam'
import { allow, fingerprint, logEvent, serverKey, sourceOf } from '@/lib/guard'
import { burst } from '@/lib/burst'
import { allowedCover } from '@/lib/pictures'
import { sealed } from '@/lib/catalog-seal'
import { after } from 'next/server'
import { getT } from '@/i18n/server'
import { LANG_COOKIE, isLocale } from '@/i18n/config'
import type { Messages } from '@/i18n/messages'

export type Result<T = null> = { ok: true; data: T } | { ok: false; error: string }

type ErrorKey = { [K in keyof Messages['errors']]: Messages['errors'][K] extends string ? K : never }[keyof Messages['errors']]

/** The database's refusals, by their (English) message, in the reader's language. */
const SQL_MESSAGES: Record<string, ErrorKey> = {
  'A game needs a name': 'needName',
  'Category not found': 'categoryNotFound',
  'Game not found in this list': 'gameNotInList',
  'Game not found': 'gameNotFound',
  'Give it a Before or an After score': 'giveScore',
  'List not found': 'listNotFound',
  'Only the list creator can bring this game back': 'creatorBringBack',
  'Only the person who added it can remove it': 'adderOnly',
  'Only the person who created the list can change this': 'creatorOnly',
  'Only the person who created the list can hide games': 'creatorHide',
  'Sign in first': 'signInFirst',
  "That invite code doesn't match a list": 'badInvite',
  'Unknown status': 'unknownStatus',
  'Unknown language': 'badRequest',
  'Bad request': 'badRequest',
  'Connect Steam first': 'connectSteamFirst',
  'That Steam account is already connected to another player': 'steamTaken',
  'You can only invite friends you can see here': 'cantInvite',
  'Write something first': 'emptyMessage',
  'A message can be up to 500 characters': 'longMessage',
  'That is a lot of messages at once': 'slowDown',
  'Message not found': 'messageGone',
  'Only the person who wrote it can delete it': 'notYourMessage',
  'You have too many groups': 'tooManyGroups',
  'This group is full': 'groupFull',
  'This group has too many games': 'groupTooManyGames',
  'You have too many categories': 'tooManyCategories',
  'Slow down a little': 'slowDown',
}

/** Refusals worth a line in the security log: someone reaching for what isn't theirs. */
const DENIED = new Set(['42501', 'P0002'])

async function fail(key: ErrorKey): Promise<{ ok: false; error: string }> {
  return { ok: false, error: (await getT()).errors[key] }
}

async function friendly(e: { code?: string; message: string; constraint_name?: string }) {
  const t = (await getT()).errors
  const key = SQL_MESSAGES[e.message]
  if (key) return t[key]
  if (e.code === '23514') return e.constraint_name?.startsWith('score') ? t.scoreRange : t.badRequest
  if (e.code === '23505') return t.exists
  // 22xxx: the request held something of the wrong kind or size.
  if (e.code?.startsWith('22')) return t.badRequest
  if (e.code === '57014' || e.code === '55P03') return t.tooSlow
  // Anything else is ours to read, not the player's: database wording says how it is built.
  console.error('[db]', JSON.stringify({ code: e.code, message: e.message.slice(0, 300) }))
  return t.unexpected
}

/** Runs a change as the signed-in player and turns database refusals into messages. */
async function run<T>(fn: (tx: Tx, me: Me) => Promise<T>): Promise<Result<T>> {
  const me = await requireMe()
  if (!burst(`change:${me.id}`, 120, 60)) return fail('slowDown')
  try {
    const data = await asUser(me.id, (tx) => fn(tx, me))
    return { ok: true, data }
  } catch (e) {
    if (!isPostgresError(e)) throw e
    if (DENIED.has(e.code)) await logEvent('refused', { why: e.message.slice(0, 120) }, me.id)
    return { ok: false, error: await friendly(e) }
  }
}

function score(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(v)
  if (!isValidScore(n)) throw new RangeError('score')
  return n
}

// What reaches an action was sent by a browser, so its TypeScript types are only a hope.
function ids(values: unknown): number[] {
  if (!Array.isArray(values)) return []
  return [...new Set(values.slice(0, 2000).map(Number))].filter((n) => Number.isSafeInteger(n) && n > 0)
}
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')
const names = (v: unknown) => (Array.isArray(v) ? v.map((n) => text(n, 60).trim()).filter(Boolean).slice(0, 5) : [])
const positive = (v: unknown) => (Number.isSafeInteger(v) && (v as number) > 0 ? (v as number) : null)

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function uuids(values: unknown): string[] {
  if (!Array.isArray(values)) return []
  return [...new Set(values.slice(0, 100).map(String))].filter((v) => UUID.test(v))
}

// ----- Lists -----------------------------------------------------------------------------

export async function createList(formData: FormData): Promise<Result> {
  const name = text(formData.get('name'), 40).trim()
  if (!name) return fail('badRequest')
  const me = await requireMe()
  if (!(await allow('createGroup', me.id, me.id))) return fail('slowDown')
  const res = await run((tx) => tx<{ id: string }[]>`select public.create_list(${name}) as id`)
  if (!res.ok) return res
  revalidatePath('/', 'layout')
  redirect(`/lists/${res.data[0].id}`)
}

export async function joinList(formData: FormData): Promise<Result<null>> {
  const code = text(formData.get('code'), 32)
  const me = await requireMe()
  if (!(await allow('inviteCode', me.id, me.id))) return fail('tooManyTries')
  const res = await run((tx) => tx<{ id: string }[]>`select public.join_list(${code}) as id`)
  if (!res.ok) return res
  revalidatePath('/', 'layout')
  redirect(`/lists/${res.data[0].id}`)
}

export async function leaveList(listId: string) {
  const res = await run((tx) => tx`select public.leave_list(${listId}::uuid)`)
  if (res.ok) {
    revalidatePath('/', 'layout')
    redirect('/lists')
  }
  return res
}

export async function updateList(listId: string, name: string | null, playableOnly: boolean | null): Promise<Result> {
  const res = await run(async (tx) => {
    await tx`select public.update_list(${listId}::uuid, ${name}, ${playableOnly})`
    return null
  })
  if (res.ok) refresh()
  return res
}

/** Group settings → Members → Remove (the group's creator only). The invite code changes too. */
export async function removeMember(listId: string, userId: string): Promise<Result> {
  if (!UUID.test(listId) || !UUID.test(userId)) return fail('badRequest')
  const res = await run(async (tx, me) => {
    await tx`select public.remove_member(${listId}::uuid, ${userId}::uuid)`
    return me.id
  })
  if (!res.ok) return res
  await logEvent('member_removed', { group: listId, member: userId }, res.data)
  refresh()
  return { ok: true, data: null }
}

export async function newInvite(listId: string): Promise<Result<string>> {
  const res = await run(async (tx) => {
    const [r] = await tx<{ code: string }[]>`select public.new_invite(${listId}::uuid) as code`
    return r.code
  })
  if (res.ok) refresh()
  return res
}

export async function linkCategory(listId: string, categoryId: number): Promise<Result<number>> {
  const res = await run(async (tx) => {
    const [r] = await tx<{ n: number }[]>`select public.link_category(${listId}::uuid, ${categoryId}::bigint) as n`
    return r.n
  })
  if (res.ok) refresh()
  return res
}

export async function unlinkCategory(listId: string, categoryId: number): Promise<Result> {
  const res = await run(async (tx) => {
    await tx`select public.unlink_category(${listId}::uuid, ${categoryId}::bigint)`
    return null
  })
  if (res.ok) refresh()
  return res
}

// ----- List picture and "new since your last visit" ----------------------------------------

const IMAGE_LIMIT = 400_000

/** Checks the file really is the image type it claims (by its first bytes). */
function imageType(buf: Buffer): 'image/webp' | 'image/jpeg' | 'image/png' | null {
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf.length > 8 && buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') return 'image/png'
  return null
}

export async function setListImage(listId: string, formData: FormData): Promise<Result> {
  const file = formData.get('image')
  if (!(file instanceof Blob) || file.size === 0) return fail('pickPicture')
  if (file.size > IMAGE_LIMIT) return fail('pictureTooBig')
  const buf = Buffer.from(await file.arrayBuffer())
  const mime = imageType(buf)
  if (!mime) return fail('pictureType')
  const me = await requireMe()
  if (!(await allow('picture', me.id, me.id))) return fail('slowDown')
  const res = await run(async (tx) => {
    await tx`select public.set_list_image(${listId}::uuid, ${mime}, ${buf})`
    return null
  })
  if (res.ok) refresh()
  return res
}

export async function clearListImage(listId: string): Promise<Result> {
  const res = await run(async (tx) => {
    await tx`select public.clear_list_image(${listId}::uuid)`
    return null
  })
  if (res.ok) refresh()
  return res
}

/** "Didn't play": stop asking for an After score on a game the group played without you. */
export async function skipAfter(listId: string, gameId: number): Promise<Result> {
  const res = await run(async (tx) => {
    await tx`select public.skip_after(${listId}::uuid, ${gameId}::bigint)`
    return null
  })
  if (res.ok) refresh()
  return res
}

/** The "Played games" switch on a list's Up next tab (saved per member, per list). */
export async function setIncludePlayed(listId: string, on: boolean): Promise<Result> {
  const res = await run(async (tx) => {
    await tx`select public.set_include_played(${listId}::uuid, ${on})`
    return null
  })
  if (res.ok) refresh()
  return res
}

/** Called when a member opens a list: games added before now stop counting as new. */
export async function markListSeen(listId: string): Promise<void> {
  await run(async (tx) => {
    await tx`select public.mark_list_seen(${listId}::uuid)`
    return null
  })
}

// ----- Chat ----------------------------------------------------------------------------------

export async function sendMessage(listId: string, body: string): Promise<Result> {
  if (!UUID.test(listId)) return fail('badRequest')
  const res = await run(async (tx) => {
    await tx`select public.send_message(${listId}::uuid, ${text(body, 2000)})`
    return null
  })
  if (res.ok) refresh()
  return res
}

export async function deleteMessage(messageId: number): Promise<Result> {
  if (!Number.isSafeInteger(messageId)) return fail('badRequest')
  const res = await run(async (tx) => {
    await tx`select public.delete_message(${messageId}::bigint)`
    return null
  })
  if (res.ok) refresh()
  return res
}

// ----- Games in lists ----------------------------------------------------------------------

export async function addGamesToLists(gameIds: number[], listIds: string[]): Promise<Result<number>> {
  const g = ids(gameIds)
  const l = uuids(listIds)
  if (!g.length || !l.length) return fail('pickGameAndList')
  const res = await run(async (tx) => {
    const [r] = await tx<{ n: number }[]>`select public.add_games_to_lists(${g}::bigint[], ${l}::uuid[]) as n`
    return r.n
  })
  if (res.ok) refresh()
  return res
}

export async function setListGameStatus(
  listId: string,
  gameId: number,
  status: 'active' | 'played' | 'hidden',
): Promise<Result> {
  const res = await run(async (tx, me) => {
    await tx`select public.set_list_game_status(${listId}::uuid, ${gameId}::bigint, ${status})`
    return me.id
  })
  if (!res.ok) return res
  refresh()
  if (status === 'played') {
    const actor = res.data
    // Emails go out after the response, so marking a game played stays instant.
    after(() => sendAfterReminders(listId, gameId, actor).catch((e) => console.error('[email]', (e as Error).message)))
  }
  return { ok: true, data: null }
}

export async function removeListGame(listId: string, gameId: number) {
  const res = await run((tx) => tx`select public.remove_list_game(${listId}::uuid, ${gameId}::bigint)`)
  if (res.ok) redirect(`/lists/${listId}`)
  return res
}

// ----- Scores and library --------------------------------------------------------------------

export async function saveScore(input: {
  gameId: number
  before: number | null
  after: number | null
  canPlay: boolean
}): Promise<Result> {
  let before: number | null
  let after: number | null
  try {
    before = score(input.before)
    after = score(input.after)
  } catch {
    return fail('scoreRange')
  }
  if (before === null && after === null) return fail('giveScore')
  const res = await run(async (tx) => {
    await tx`select public.save_score(${input.gameId}::bigint, ${before}::numeric, ${after}::numeric, ${input.canPlay})`
    return null
  })
  if (res.ok) refresh()
  return res
}

/**
 * A cover that loads, checked once before it is saved for everyone. Steam picks are looked up
 * in Steam's store service when the address we have doesn't answer (new games keep their art
 * at addresses only that service knows).
 */
async function workingCover(url: string | null, fallback: string | null, steamAppid: number | null): Promise<string | null> {
  const ok = async (u: string | null) => {
    if (!u) return false
    if (!/steamstatic\.com|akamaihd\.net/.test(u)) return true
    try {
      return (await fetch(u, { method: 'HEAD', cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(2500) })).ok
    } catch {
      return false
    }
  }
  if (await ok(url)) return url
  if (steamAppid) {
    try {
      const a = (await steamArt([steamAppid])).get(steamAppid)
      const best = allowedCover(a?.cover ?? null) ?? allowedCover(a?.header ?? null)
      if (best) return best
    } catch {
      // fall through
    }
  }
  return (await ok(fallback)) ? fallback : null
}

type Pick = {
  gameId: number | null
  igdbId: number | null
  steamAppid?: number | null
  title: string
  coverUrl: string | null
  coverFallback?: string | null
  genres: string[]
  releaseYear: number | null
  seal?: string | null
}

/**
 * What a picked search result really says. The facts count only with the seal our search put
 * on them; without it the game is just a typed name (or one already in Up Next, as it is).
 */
async function checkedPick(p: Pick) {
  const facts = {
    game_id: p.gameId,
    igdb_id: p.igdbId,
    steam_appid: p.steamAppid ?? null,
    title: p.title,
    cover_url: p.coverUrl,
    cover_fallback: p.coverFallback ?? null,
    genres: p.genres,
    release_year: p.releaseYear,
  }
  const gameId = positive(p.gameId)
  const title = text(p.title, 200).trim()
  if (!sealed(serverKey('catalog'), facts, p.seal)) {
    return { gameId, title, igdbId: null, steamAppid: null, coverUrl: null, genres: [] as string[], releaseYear: null }
  }
  const coverUrl = await workingCover(allowedCover(facts.cover_url), allowedCover(facts.cover_fallback), facts.steam_appid)
  return { gameId, title, igdbId: facts.igdb_id, steamAppid: facts.steam_appid, coverUrl, genres: facts.genres.slice(0, 5), releaseYear: facts.release_year }
}

export async function addGameToLibrary(input: Pick & {
  before: number | null
  canPlay: boolean
  categoryIds: number[]
  newCategories: string[]
  listIds: string[]
}): Promise<Result<number>> {
  let before: number | null
  try {
    before = score(input.before)
  } catch {
    return fail('scoreRange')
  }
  if (before === null) return fail('giveBefore')
  const me = await requireMe()
  if (!(await allow('addGame', me.id, me.id))) return fail('slowDown')
  const pick = await checkedPick(input)
  if (!pick.title) return fail('needName')

  const res = await run(async (tx) => {
    let gameId = pick.gameId
    if (gameId) {
      // A game already in Up Next: fill in a missing cover or catalog id from this pick.
      await tx`select public.fill_game_details(${gameId}::bigint, ${pick.coverUrl}, ${pick.igdbId}::bigint, ${pick.steamAppid}::bigint)`
    } else {
      const [g] = await tx<{ id: string }[]>`
        select public.upsert_game(${pick.title}, ${pick.igdbId}::bigint, ${pick.coverUrl},
          ${pick.genres}::text[], ${pick.releaseYear}::smallint, ${pick.steamAppid}::bigint) as id`
      gameId = Number(g.id)
    }
    await tx`select public.save_score(${gameId}::bigint, ${before}::numeric, null, ${input.canPlay !== false})`
    const cats = ids(input.categoryIds)
    for (const name of names(input.newCategories)) {
      const [c] = await tx<{ id: string }[]>`select public.create_category(${name}) as id`
      cats.push(Number(c.id))
    }
    await tx`select public.set_game_categories(${gameId}::bigint, ${cats}::bigint[])`
    const lists = uuids(input.listIds)
    if (lists.length) await tx`select public.add_games_to_lists(${[gameId]}::bigint[], ${lists}::uuid[])`
    return gameId
  })
  if (res.ok) refresh()
  return res
}

/**
 * "Add a game" inside a group's chat. A game you already scored keeps your score, After
 * included; otherwise your Before score is saved with it. Categories you pick are added to
 * the ones the game already has.
 */
export async function addGameToGroup(input: Pick & {
  listId: string
  before: number | null
  canPlay: boolean
  categoryIds: number[]
  newCategories: string[]
  otherListIds: string[]
}): Promise<Result> {
  let before: number | null
  try {
    before = score(input.before)
  } catch {
    return fail('scoreRange')
  }
  if (!UUID.test(input.listId)) return fail('badRequest')
  const actor = await requireMe()
  if (!(await allow('addGame', actor.id, actor.id))) return fail('slowDown')
  const pick = await checkedPick(input)
  if (!pick.title) return fail('needName')

  const res = await run(async (tx, me) => {
    let gameId = pick.gameId
    if (gameId) {
      await tx`select public.fill_game_details(${gameId}::bigint, ${pick.coverUrl}, ${pick.igdbId}::bigint, ${pick.steamAppid}::bigint)`
    } else {
      const [g] = await tx<{ id: string }[]>`
        select public.upsert_game(${pick.title}, ${pick.igdbId}::bigint, ${pick.coverUrl},
          ${pick.genres}::text[], ${pick.releaseYear}::smallint, ${pick.steamAppid}::bigint) as id`
      gameId = Number(g.id)
    }
    await tx`select public.require_member(${input.listId}::uuid)`
    const [there] = await tx`select 1 from public.list_games where list_id = ${input.listId}::uuid and game_id = ${gameId}::bigint`
    if (there) return 'there' as const

    const [scored] = await tx`
      select 1 from public.user_games
      where user_id = ${me.id}::uuid and game_id = ${gameId}::bigint and (before_score is not null or after_score is not null)`
    if (!scored) {
      if (before === null) return 'unscored' as const
      await tx`select public.save_score(${gameId}::bigint, ${before}::numeric, null, ${input.canPlay !== false})`
    }

    const picked = ids(input.categoryIds)
    for (const name of names(input.newCategories)) {
      const [c] = await tx<{ id: string }[]>`select public.create_category(${name}) as id`
      picked.push(Number(c.id))
    }
    if (picked.length) {
      const had = await tx<{ id: string }[]>`
        select c.id from public.category_games cg join public.categories c on c.id = cg.category_id
        where c.owner_id = ${me.id}::uuid and cg.game_id = ${gameId}::bigint`
      await tx`select public.set_game_categories(${gameId}::bigint, ${[...had.map((c) => Number(c.id)), ...picked]}::bigint[])`
    }
    await tx`select public.add_games_to_lists(${[gameId]}::bigint[], ${[input.listId, ...uuids(input.otherListIds)]}::uuid[])`
    return 'added' as const
  })
  if (!res.ok) return res
  if (res.data === 'there') return fail('alreadyInGroup')
  if (res.data === 'unscored') return fail('giveBefore')
  refresh()
  return { ok: true, data: null }
}

export async function setGameCategories(gameId: number, categoryIds: number[], newCategories: string[] = []): Promise<Result> {
  const res = await run(async (tx) => {
    const cats = ids(categoryIds)
    for (const name of names(newCategories)) {
      const [c] = await tx<{ id: string }[]>`select public.create_category(${name}) as id`
      cats.push(Number(c.id))
    }
    await tx`select public.set_game_categories(${gameId}::bigint, ${cats}::bigint[])`
    return null
  })
  if (res.ok) refresh()
  return res
}

export async function createCategory(name: string): Promise<Result<number>> {
  const res = await run(async (tx) => {
    const [c] = await tx<{ id: string }[]>`select public.create_category(${name}) as id`
    return Number(c.id)
  })
  if (res.ok) refresh()
  return res
}

export async function deleteCategory(categoryId: number): Promise<Result> {
  const res = await run(async (tx) => {
    await tx`select public.delete_category(${categoryId}::bigint)`
    return null
  })
  if (res.ok) refresh()
  return res
}

export async function removeFromLibrary(gameId: number) {
  const res = await run((tx) => tx`select public.remove_from_library(${gameId}::bigint)`)
  if (res.ok) redirect('/library')
  return res
}

export async function updateProfileName(formData: FormData): Promise<Result> {
  const name = text(formData.get('name'), 40).trim()
  const res = await run(async (tx) => {
    await tx`select public.update_profile(${name})`
    return null
  })
  if (res.ok) refresh()
  return res
}

/** Account → Email reminders. */
export async function setEmailReminders(on: boolean): Promise<Result> {
  const res = await run(async (tx) => {
    await tx`select public.set_email_reminders(${on})`
    return null
  })
  if (res.ok) refresh()
  return res
}

// ----- Steam, Discord, friends ----------------------------------------------------------------

/** Account → Steam → Sync again. */
export async function syncSteamNow(): Promise<Result<{ status: string; added: number; total: number }>> {
  const me = await requireMe()
  if (!(await allow('steamSync', me.id, me.id))) return fail('slowDown')
  const res = await syncSteam(me.id)
  refresh()
  if (!res.ok) return { ok: false, error: (await getT()).steam.syncFailed[res.reason] }
  return { ok: true, data: { status: res.status, added: res.added, total: res.total } }
}

export async function disconnectSteam(): Promise<Result> {
  const res = await run(async (tx) => {
    await tx`select public.steam_unlink()`
    return null
  })
  if (res.ok) refresh()
  return res
}

export async function disconnectDiscord(): Promise<Result> {
  const res = await run(async (tx) => {
    await tx`select public.discord_unlink()`
    return null
  })
  if (res.ok) refresh()
  return res
}

/** To score → Played on Steam → Not now. */
export async function skipSteamNudge(gameId: number): Promise<Result> {
  const res = await run(async (tx) => {
    await tx`select public.skip_steam_nudge(${gameId}::bigint)`
    return null
  })
  if (res.ok) refresh()
  return res
}

/** Find friends → Invite to a list. Emails them too, when emails are set up and they keep them on. */
export async function inviteToList(listId: string, userId: string): Promise<Result<boolean>> {
  if (!UUID.test(listId) || !UUID.test(userId)) return fail('badRequest')
  const actor = await requireMe()
  if (!(await allow('invite', actor.id, actor.id))) return fail('slowDown')
  const res = await run(async (tx, me) => {
    const [row] = await tx<{ ok: boolean }[]>`select public.invite_to_list(${listId}::uuid, ${userId}::uuid) as ok`
    return { sent: row.ok, from: me.id }
  })
  if (!res.ok) return res
  if (res.data.sent) {
    const from = res.data.from
    after(() => sendInviteEmail(listId, userId, from).catch((e) => console.error('[email]', (e as Error).message)))
  }
  refresh()
  return { ok: true, data: res.data.sent }
}

/** Lists → an invite → Join (true) or No thanks (false). */
export async function answerInvite(listId: string, accept: boolean): Promise<Result> {
  if (!UUID.test(listId)) return fail('badRequest')
  const res = await run(async (tx) => {
    await tx`select public.answer_invite(${listId}::uuid, ${accept})`
    return null
  })
  if (!res.ok) return res
  revalidatePath('/', 'layout')
  if (accept) redirect(`/lists/${listId}`)
  return res
}

// ----- Language ------------------------------------------------------------------------------

/** The app's language: kept on this device for a year, and on the profile for other devices. */
export async function setLanguage(locale: string): Promise<void> {
  if (!isLocale(locale)) return
  ;(await cookies()).set(LANG_COOKIE, locale, { path: '/', maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' })
  const me = await getMe()
  if (me) {
    try {
      await asUser(me.id, (tx) => tx`select public.set_locale(${locale})`)
    } catch (e) {
      // The device keeps the choice even if the profile can't be updated right now.
      console.error('[set-locale]', (e as Error).message)
    }
  }
  revalidatePath('/', 'layout')
}

// ----- Sign in / out -----------------------------------------------------------------------------

const safeNext = safePath

async function origin() {
  if (process.env.NEXT_PUBLIC_SITE_URL) return process.env.NEXT_PUBLIC_SITE_URL.replace(/\/$/, '')
  const h = await headers()
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost:3000'
  const proto = h.get('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https')
  return `${proto}://${host}`
}

export async function signInWithDiscord(formData: FormData) {
  const supabase = await createSupabaseServer()
  const next = safeNext(formData.get('next'))
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'discord',
    options: { redirectTo: `${await origin()}/auth/callback?next=${encodeURIComponent(next)}`, scopes: 'identify email' },
  })
  if (error || !data.url) redirect('/login?error=discord')
  redirect(data.url)
}

/** What went wrong at sign-in, in the reader's language and without details that help guessing. */
async function authProblem(what: 'sign_in' | 'sign_up', error: { code?: string; message: string }, email: string) {
  const code = error.code ?? (error.message === 'Invalid login credentials' ? 'invalid_credentials' : 'unknown')
  await logEvent(`${what}_failed`, { why: code, account: fingerprint(email) })
  switch (code) {
    case 'invalid_credentials':
      return fail('wrongPassword')
    case 'email_not_confirmed':
      return fail('confirmFirst')
    case 'weak_password':
      return fail('weakPassword')
    case 'email_address_invalid':
    case 'validation_failed':
      return fail('badEmail')
    case 'over_request_rate_limit':
    case 'over_email_send_rate_limit':
      return fail('tooManyTries')
    case 'signup_disabled':
    case 'email_provider_disabled':
      return fail('signUpClosed')
    default:
      console.error('[auth]', JSON.stringify({ what, code, message: error.message.slice(0, 200) }))
      return fail('unexpected')
  }
}

const emailOf = (formData: FormData) => text(formData.get('email'), 254).trim().toLowerCase()

export async function signInWithPassword(_: unknown, formData: FormData): Promise<Result<string>> {
  const email = emailOf(formData)
  const password = text(formData.get('password'), 200)
  const source = await sourceOf()
  // Supabase only sees this server's address, so it can't tell visitors apart. We can: per
  // account and place, and per place for someone trying many accounts.
  if (!(await allow('signInPerPlace', source)) || !(await allow('signInPerAccount', `${fingerprint(email)}:${source}`))) {
    return fail('tooManyTries')
  }
  const supabase = await createSupabaseServer()
  const { data, error } = await supabase.auth.signInWithPassword({ email, password })
  if (error) return authProblem('sign_in', error, email)
  await logEvent('sign_in', { how: 'password' }, data.user.id, source)
  redirect(safeNext(formData.get('next')))
}

export async function signUpWithPassword(_: unknown, formData: FormData): Promise<Result<string>> {
  const email = emailOf(formData)
  const password = text(formData.get('password'), 200)
  const name = text(formData.get('name'), 40).trim()
  const next = safeNext(formData.get('next'))
  if (password.length < 8 || Buffer.byteLength(password) > 72) return fail('weakPassword')
  const source = await sourceOf()
  if (!(await allow('signUp', source))) return fail('tooManyTries')
  const supabase = await createSupabaseServer()
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { display_name: name },
      emailRedirectTo: `${await origin()}/auth/callback?next=${encodeURIComponent(next)}`,
    },
  })
  // Same answer whether or not the address already has an account.
  if (error?.code === 'user_already_exists') return { ok: true, data: (await getT()).errors.checkEmail }
  if (error) return authProblem('sign_up', error, email)
  await logEvent('sign_up', { confirmed: !!data.session }, data.user?.id ?? null, source)
  if (!data.session) return { ok: true, data: (await getT()).errors.checkEmail }
  redirect(next)
}

export async function signOut() {
  if (authMode() === 'dev') {
    ;(await cookies()).delete(DEV_COOKIE)
  } else {
    const supabase = await createSupabaseServer()
    await supabase.auth.signOut()
  }
  redirect('/login')
}

// Local testing only: switch between sample players.
export async function devSignIn(formData: FormData) {
  if (authMode() !== 'dev') throw new Error('Not available')
  const id = String(formData.get('userId') ?? '')
  if (!UUID.test(id)) redirect('/login')
  ;(await cookies()).set(DEV_COOKIE, id, { httpOnly: true, sameSite: 'lax', path: '/' })
  redirect(safeNext(formData.get('next')))
}

export async function devCreatePlayer(formData: FormData) {
  if (authMode() !== 'dev') throw new Error('Not available')
  const name = String(formData.get('name') ?? '').trim().slice(0, 40)
  if (!name) redirect('/login')
  const email = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '.')}.${Date.now()}@upnext.local`
  const [u] = await db()<{ id: string }[]>`
    insert into auth.users (email, raw_user_meta_data) values (${email}, ${db().json({ display_name: name })})
    returning id`
  ;(await cookies()).set(DEV_COOKIE, u.id, { httpOnly: true, sameSite: 'lax', path: '/' })
  redirect(safeNext(formData.get('next')))
}
