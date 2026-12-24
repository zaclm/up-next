-- Security hardening (Dec 24, 2026).
--
--   1. The browser can no longer talk to the database directly. The app always goes through its
--      own server, but Supabase also published every table and function to any signed-in
--      account, which skipped the app's checks and limits.
--   2. Pictures can only come from the game catalogs, Discord and Steam, whatever wrote them.
--      (A picture on someone else's site tells that site who looked at it, and from where.)
--   3. Names lose invisible and direction-flipping characters.
--   4. Limits: groups, members, games, categories, and how often things may be tried.
--   5. A log of security events, kept 30 days.
--   6. Rules that could be walked around: hidden games, groups lost with their creator's
--      account, stale invites. Group creators can remove a member.
--   7. Opening a big group is about four times cheaper.
--
-- Safe to run before the matching app version: every function keeps its name and arguments.

------------------------------------------------------------------------------------------
-- 1. Server only
------------------------------------------------------------------------------------------

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;

-- And the same for everything created later, so a new table or function starts closed.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;
alter default privileges revoke execute on functions from public;

------------------------------------------------------------------------------------------
-- 2 and 3. Clean pictures and names, whoever writes them
------------------------------------------------------------------------------------------

-- Collapses whitespace, drops control characters, zero-width spaces and the characters that
-- flip the reading direction (used to make "gpj.exe" look like "exe.jpg"). Joiners that Arabic
-- and emoji need are kept.
create or replace function public.clean_text(t text)
returns text
language sql immutable parallel safe
set search_path = ''
as $$
  select btrim(regexp_replace(
           regexp_replace(coalesce(t, ''), E'[\u200B\u2060\uFEFF\u202A-\u202E\u2066-\u2069]', '', 'g'),
           '[[:space:][:cntrl:]]+', ' ', 'g'))
$$;

-- The same hosts as src/lib/pictures.ts; keep them in step.
create or replace function public.safe_cover(u text)
returns text
language sql immutable parallel safe
set search_path = ''
as $$
  select case when length(u) <= 500 and (
    u ~ '^https://(images\.igdb\.com|shared\.steamstatic\.com|steamcdn-a\.akamaihd\.net|[a-z0-9-]+\.(akamai|fastly|cloudflare)\.steamstatic\.com)/[^[:space:]"''<>\\]*$'
    or u ~ '^/dev-covers/[a-z0-9-]+\.svg$'
  ) then u end
$$;

create or replace function public.safe_avatar(u text)
returns text
language sql immutable parallel safe
set search_path = ''
as $$
  select case when length(u) <= 500
    and u ~ '^https://(cdn\.discordapp\.com|avatars\.steamstatic\.com|steamcdn-a\.akamaihd\.net|avatars\.(akamai|fastly|cloudflare)\.steamstatic\.com)/[^[:space:]"''<>\\]*$'
  then u end
$$;

create or replace function public.clean_profile()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  new.display_name := coalesce(nullif(btrim(left(public.clean_text(new.display_name), 40)), ''), 'Player');
  new.avatar_url := public.safe_avatar(new.avatar_url);
  return new;
end
$$;
create trigger profiles_clean before insert or update of display_name, avatar_url on public.profiles
  for each row execute function public.clean_profile();

create or replace function public.clean_steam_account()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  new.persona_name := nullif(btrim(left(public.clean_text(new.persona_name), 64)), '');
  new.avatar_url := public.safe_avatar(new.avatar_url);
  return new;
end
$$;
create trigger steam_accounts_clean before insert or update of persona_name, avatar_url on public.steam_accounts
  for each row execute function public.clean_steam_account();

create or replace function public.clean_named()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  new.name := public.clean_text(new.name);
  return new;
end
$$;
create trigger lists_clean before insert or update of name on public.lists
  for each row execute function public.clean_named();
create trigger categories_clean before insert or update of name on public.categories
  for each row execute function public.clean_named();

create or replace function public.clean_game()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  new.title := btrim(left(public.clean_text(new.title), 120));
  if new.title = '' then
    raise exception 'A game needs a name' using errcode = '22023';
  end if;
  new.cover_url := public.safe_cover(new.cover_url);
  new.genres := coalesce((
    select array_agg(x.g order by x.n)
    from (
      select left(public.clean_text(u.g), 40) as g, u.n
      from unnest(new.genres) with ordinality u(g, n)
      where public.clean_text(u.g) <> ''
      order by u.n limit 5
    ) x), '{}');
  if new.release_year not between 1950 and 2100 then
    new.release_year := null;
  end if;
  return new;
end
$$;
create trigger games_clean before insert or update of title, cover_url, genres, release_year on public.games
  for each row execute function public.clean_game();

-- What is already saved goes through the same rules once.
update public.profiles set avatar_url = avatar_url, display_name = display_name;
update public.steam_accounts set avatar_url = avatar_url;
update public.games set title = title, cover_url = cover_url, genres = genres;

------------------------------------------------------------------------------------------
-- 4a. How much one account or one group may hold
------------------------------------------------------------------------------------------

create index if not exists lists_created_by_idx on public.lists (created_by);
create index if not exists games_created_by_idx on public.games (created_by, created_at desc);
create index if not exists list_games_added_by_idx on public.list_games (added_by);
create index if not exists list_invites_to_idx on public.list_invites (to_user);
create index if not exists list_invites_from_idx on public.list_invites (from_user);
create index if not exists category_games_game_idx on public.category_games (game_id);
create index if not exists list_categories_category_idx on public.list_categories (category_id);

create or replace function public.limit_lists()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.lists where created_by = new.created_by) >= 50 then
    raise exception 'You have too many groups' using errcode = '54000';
  end if;
  return new;
end
$$;
create trigger lists_limit before insert on public.lists
  for each row execute function public.limit_lists();

create or replace function public.limit_list_members()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.list_members where list_id = new.list_id and user_id = new.user_id) then
    return new; -- already in: "on conflict do nothing" takes it from here
  end if;
  if (select count(*) from public.list_members where list_id = new.list_id) >= 50 then
    raise exception 'This group is full' using errcode = '54000';
  end if;
  if (select count(*) from public.list_members where user_id = new.user_id) >= 100 then
    raise exception 'You have too many groups' using errcode = '54000';
  end if;
  return new;
end
$$;
create trigger list_members_limit before insert on public.list_members
  for each row execute function public.limit_list_members();

create or replace function public.limit_list_games()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from (select distinct list_id from added) a
    where (select count(*) from public.list_games g where g.list_id = a.list_id) > 500
  ) then
    raise exception 'This group has too many games' using errcode = '54000';
  end if;
  return null;
end
$$;
create trigger list_games_limit after insert on public.list_games
  referencing new table as added
  for each statement execute function public.limit_list_games();

create or replace function public.limit_categories()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.categories where owner_id = new.owner_id) >= 100 then
    raise exception 'You have too many categories' using errcode = '54000';
  end if;
  return new;
end
$$;
create trigger categories_limit before insert on public.categories
  for each row execute function public.limit_categories();

-- Games typed by hand (no Steam or IGDB id). Steam imports are not limited here.
create or replace function public.limit_manual_games()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.igdb_id is null and new.steam_appid is null and new.created_by is not null and (
    select count(*) from public.games g
    where g.created_by = new.created_by and g.created_at > now() - interval '1 day'
      and g.igdb_id is null and g.steam_appid is null
  ) >= 100 then
    raise exception 'Slow down a little' using errcode = '54000';
  end if;
  return new;
end
$$;
create trigger games_manual_limit before insert on public.games
  for each row execute function public.limit_manual_games();

------------------------------------------------------------------------------------------
-- 4b. How often something may be tried
------------------------------------------------------------------------------------------

-- One row per "what:who". Unlogged: losing it in a crash only resets the counters.
create unlogged table public.rate_limits (
  key text primary key check (length(key) <= 200),
  started_at timestamptz not null default now(),
  hits int not null default 1
);
alter table public.rate_limits enable row level security; -- no policies: server only

-- Counts one try and says how many there were in this window and when it ends.
create or replace function public.take_limit(p_key text, p_seconds int)
returns table (hits int, seconds_left int)
language plpgsql security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if random() < 0.01 then
    delete from public.rate_limits where started_at < now() - interval '2 days';
  end if;
  return query
    insert into public.rate_limits as r (key) values (left(p_key, 200))
    on conflict (key) do update set
      hits = case when r.started_at <= now() - make_interval(secs => p_seconds) then 1 else least(r.hits, 1000000) + 1 end,
      started_at = case when r.started_at <= now() - make_interval(secs => p_seconds) then now() else r.started_at end
    returning r.hits,
      greatest(1, ceil(extract(epoch from r.started_at + make_interval(secs => p_seconds) - now())))::int;
end
$$;

------------------------------------------------------------------------------------------
-- 5. Security log
------------------------------------------------------------------------------------------

-- Never holds passwords, tokens, email addresses or IP addresses: "source" is a keyed
-- fingerprint of the address, enough to see that many events came from the same place.
create table public.security_events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  event text not null check (length(event) between 1 and 60),
  user_id uuid,
  source text check (length(source) <= 32),
  detail jsonb not null default '{}'
);
create index security_events_at_idx on public.security_events (at desc);
alter table public.security_events enable row level security; -- no policies: server only

create or replace function public.log_security_event(p_event text, p_user uuid, p_source text, p_detail jsonb)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into public.security_events (event, user_id, source, detail)
  values (left(p_event, 60), p_user, left(p_source, 32),
          case when pg_column_size(p_detail) <= 2000 then coalesce(p_detail, '{}') else '{"too_long": true}' end);
  -- Kept 30 days, and never more than the newest 20,000.
  if random() < 0.02 then
    delete from public.security_events
    where at < now() - interval '30 days'
       or id <= (select max(id) from public.security_events) - 20000;
  end if;
end
$$;

------------------------------------------------------------------------------------------
-- 6. Rules
------------------------------------------------------------------------------------------

-- Invite codes from the system's cryptographic random source.
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create or replace function public.new_invite_code()
returns text
language plpgsql volatile
set search_path = ''
as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; -- 31 letters
  code text;
  b int;
begin
  loop
    code := '';
    while length(code) < 9 loop
      b := get_byte(extensions.gen_random_bytes(1), 0);
      continue when b >= 248; -- 8 x 31, so every letter stays equally likely
      code := code || substr(alphabet, 1 + b % 31, 1);
      if length(code) = 4 then code := code || '-'; end if;
    end loop;
    exit when not exists (select 1 from public.lists l where l.invite_code = code);
  end loop;
  return code;
end
$$;

-- A game the creator hid stays hidden: a member could mark it played and then bring it back.
create or replace function public.set_list_game_status(p_list uuid, p_game bigint, p_status text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.require_member(p_list);
  v_is_creator boolean;
  v_lg public.list_games;
begin
  if p_status is null or p_status not in ('active', 'played', 'hidden') then
    raise exception 'Unknown status' using errcode = '22023';
  end if;
  select * into v_lg from public.list_games where list_id = p_list and game_id = p_game;
  if not found then
    raise exception 'Game not found in this list' using errcode = 'P0002';
  end if;
  select created_by = v_uid into v_is_creator from public.lists where id = p_list;
  if p_status = 'hidden' and not v_is_creator then
    raise exception 'Only the person who created the list can hide games' using errcode = '42501';
  end if;
  if v_lg.status = 'hidden' and not v_is_creator then
    raise exception 'Only the list creator can bring this game back' using errcode = '42501';
  end if;
  update public.list_games
  set status = p_status,
      played_at = case when p_status = 'played' then now() when p_status = 'active' then null else played_at end
  where list_id = p_list and game_id = p_game;
end
$$;

-- Takes someone out of a group: their linked categories and every invite they sent or were
-- waiting on. Games they added and everyone's scores stay.
create or replace function public.forget_member(p_list uuid, p_user uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  delete from public.list_categories lc
  using public.categories c
  where c.id = lc.category_id and lc.list_id = p_list and c.owner_id = p_user;
  delete from public.list_invites where list_id = p_list and (from_user = p_user or to_user = p_user);
  delete from public.list_members where list_id = p_list and user_id = p_user;
end
$$;

-- The creator can remove a member. The invite code changes too, so the old one can't be reused.
create or replace function public.remove_member(p_list uuid, p_user uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.require_member(p_list);
begin
  if not exists (select 1 from public.lists where id = p_list and created_by = v_uid) then
    raise exception 'Only the person who created the list can change this' using errcode = '42501';
  end if;
  if p_user is null or p_user = v_uid then
    raise exception 'Bad request' using errcode = '22023';
  end if;
  perform public.forget_member(p_list, p_user);
  update public.lists set invite_code = public.new_invite_code() where id = p_list;
end
$$;

create or replace function public.leave_list(p_list uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.require_member(p_list);
  v_next uuid;
begin
  perform public.forget_member(p_list, v_uid);
  select user_id into v_next from public.list_members where list_id = p_list order by joined_at limit 1;
  if v_next is null then
    delete from public.lists where id = p_list;
  else
    update public.lists set created_by = v_next where id = p_list and created_by = v_uid;
  end if;
end
$$;

-- Deleting an account used to delete every group that person created, for everyone in it.
-- The groups go to the member who joined first instead, as when a creator leaves.
create or replace function public.hand_over_groups()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.lists l set created_by = n.user_id
  from (
    select distinct on (m.list_id) m.list_id, m.user_id
    from public.list_members m
    join public.lists x on x.id = m.list_id
    where x.created_by = old.id and m.user_id <> old.id
    order by m.list_id, m.joined_at
  ) n
  where l.id = n.list_id;
  return old;
end
$$;
create trigger on_auth_user_deleted before delete on auth.users
  for each row execute function public.hand_over_groups();

-- When an invite was last emailed, so pressing Invite again never sends a second email.
alter table public.list_invites add column if not exists emailed_at timestamptz;

create or replace function public.invite_to_list(p_list uuid, p_user uuid)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.require_member(p_list);
begin
  if not public.can_invite(p_user) then
    raise exception 'You can only invite friends you can see here' using errcode = '42501';
  end if;
  if exists (select 1 from public.list_members where list_id = p_list and user_id = p_user) then
    return false;
  end if;
  -- An invite already waiting keeps its sender and its place.
  insert into public.list_invites (list_id, to_user, from_user) values (p_list, p_user, v_uid)
  on conflict (list_id, to_user) do nothing;
  return true;
end
$$;

-- Search inside Up Next. Names typed by hand show only to their author and people who share a
-- group with someone who has the game, so a stranger's text never reaches your search.
create or replace function public.search_games(p_query text, p_limit int default 10)
returns table (
  id bigint, title text, cover_url text, genres text[], release_year smallint,
  igdb_id bigint, steam_appid bigint, players bigint, match real
)
language sql stable security definer
set search_path = ''
as $$
  with q as (select public.title_key(left(p_query, 80)) as k),
  circle as (
    select auth.uid() as user_id
    union
    select b.user_id from public.list_members a
    join public.list_members b on b.list_id = a.list_id
    where a.user_id = auth.uid()
  )
  select g.id, g.title, g.cover_url, g.genres, g.release_year, g.igdb_id, g.steam_appid,
         (select count(*) from public.user_games ug where ug.game_id = g.id) as players,
         greatest(
           extensions.similarity(public.title_key(g.title), q.k),
           extensions.word_similarity(q.k, public.title_key(g.title)),
           case when public.title_key(g.title) like '%' || q.k || '%' then 0.9 else 0 end
         )::real as match
  from public.games g, q
  where q.k <> ''
    and (public.title_key(g.title) like '%' || q.k || '%'
         or extensions.word_similarity(q.k, public.title_key(g.title)) > 0.4
         or extensions.similarity(public.title_key(g.title), q.k) > 0.3)
    and (g.igdb_id is not null or g.steam_appid is not null
         or g.created_by = auth.uid()
         or exists (select 1 from public.user_games ug join circle c on c.user_id = ug.user_id where ug.game_id = g.id))
  order by match desc, players desc, g.title
  limit least(greatest(coalesce(p_limit, 10), 1), 30)
$$;

------------------------------------------------------------------------------------------
-- 7. A big group no longer weighs on the whole server
------------------------------------------------------------------------------------------

-- Same board, same rules, same output; only the way the scores are collected changed.
create or replace function public.list_board(p_list uuid)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.require_member(p_list);
  v_list public.lists;
  v_n int;
  v_needed int;
  v_seen timestamptz;
  v_include boolean;
  v_out jsonb;
begin
  select * into v_list from public.lists where id = p_list;
  select count(*) into v_n from public.list_members where list_id = p_list;
  select last_seen_at, include_played into v_seen, v_include from public.list_members where list_id = p_list and user_id = v_uid;
  v_needed := public.rank_threshold(v_n);

  with members as (
    select m.user_id, p.display_name, p.avatar_hue, p.avatar_url, m.joined_at
    from public.list_members m
    join public.profiles p on p.id = m.user_id
    where m.list_id = p_list
  ),
  lg as (
    select g.id, g.title, g.cover_url, g.genres, l.status, l.added_by, l.added_at, l.played_at,
           ap.display_name as added_by_name
    from public.list_games l
    join public.games g on g.id = l.game_id
    left join public.profiles ap on ap.id = l.added_by
    where l.list_id = p_list and l.status in ('active', 'played')
  ),
  ms as (
    select lg.id as game_id, mb.user_id, mb.display_name, mb.avatar_hue, mb.avatar_url, mb.joined_at,
           ug.before_score, ug.after_score, ug.can_play,
           (ug.before_score is not null or ug.after_score is not null) as scored,
           public.personal_score(ug.before_score, ug.after_score) as personal
    from lg
    cross join members mb
    left join public.user_games ug on ug.game_id = lg.id and ug.user_id = mb.user_id
  ),
  agg as (
    select lg.id, lg.title, lg.cover_url, lg.genres, lg.status, lg.added_by, lg.added_by_name,
           lg.added_at, lg.played_at,
           count(*) filter (where ms.scored) as scored_count,
           coalesce(bool_or(ms.scored and ms.user_id = v_uid), false) as me_scored,
           round(avg(ms.personal) filter (where ms.scored), 1) as group_score,
           count(*) filter (where ms.after_score is not null) as played_count,
           count(*) filter (where ms.scored and ms.after_score is null) as hype_count,
           avg(ms.after_score) as after_avg,
           coalesce(array_agg(ms.display_name order by ms.joined_at) filter (where ms.can_play = false), '{}') as cant_play,
           coalesce(bool_or(ms.user_id = v_uid and ms.can_play = false), false) as me_cant_play
    from lg
    join ms on ms.game_id = lg.id
    group by lg.id, lg.title, lg.cover_url, lg.genres, lg.status, lg.added_by, lg.added_by_name,
             lg.added_at, lg.played_at
  ),
  classified as (
    select a.*,
      case
        when a.status = 'played' then 'played'
        when v_list.playable_only and cardinality(a.cant_play) > 0 then 'blocked'
        when not a.me_scored then 'unscored'
        when a.scored_count < v_needed then 'waiting'
        else 'ranked'
      end as section,
      -- A played game can join the full ranking ("include played") on the same terms as the rest:
      -- you scored it, enough members scored it, and everyone can play it (when the filter is on).
      (a.status = 'played' and a.me_scored and a.scored_count >= v_needed
        and not (v_list.playable_only and cardinality(a.cant_play) > 0)) as played_rankable
    from agg a
  ),
  ranked as (
    select c.*,
      row_number() over (
        partition by c.section
        order by c.group_score desc nulls last, c.scored_count desc, c.after_avg desc nulls last, c.title
      ) as pos,
      case when c.section = 'ranked' or c.played_rankable then
        row_number() over (
          partition by (c.section = 'ranked' or c.played_rankable)
          order by c.group_score desc nulls last, c.scored_count desc, c.after_avg desc nulls last, c.title
        )
      end as pos_all
    from classified c
  ),
  -- Everyone's scores, once for all games. (They used to be collected again for every card,
  -- reading the whole table each time: a full group took seconds.)
  score_rows as (
    select s.game_id, jsonb_agg(jsonb_build_object(
                   'user_id', s.user_id,
                   'name', s.display_name,
                   'hue', s.avatar_hue,
                   'avatar_url', s.avatar_url,
                   'is_me', s.user_id = v_uid,
                   'before', s.before_score,
                   'after', s.after_score,
                   'personal', s.personal,
                   'tag', case when not s.scored then null
                               when s.after_score is not null then 'played' else 'hype' end
                 ) order by (s.user_id <> v_uid), s.joined_at) as scores
    from ms s group by s.game_id
  ),
  cards as (
    select r.section, r.pos, r.pos_all, r.me_scored, r.added_at, r.played_at,
      jsonb_build_object(
        'id', r.id,
        'title', r.title,
        'cover_url', r.cover_url,
        'genres', to_jsonb(r.genres),
        'status', r.status,
        'added_by', r.added_by,
        'added_by_name', r.added_by_name,
        'added_at', r.added_at,
        'played_at', r.played_at,
        'is_new', r.status = 'active' and r.added_at > v_seen and r.added_by is distinct from v_uid,
        'scored_count', r.scored_count,
        'member_count', v_n,
        'needed', v_needed,
        'me_scored', r.me_scored,
        'cant_play', to_jsonb(r.cant_play),
        'rank', case when r.section = 'ranked' then r.pos end,
        'group_score', case when r.me_scored then r.group_score end,
        'played_count', case when r.me_scored then r.played_count end,
        'hype_count', case when r.me_scored then r.hype_count end,
        'scores', case when r.me_scored then sr.scores end
      ) as card
    from ranked r
    left join score_rows sr on sr.game_id = r.id
  )
  select jsonb_build_object(
    'list', jsonb_build_object(
      'id', v_list.id,
      'name', v_list.name,
      'invite_code', v_list.invite_code,
      'playable_only', v_list.playable_only,
      'created_by', v_list.created_by,
      'is_creator', v_list.created_by = v_uid,
      'member_count', v_n,
      'needed', v_needed,
      'image_version', (extract(epoch from v_list.image_updated_at) * 1000)::bigint,
      'include_played', coalesce(v_include, false)
    ),
    'members', (
      select jsonb_agg(jsonb_build_object(
               'id', mb.user_id, 'name', mb.display_name, 'hue', mb.avatar_hue,
               'avatar_url', mb.avatar_url, 'is_me', mb.user_id = v_uid,
               'is_creator', mb.user_id = v_list.created_by
             ) order by (mb.user_id <> v_uid), mb.joined_at)
      from members mb
    ),
    'ranked', coalesce((select jsonb_agg(card order by pos) from cards where section = 'ranked'), '[]'),
    -- Unplayed and played games in one ranking, for members who switched "Played games" on.
    'ranked_all', coalesce((select jsonb_agg(card || jsonb_build_object('rank', pos_all) order by pos_all)
                            from cards where pos_all is not null), '[]'),
    'waiting', coalesce((select jsonb_agg(card order by pos) from cards where section = 'waiting'), '[]'),
    'blocked', coalesce((select jsonb_agg(card order by added_at desc) from cards where section = 'blocked'), '[]'),
    'needs_score', coalesce((select jsonb_agg(card order by added_at desc) from cards
                             where section in ('unscored', 'blocked') and not me_scored), '[]'),
    'played', coalesce((select jsonb_agg(card order by (card ->> 'group_score')::numeric desc nulls last, played_at desc)
                        from cards where section = 'played'), '[]'),
    'linked_categories', coalesce((
      select jsonb_agg(jsonb_build_object(
               'category_id', c.id, 'name', c.name, 'owner_id', c.owner_id,
               'owner_name', op.display_name, 'mine', c.owner_id = v_uid,
               'game_count', (select count(*) from public.category_games cg where cg.category_id = c.id)
             ) order by c.name)
      from public.list_categories lc
      join public.categories c on c.id = lc.category_id
      join public.profiles op on op.id = c.owner_id
      where lc.list_id = p_list
    ), '[]'),
    'hidden', case when v_list.created_by = v_uid then coalesce((
      select jsonb_agg(jsonb_build_object('id', g.id, 'title', g.title, 'cover_url', g.cover_url) order by g.title)
      from public.list_games l join public.games g on g.id = l.game_id
      where l.list_id = p_list and l.status = 'hidden'
    ), '[]') else '[]' end
  ) into v_out;

  return v_out;
end
$$;

-- The new functions above start closed too (this also covers databases whose defaults differ).
revoke all on all functions in schema public from public, anon, authenticated;
revoke all on all tables in schema public from anon, authenticated;
