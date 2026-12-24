# Security

Found a problem? Tell Zac privately rather than opening a public issue.

## How it is protected

- **The browser never talks to the database.** Every table and function is closed to Supabase's public API; only this app's server reaches them, and the database checks membership and blind scoring again itself. `npm run db:test` fails if anything is ever opened by accident.
- **New database functions:** don't `grant … to authenticated`. The server doesn't need it, and it would let anyone with an account call the function directly, past the app's checks and limits.
- **Pictures** come only from IGDB, Steam and Discord (`src/lib/pictures.ts`, `safe_cover` and `safe_avatar` in the database, and the Content-Security-Policy in `next.config.ts`).
- **Game facts** (Steam and IGDB numbers, names, covers) are accepted only with the seal our own search put on them (`src/lib/catalog-seal.ts`).
- **Limits** are in `src/lib/guard.ts` (how often) and in the database (how much).

## Reading the security log

Supabase → SQL Editor. Kept 30 days. No emails, passwords or addresses are in it: `source` is a fingerprint, the same for everything that came from one place.

```sql
-- What happened in the last week
select event, count(*), max(at) as latest from security_events
where at > now() - interval '7 days' group by event order by 2 desc;

-- One place trying many things
select source, event, count(*) from security_events
where at > now() - interval '1 day' group by 1, 2 order by 3 desc limit 20;

-- Crashes; "id" is the error id the player saw
select at, detail->>'id' as id, detail->>'where' as page, detail->>'message' as message
from security_events where event = 'server_error' order by at desc limit 20;
```

| Event | Means |
| --- | --- |
| `sign_in`, `sign_up` | Someone signed in with a password, or made an account |
| `sign_in_failed`, `sign_up_failed` | Many from one `source`: someone is guessing |
| `sign_in_link_failed` | An expired or made-up sign-in link |
| `steam_refused` | A Steam sign-in that Steam didn't confirm. `repeated-field` means someone tried to pass as another Steam account |
| `refused` | Someone asked for a group or a change that isn't theirs, or a wrong invite code |
| `too_many` | A limit stopped something |
| `member_removed` | A creator removed someone |
| `server_error` | The app crashed on something |

## If something goes wrong

1. **A stranger is in a group:** Group settings → Members → Remove. The invite code changes too.
2. **Spam accounts:** Supabase → Authentication → Sign In / Up → turn off "Allow new users to sign up". Friends who already have an account are not affected.
3. **Take the app offline:** Vercel → up-next → Settings → General → Pause project.
4. **A bad update:** Vercel → Deployments → the last good one → Instant Rollback.
5. **A key leaked:** make a new one where it came from, put it in Vercel → Settings → Environment Variables, redeploy, then delete the old one. Database password: Supabase → Settings → Database. Also: Steam (steamcommunity.com/dev/apikey), Twitch (dev.twitch.tv/console), Discord (discord.com/developers).
