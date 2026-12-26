-- Home news: publish only recent, genuinely completed, server-scored friend rounds.
-- Bot games currently run locally and MUST NOT generate public win claims.
-- Run after preview-games-multiplayer and preview-games-safety.
begin;

insert into public.student_preview_flags_v1(feature_key,name,description,state)
values ('home_game_activity','نشاط الألعاب في شريط الأخبار','نتائج الفوز الموثقة للحسابات العامة التي اختارت المشاركة','active')
on conflict(feature_key) do nothing;

create table if not exists student_preview_games_private.public_activity_consent (
  user_id uuid primary key references auth.users(id) on delete cascade,
  shared_since timestamptz not null default clock_timestamp()
);
alter table student_preview_games_private.public_activity_consent enable row level security;
revoke all on student_preview_games_private.public_activity_consent from public,anon,authenticated;

-- No activity/notification rows or public match details are created. Read the
-- existing server-protected summary index; bound the candidate set and age.
create index if not exists preview_game_recent_wins_idx
on public.student_preview_game_matches_v1(updated_at desc)
where status='finished' and starts_at is not null
and inviter_score<>invitee_score and inviter_answered>0 and invitee_answered>0;

create or replace function student_preview_games_private.public_activity_enabled()
returns boolean language sql stable set search_path='' as $$
 select count(*)=2 from public.student_preview_flags_v1 f
 where f.feature_key in ('home_game_activity','home_news_ticker')
   and (f.state='active' or (f.state='scheduled' and f.launch_at<=statement_timestamp()));
$$;
revoke all on function student_preview_games_private.public_activity_enabled() from public,anon,authenticated;

-- A switch to private (even from the legacy app) revokes sharing immediately.
-- Returning to public requires an explicit new opt-in, never exposes old wins.
create or replace function student_preview_games_private.revoke_private_game_activity()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 delete from student_preview_games_private.public_activity_consent c where c.user_id=new.id;
 return new;
end $$;
revoke all on function student_preview_games_private.revoke_private_game_activity() from public,anon,authenticated;
drop trigger if exists student_game_activity_privacy on public.profiles;
create trigger student_game_activity_privacy after update of account_status on public.profiles
 for each row when(old.account_status is distinct from new.account_status and new.account_status is distinct from 'public')
 execute function student_preview_games_private.revoke_private_game_activity();

create or replace function public.student_preview_game_activity_preference_v1()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare m uuid:=student_preview_games_private.me(); eligible boolean;
begin
 select coalesce(p.account_status='public',false) into eligible from public.profiles p where p.id=m;
 return jsonb_build_object('eligible',coalesce(eligible,false),'shared',coalesce(eligible,false) and exists(
   select 1 from student_preview_games_private.public_activity_consent c where c.user_id=m));
end $$;

create or replace function public.student_preview_game_set_activity_shared_v1(p_shared boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare m uuid:=student_preview_games_private.me(); eligible boolean;
begin
 if p_shared is null then raise exception 'game_activity_invalid' using errcode='22023';end if;
 -- Serialize consent against the profile privacy update; its trigger clears old consent.
 select coalesce(p.account_status='public',false) into eligible from public.profiles p where p.id=m for share;
 if p_shared then
   if not coalesce(eligible,false) then raise exception 'game_activity_public_only' using errcode='42501';end if;
   if not student_preview_games_private.public_activity_enabled() then raise exception 'game_activity_disabled' using errcode='42501';end if;
   insert into student_preview_games_private.public_activity_consent(user_id) values(m) on conflict(user_id) do nothing;
 else
   delete from student_preview_games_private.public_activity_consent c where c.user_id=m;
 end if;
 return public.student_preview_game_activity_preference_v1();
end $$;

create or replace function public.student_preview_recent_game_wins_v1()
returns table(winner_name text,mode text,opponent_kind text)
language plpgsql stable security definer set search_path='' as $$
declare m uuid:=student_preview_games_private.me();
begin
 if not student_preview_games_private.public_activity_enabled() then return; end if;
 return query
 with recent as (
   select g.id,g.mode,g.updated_at,
     case when g.inviter_score>g.invitee_score then g.inviter_id else g.invitee_id end winner_id
   from public.student_preview_game_matches_v1 g
   where g.status='finished' and g.starts_at is not null and g.inviter_score<>g.invitee_score
     and g.inviter_answered>0 and g.invitee_answered>0
     and g.updated_at between statement_timestamp()-interval '6 hours' and statement_timestamp()
   order by g.updated_at desc,g.id limit 250
 ), permitted as (
   select left(btrim(p.full_name),80) winner_name,r.mode,r.updated_at,r.id,
     row_number() over(partition by r.winner_id order by r.updated_at desc,r.id) newer
   from recent r
   join student_preview_games_private.public_activity_consent c on c.user_id=r.winner_id and c.shared_since<=r.updated_at
   join public.profiles p on p.id=r.winner_id and p.account_status='public'
   join auth.users u on u.id=r.winner_id
   where char_length(btrim(coalesce(p.full_name,'')))>=2
     and (u.banned_until is null or u.banned_until<=statement_timestamp())
     and (p.id=m or not coalesce(public.student_is_blocked_with(p.id),true))
 )
 select r.winner_name,r.mode,'friend'::text from permitted r
 where r.newer=1 order by r.updated_at desc,r.id limit 8;
end $$;
revoke all on function public.student_preview_game_activity_preference_v1(),
 public.student_preview_game_set_activity_shared_v1(boolean), public.student_preview_recent_game_wins_v1()
 from public,anon,authenticated;
grant execute on function public.student_preview_game_activity_preference_v1(),
 public.student_preview_game_set_activity_shared_v1(boolean), public.student_preview_recent_game_wins_v1()
 to authenticated;

commit;
