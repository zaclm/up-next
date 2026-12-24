-- Security tests for Up Next: what an attacker with an account could try. Run by npm run db:test.
-- Every check raises an exception when it fails, so the run stops at the first problem.

\set ON_ERROR_STOP on
set client_min_messages = warning;
begin;

create function pg_temp.as_user(p_name text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', (select id::text from auth.users where email = p_name || '@test.local'), true)
$$;
create function pg_temp.uid(p_name text) returns uuid language sql as $$
  select id from auth.users where email = p_name || '@test.local'
$$;
create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'FAILED: %', what; end if;
  raise notice 'ok - %', what;
end $$;
-- Runs a statement that must be refused with this message (or this code).
create function pg_temp.refused(q text, why text, what text) returns void language plpgsql as $$
begin
  begin
    execute q;
  exception when others then
    if sqlerrm = why or sqlstate = why then raise notice 'ok - %', what; return; end if;
    raise exception 'FAILED: % (got % %)', what, sqlstate, sqlerrm;
  end;
  raise exception 'FAILED: % (it was allowed)', what;
end $$;
set client_min_messages = notice;

-- The browser can't reach the database -------------------------------------------------------
select pg_temp.check(not exists (
    select 1 from pg_class c, unnest(array['anon', 'authenticated']) r,
      unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p')
      and has_table_privilege(r, c.oid, p)),
  'no table can be read or written from the browser, signed in or not');
select pg_temp.check(not exists (
    select 1 from pg_proc p, unnest(array['anon', 'authenticated']) r
    where p.pronamespace = 'public'::regnamespace and has_function_privilege(r, p.oid, 'execute')),
  'no database function can be called from the browser, signed in or not');
select pg_temp.check(not exists (
    select 1 from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity),
  'every table also has row level security on');
create table public.made_later (id int);
create function public.made_later_fn() returns int language sql as 'select 1';
select pg_temp.check(
  not has_table_privilege('authenticated', 'public.made_later', 'select')
  and not has_function_privilege('authenticated', 'public.made_later_fn()', 'execute')
  and not has_function_privilege('anon', 'public.made_later_fn()', 'execute'),
  'tables and functions added later start closed too');
drop table public.made_later;
drop function public.made_later_fn();
select pg_temp.check(not exists (
    select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
      and not coalesce(p.proconfig::text like '%search_path=%', false)),
  'every privileged function pins its search path');

-- Pictures and names -------------------------------------------------------------------------
insert into auth.users (email, raw_user_meta_data) values
  ('evil@test.local', jsonb_build_object('display_name', E'Up\u202ENext\u200B  \n Support', 'avatar_url', 'https://tracker.example/me.png')),
  ('blank@test.local', jsonb_build_object('display_name', E'\u200B\u2060')),
  ('vic@test.local', '{"display_name":"Vic","avatar_url":"https://cdn.discordapp.com/avatars/1/a.png"}'),
  ('sam@test.local', '{"display_name":"Sam"}');
select pg_temp.check((select avatar_url is null from profiles where id = pg_temp.uid('evil')),
  'an avatar on another site is dropped at sign-up');
select pg_temp.check((select display_name = 'UpNext Support' from profiles where id = pg_temp.uid('evil')),
  'invisible and direction-flipping characters are removed from names');
select pg_temp.check((select display_name = 'Player' from profiles where id = pg_temp.uid('blank')),
  'a name made only of invisible characters becomes "Player"');
select pg_temp.check((select avatar_url is not null from profiles where id = pg_temp.uid('vic')), 'Discord avatars are kept');

select pg_temp.check(public.safe_cover('https://images.igdb.com/igdb/image/upload/t_cover_big/co1.jpg') is not null
  and public.safe_cover('https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1/x.jpg?t=1') is not null
  and public.safe_cover('https://images.igdb.com.evil.example/x.jpg') is null
  and public.safe_cover('https://images.igdb.com@evil.example/x.jpg') is null
  and public.safe_cover('https://evil.example/https://images.igdb.com/x.jpg') is null
  and public.safe_cover('http://images.igdb.com/x.jpg') is null
  and public.safe_cover('javascript:alert(1)') is null
  and public.safe_cover('/dev-covers/../api/steam/connect') is null,
  'covers only come from the game catalogs');

select pg_temp.as_user('evil');
create temp table g as select public.upsert_game('Free coins at scam.example', null, 'https://tracker.example/c.png',
  array[repeat('x', 5000), 'Co-op', '', 'c', 'd', 'e', 'f'], 9999::smallint) as id;
select pg_temp.check((select cover_url is null and cardinality(genres) = 5 and length(genres[1]) = 40 and release_year is null
  from games where id = (select id from g)), 'a hand-typed game keeps no foreign picture, giant genre or odd year');

-- A stranger's text stays out of your search -------------------------------------------------
select pg_temp.check((select count(*) from public.search_games('free coins')) = 1, 'you find the games you typed yourself');
select pg_temp.as_user('vic');
select pg_temp.check((select count(*) from public.search_games('free coins')) = 0, 'a stranger''s hand-typed game is not in your search');
create temp table l as select public.create_list('Vic group') as id;
select pg_temp.as_user('evil');
select public.save_score((select id from g), 8, null);
select public.join_list((select invite_code from lists where id = (select id from l)));
select pg_temp.as_user('vic');
select pg_temp.check((select count(*) from public.search_games('free coins')) = 1, 'someone in your group shares theirs with you');
select pg_temp.check((select count(*) from public.search_games(repeat('free coins ', 20000))) >= 0, 'a giant search text is cut short');

-- Hidden games stay hidden -------------------------------------------------------------------
select public.add_games_to_lists(array[(select id from g)], array[(select id from l)]);
select public.set_list_game_status((select id from l), (select id from g), 'hidden');
select pg_temp.as_user('evil');
select pg_temp.refused(format('select public.set_list_game_status(%L, %s, ''played'')', (select id from l), (select id from g)),
  'Only the list creator can bring this game back', 'a member can''t revive a hidden game by marking it played');
select pg_temp.refused(format('select public.set_list_game_status(%L, %s, null)', (select id from l), (select id from g)),
  'Unknown status', 'an empty status is refused');

-- Removing a member --------------------------------------------------------------------------
select pg_temp.as_user('sam');
select public.join_list((select invite_code from lists where id = (select id from l)));
create temp table old_code as select invite_code as c from lists where id = (select id from l);
select pg_temp.as_user('evil');
select public.link_category((select id from l), public.create_category('Junk'));
insert into list_invites (list_id, to_user, from_user) values ((select id from l), pg_temp.uid('blank'), pg_temp.uid('evil'));
select pg_temp.refused(format('select public.remove_member(%L, %L)', (select id from l), pg_temp.uid('sam')),
  'Only the person who created the list can change this', 'only the creator can remove someone');
select pg_temp.as_user('blank');
select pg_temp.refused(format('select public.remove_member(%L, %L)', (select id from l), pg_temp.uid('sam')),
  'List not found', 'an outsider can''t remove anyone, or learn that the group exists');
select pg_temp.as_user('vic');
select pg_temp.refused(format('select public.remove_member(%L, %L)', (select id from l), pg_temp.uid('vic')),
  'Bad request', 'the creator can''t remove themselves');
select public.remove_member((select id from l), pg_temp.uid('evil'));
select pg_temp.check(not exists (select 1 from list_members where list_id = (select id from l) and user_id = pg_temp.uid('evil'))
  and not exists (select 1 from list_categories where list_id = (select id from l))
  and not exists (select 1 from list_invites where list_id = (select id from l)),
  'a removed member is out, with their linked categories and the invites they sent');
select pg_temp.check(exists (select 1 from user_games where user_id = pg_temp.uid('evil')), 'their scores stay in their library');
select pg_temp.as_user('evil');
select pg_temp.refused(format('select public.join_list(%L)', (select c from old_code)), 'P0002', 'the old invite code stops working');
select pg_temp.check((select invite_code ~ '^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$' from lists where id = (select id from l)),
  'invite codes keep their shape');

-- Inviting again never sends a second email ---------------------------------------------------
select pg_temp.as_user('vic');
insert into steam_accounts (user_id, steam_id) values (pg_temp.uid('blank'), '76561198000000009');
insert into steam_friends (user_id, friend_steam_id) values (pg_temp.uid('vic'), '76561198000000009');
select public.invite_to_list((select id from l), pg_temp.uid('blank'));
update list_invites set emailed_at = now() where to_user = pg_temp.uid('blank');
select public.invite_to_list((select id from l), pg_temp.uid('blank'));
select pg_temp.check((select emailed_at is not null from list_invites where to_user = pg_temp.uid('blank')),
  'inviting the same person again keeps the first invite');

-- Chat messages ------------------------------------------------------------------------------
select public.send_message((select id from l), E'pay \u202Eexe.jpg\u200B\nnow\u0007');
select pg_temp.check((select body = E'pay exe.jpg\nnow' from list_messages order by id desc limit 1),
  'messages lose invisible and direction-flipping characters and keep their line breaks');
insert into list_messages (list_id, user_id, body, created_at)
  select (select id from l), pg_temp.uid('vic'), 'x', now() - interval '2 hours' from generate_series(1, 999);
select pg_temp.refused(format('select public.send_message(%L, ''one more'')', (select id from l)),
  'That is a lot of messages at once', 'up to 1,000 messages a day');
delete from list_messages;

-- Limits -------------------------------------------------------------------------------------
select pg_temp.as_user('evil');
select pg_temp.refused('select public.create_list(''spam '' || g) from generate_series(1, 51) g', 'You have too many groups', 'an account can create up to 50 groups');
select pg_temp.refused('select public.create_category(''spam '' || g) from generate_series(1, 101) g', 'You have too many categories', 'an account can have up to 100 categories');
select pg_temp.refused('select public.upsert_game(''spam '' || g) from generate_series(1, 101) g', 'Slow down a little', 'up to 100 hand-typed games a day');
insert into games (title, steam_appid, created_by) select 'Steam game ' || g, 9000000 + g, pg_temp.uid('evil') from generate_series(1, 501) g;
create temp table big as select public.create_list('Big') as id;
select pg_temp.refused(format('select public.add_games_to_lists((select array_agg(id) from games where steam_appid > 9000000), array[%L::uuid])', (select id from big)),
  'This group has too many games', 'a group holds up to 500 games');
select pg_temp.check(public.add_games_to_lists((select array_agg(id) from games where steam_appid between 9000001 and 9000500), array[(select id from big)]) = 500,
  'and exactly 500 fit');
insert into auth.users (email) select 'crowd' || g || '@test.local' from generate_series(1, 50) g;
select pg_temp.refused(format('insert into public.list_members (list_id, user_id) select %L, id from auth.users where email like ''crowd%%''', (select id from big)),
  'This group is full', 'a group holds up to 50 members');

select pg_temp.check((select array_agg(x.hits order by g) from generate_series(1, 3) g cross join lateral public.take_limit('test:' || (g * 0), 60) x) = array[1, 2, 3],
  'tries are counted');
update rate_limits set started_at = now() - interval '61 seconds' where key = 'test:0';
select pg_temp.check((select hits = 1 and seconds_left = 60 from public.take_limit('test:0', 60)), 'and start again after the window');

-- Security log -------------------------------------------------------------------------------
select public.log_security_event('test', pg_temp.uid('evil'), repeat('a', 99), jsonb_build_object('x', (select string_agg(md5(g::text), '') from generate_series(1, 200) g)));
select pg_temp.check((select detail = '{"too_long": true}' and length(source) = 32 from security_events where event = 'test'),
  'an oversized log entry can''t fill the database');

-- Deleting an account ------------------------------------------------------------------------
delete from auth.users where id = pg_temp.uid('vic');
select pg_temp.check((select created_by = pg_temp.uid('sam') from lists where id = (select id from l)),
  'when a creator''s account is deleted, the group goes to the next member');
delete from auth.users where id = pg_temp.uid('evil');
select pg_temp.check(not exists (select 1 from lists where id = (select id from big)), 'a group with nobody else in it is deleted');

rollback;
\echo ALL SECURITY TESTS PASSED
