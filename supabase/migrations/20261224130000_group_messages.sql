-- Phase 6: short text messages in a group's chat.
--   * Only members read a group's messages; they are written and deleted only through the
--     functions below, which check the caller.
--   * You can delete your own message; the group's creator can delete any.
--   * Run after the security hardening (20261224120000).
--   * Unread messages count towards the red dot, next to new games.

create table public.list_messages (
  id bigint generated always as identity primary key,
  list_id uuid not null references public.lists (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
create index list_messages_list_idx on public.list_messages (list_id, id desc);
create index list_messages_user_idx on public.list_messages (user_id, created_at desc);

alter table public.list_messages enable row level security;
create policy "messages in groups you are in" on public.list_messages
  for select to authenticated using (public.is_list_member(list_id));

-- Writes one message. Line breaks are kept, but never more than one empty line in a row.
create or replace function public.send_message(p_list uuid, p_body text)
returns bigint
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.require_member(p_list);
  v_body text := regexp_replace(replace(coalesce(p_body, ''), E'\r', ''), E'\n{3,}', E'\n\n', 'g');
  v_id bigint;
begin
  -- As in clean_text, but line breaks stay: no control, zero-width or direction-flipping characters.
  v_body := regexp_replace(v_body, E'[\u200B\u2060\uFEFF\u202A-\u202E\u2066-\u2069\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]', '', 'g');
  v_body := regexp_replace(v_body, '^\s+|\s+$', '', 'g');
  if v_body = '' then
    raise exception 'Write something first' using errcode = '22023';
  end if;
  if char_length(v_body) > 500 then
    raise exception 'A message can be up to 500 characters' using errcode = '22023';
  end if;
  if (select count(*) from public.list_messages m
      where m.user_id = v_uid and m.created_at > now() - interval '1 minute') >= 20
     or (select count(*) from public.list_messages m
         where m.user_id = v_uid and m.created_at > now() - interval '1 day') >= 1000 then
    raise exception 'That is a lot of messages at once' using errcode = '54000';
  end if;
  insert into public.list_messages (list_id, user_id, body) values (p_list, v_uid, v_body)
  returning id into v_id;
  return v_id;
end
$$;

create or replace function public.delete_message(p_message bigint)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.require_user();
  v_msg public.list_messages;
begin
  -- Same answer for a message that is gone and one in a group you're not in.
  select m.* into v_msg from public.list_messages m
  where m.id = p_message and public.is_list_member(m.list_id);
  if not found then
    raise exception 'Message not found' using errcode = 'P0002';
  end if;
  if v_msg.user_id <> v_uid
     and not exists (select 1 from public.lists l where l.id = v_msg.list_id and l.created_by = v_uid) then
    raise exception 'Only the person who wrote it can delete it' using errcode = '42501';
  end if;
  delete from public.list_messages where id = p_message;
end
$$;

-- The latest messages of a group, oldest first. Someone who left keeps their name on theirs.
create or replace function public.list_messages_of(p_list uuid, p_limit int default 200)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.require_member(p_list);
  v_limit int := least(greatest(coalesce(p_limit, 200), 1), 2000);
  v_seen timestamptz;
  v_creator boolean;
begin
  select last_seen_at into v_seen from public.list_members where list_id = p_list and user_id = v_uid;
  select created_by = v_uid into v_creator from public.lists where id = p_list;
  return (
    with latest as (
      select m.* from public.list_messages m where m.list_id = p_list order by m.id desc limit v_limit
    )
    select jsonb_build_object(
      'has_more', (select count(*) from public.list_messages m where m.list_id = p_list) > v_limit,
      'messages', coalesce(jsonb_agg(jsonb_build_object(
        'id', x.id, 'body', x.body, 'at', x.created_at,
        'user_id', x.user_id, 'name', p.display_name, 'hue', p.avatar_hue, 'avatar_url', p.avatar_url,
        'is_me', x.user_id = v_uid,
        'is_new', x.created_at > v_seen and x.user_id <> v_uid,
        'can_delete', v_creator or x.user_id = v_uid
      ) order by x.id), '[]'))
    from latest x
    join public.profiles p on p.id = x.user_id
  );
end
$$;

-- Same as before, plus how many messages friends wrote since you last opened each group.
create or replace function public.my_lists()
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.require_user();
  v_out jsonb := '[]';
  r record;
  b jsonb;
begin
  for r in
    select l.id, m.joined_at, m.last_seen_at
    from public.list_members m join public.lists l on l.id = m.list_id
    where m.user_id = v_uid
    order by m.joined_at
  loop
    b := public.list_board(r.id);
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'id', r.id,
      'name', b -> 'list' ->> 'name',
      'member_count', (b -> 'list' ->> 'member_count')::int,
      'members', b -> 'members',
      'needs_score', jsonb_array_length(b -> 'needs_score'),
      'next', b -> 'ranked' -> 0,
      'image_version', b -> 'list' -> 'image_version',
      'new_count', (
        select count(*) from public.list_games lg
        where lg.list_id = r.id and lg.status = 'active'
          and lg.added_at > r.last_seen_at and lg.added_by is distinct from v_uid
      ),
      'new_messages', (
        select count(*) from public.list_messages lm
        where lm.list_id = r.id and lm.created_at > r.last_seen_at and lm.user_id <> v_uid
      )
    ));
  end loop;
  return v_out;
end
$$;

-- Server only, like everything else (see SECURITY.md): the browser never calls these directly.
revoke all on public.list_messages from anon, authenticated;
revoke all on function
  public.send_message(uuid, text),
  public.delete_message(bigint),
  public.list_messages_of(uuid, int),
  public.my_lists()
from public, anon, authenticated;
