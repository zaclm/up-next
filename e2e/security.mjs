// Security check of the built app with the real sign-in path (not the sample-player picker),
// against a stand-in for Supabase Auth. Needs the local database with sample data:
//   npm run db:reset && npm run build && DATABASE_URL=… npm run e2e:security
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { generateKeyPairSync, randomUUID, sign, verify } from 'node:crypto'
import postgres from 'postgres'
import { chromium } from 'playwright'

const PORT = 3100
const AUTH_PORT = 3998
const base = `http://localhost:${PORT}`
const problems = []
const log = (m) => console.log('•', m)
const expect = (ok, what) => { if (!ok) problems.push(what); console.log(ok ? '  ✓' : '  ✗', what) }

const sql = postgres(process.env.DATABASE_URL)
const [zac] = await sql`select id from public.profiles where display_name = 'Zac'`
const [group] = await sql`select l.id from public.lists l join public.list_members m on m.list_id = l.id where m.user_id = ${zac.id} order by m.joined_at limit 1`
await sql`truncate public.rate_limits, public.security_events`

// ----- A stand-in for Supabase Auth: one account, real signed tokens -----------------------------
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const b64 = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url')
const authUrl = `http://localhost:${AUTH_PORT}`
const user = { id: zac.id, aud: 'authenticated', role: 'authenticated', email: 'zac@example.com', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() }
function session() {
  const now = Math.floor(Date.now() / 1000)
  const body = `${b64({ alg: 'ES256', typ: 'JWT', kid: 'test' })}.${b64({ sub: zac.id, aud: 'authenticated', role: 'authenticated', iss: `${authUrl}/auth/v1`, iat: now, exp: now + 3600, session_id: randomUUID() })}`
  const access_token = `${body}.${sign('sha256', Buffer.from(body), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`
  return { access_token, token_type: 'bearer', expires_in: 3600, expires_at: now + 3600, refresh_token: 'refresh', user }
}
let userCalls = 0
const auth = createServer(async (req, res) => {
  let body = ''
  for await (const c of req) body += c
  const send = (status, json) => { res.writeHead(status, { 'Content-Type': 'application/json', 'x-supabase-api-version': '2024-01-01' }); res.end(JSON.stringify(json)) }
  const url = new URL(req.url, authUrl)
  if (url.pathname.endsWith('/.well-known/jwks.json')) return send(200, { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'test', alg: 'ES256', use: 'sig' }] })
  if (url.pathname.endsWith('/user')) {
    userCalls++
    const [h, p, sig] = (req.headers.authorization ?? '').replace('Bearer ', '').split('.')
    const genuine = !!sig && verify('sha256', Buffer.from(`${h}.${p}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url'))
    return genuine ? send(200, user) : send(403, { code: 'bad_jwt', msg: 'invalid JWT' })
  }
  if (url.pathname.endsWith('/token')) {
    if (url.searchParams.get('grant_type') !== 'password') return send(403, { code: 'flow_state_expired', msg: 'SECRET DETAIL from the provider' })
    const { email, password } = JSON.parse(body)
    return email === user.email && password === 'right password' ? send(200, session()) : send(400, { code: 'invalid_credentials', msg: 'Invalid login credentials' })
  }
  if (url.pathname.endsWith('/signup')) return send(422, { code: 'user_already_exists', msg: 'User already registered' })
  send(404, { msg: 'not here' })
}).listen(AUTH_PORT)

const app = spawn('npx', ['next', 'start', '-p', String(PORT)], {
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
  env: { ...process.env, AUTH_MODE: '', NEXT_PUBLIC_SUPABASE_URL: authUrl, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test' },
})
let serverLog = ''
app.stdout.on('data', (d) => (serverLog += d))
app.stderr.on('data', (d) => (serverLog += d))
for (let i = 0; i < 60 && !serverLog.includes('Ready'); i++) await new Promise((r) => setTimeout(r, 250))

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME, args: ['--no-sandbox'] } : {})
try {
  const get = (path, headers = {}) => fetch(base + path, { redirect: 'manual', headers })

  log('headers')
  for (const path of ['/login', '/api/games/search?q=raft', '/icon.svg']) {
    const h = (await get(path)).headers
    const csp = h.get('content-security-policy') ?? ''
    expect(csp.includes("frame-ancestors 'none'") && csp.includes("object-src 'none'") && !/img-src[^;]*https:[ ;]/.test(csp)
      && h.get('x-frame-options') === 'DENY' && h.get('x-content-type-options') === 'nosniff' && !h.get('x-powered-by'), `${path} carries the security headers`)
  }

  log('signed out')
  for (const path of ['/api/games/search?q=raft', `/api/lists/${group.id}/pulse`, `/api/lists/${group.id}/image`]) expect((await get(path)).status === 401, `${path.replace(group.id, '…')} needs a session`)
  const page0 = await get('/lists')
  expect(page0.status === 307 && page0.headers.get('location').endsWith('/login?next=%2Flists'), 'pages lead to /login')
  const forged = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: zac.id, aud: 'authenticated', exp: 9999999999 })}.`
  const fake = `base64-${b64({ ...session(), access_token: forged })}`
  expect((await get(`/api/lists/${group.id}/pulse`, { Cookie: `sb-localhost-auth-token=${fake}` })).status === 401, 'an unsigned session token is refused')

  log('sign-in links')
  const cb = await get(`/auth/callback?error=server_error&error_description=${encodeURIComponent('Your account is locked, call 0800')}`)
  expect(cb.headers.get('location') === `${base}/login?error=failed`, 'text in the address never reaches the page')
  expect((await get('/auth/callback?error=access_denied')).headers.get('location') === `${base}/login?error=cancelled`, 'cancelling on Discord says so')
  const visitor = await browser.newContext()
  const p = await visitor.newPage()
  const csp = []
  p.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) csp.push(m.text()) })
  await p.goto(`${base}/login?error=${encodeURIComponent('Your account is locked, call 0800')}`)
  await p.getByRole('alert').filter({ hasText: /\w/ }).first().waitFor()
  expect(!(await p.content()).includes('account is locked, call') || !(await p.locator('main').innerText()).includes('locked'), 'the sign-in page shows only its own words')

  log('passwords')
  const signIn = async (pg, email, password) => {
    await pg.getByLabel('Email').fill(email)
    await pg.getByLabel('Password').fill(password)
    await pg.getByRole('button', { name: 'Sign in', exact: true }).click()
  }
  const outside = []
  await visitor.route((u) => u.hostname === 'evil.example', (r) => { outside.push(r.request().url()); return r.fulfill({ body: 'outside' }) })
  await p.goto(`${base}/login?next=/%09/evil.example/x`)
  await signIn(p, user.email, 'wrong')
  expect(await p.getByText('Wrong email or password.').waitFor().then(() => true, () => false), 'a wrong password gets a plain answer')
  await signIn(p, user.email, 'right password')
  await p.waitForURL((u) => !u.pathname.startsWith('/login'))
  await p.waitForTimeout(800)
  expect(outside.length === 0 && new URL(p.url()).host === `localhost:${PORT}`, 'a crafted link can’t send you to another site after signing in')
  const cookies = (await visitor.cookies()).filter((c) => c.name.startsWith('sb-'))
  expect(cookies.length > 0 && cookies.every((c) => c.httpOnly && c.sameSite === 'Lax'), 'scripts can’t read the session cookie')
  expect(await p.evaluate(() => !document.cookie.includes('sb-')), 'and document.cookie doesn’t show it')

  log('signed in')
  await p.goto(`${base}/lists/${group.id}`)
  await p.getByRole('tab').first().waitFor()
  await p.waitForTimeout(1500) // the page's own first requests are done
  const before = userCalls
  const pulses = await p.evaluate(async (id) => {
    const out = []
    for (let i = 0; i < 70; i++) out.push((await fetch(`/api/lists/${id}/pulse`)).status)
    return out
  }, group.id)
  expect(pulses.slice(0, 50).every((s) => s === 200), 'an open chat can ask for news')
  expect(pulses.at(-1) === 429, 'but not without end')
  expect(userCalls === before, 'and asking for news costs Supabase nothing')
  expect((await p.evaluate(() => fetch('/api/lists/00000000-0000-4000-8000-000000000000/pulse').then((r) => r.status))) !== 200, 'another group gives nothing')
  const found = await p.evaluate(() => fetch('/api/games/search?q=raft').then((r) => r.json()))
  expect(found.results.length > 0 && found.results.every((r) => typeof r.seal === 'string'), 'search results carry their seal')
  await p.goto(`${base}/account`)
  await p.getByRole('heading', { level: 1 }).waitFor()
  expect(csp.length === 0, `no page breaks its own rules ${csp[0] ?? ''}`)

  log('guessing')
  const guesser = await (await browser.newContext()).newPage()
  await guesser.goto(`${base}/login`)
  let stopped = 0
  for (let i = 1; i <= 14 && !stopped; i++) {
    await signIn(guesser, 'someone@example.com', `guess ${i}`)
    await guesser.waitForFunction(() => /Wrong email|Too many/.test(document.querySelector('main')?.innerText ?? '') && !document.querySelector('main button[disabled]'))
    if ((await guesser.locator('main').innerText()).includes('Too many tries')) stopped = i
  }
  expect(stopped === 11, `password guessing stops after 10 tries (stopped at ${stopped})`)

  log('the log')
  const events = await sql`select event, user_id, source, detail::text as detail from public.security_events order by id`
  const names = events.map((e) => e.event)
  expect(['sign_in_link_failed', 'sign_in_failed', 'sign_in', 'too_many'].every((e) => names.includes(e)), 'failed and successful sign-ins, bad links and stopped guessing are recorded')
  const all = JSON.stringify(events) + serverLog
  expect(!/@example\.com|right password|guess \d|SECRET DETAIL|refresh"/.test(all), 'without emails, passwords or tokens')
} finally {
  await browser.close()
  process.kill(-app.pid)
  auth.close()
  await sql.end()
}
console.log(problems.length ? `\n${problems.length} problem(s):\n- ${problems.join('\n- ')}` : '\nALL SECURITY CHECKS PASSED')
if (problems.length) console.log(serverLog.split('\n').slice(-30).join('\n'))
process.exit(problems.length ? 1 : 0)
