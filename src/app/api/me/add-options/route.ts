import { NextResponse } from 'next/server'
import { getMe } from '@/lib/auth'
import { db } from '@/lib/db'

// Your categories and groups, for "More options" in the chat's add panel (loaded when opened).
export async function GET() {
  const me = await getMe()
  if (!me) return NextResponse.json({ error: 'Sign in first' }, { status: 401 })
  const [categories, groups] = await Promise.all([
    db()<{ id: string; name: string }[]>`select id, name from public.categories where owner_id = ${me.id} order by lower(name)`,
    db()<{ id: string; name: string }[]>`
      select l.id, l.name from public.list_members m join public.lists l on l.id = m.list_id
      where m.user_id = ${me.id} order by m.joined_at`,
  ])
  return NextResponse.json(
    { categories: categories.map((c) => ({ id: Number(c.id), name: c.name })), groups: groups.map((g) => ({ id: g.id, name: g.name })) },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
