-- Only an anonymous invalidation counter is published. Private account content
-- remains invisible to this signal and is refreshed via caller-scoped polling.
create table if not exists public.student_section_badge_signal_v1(
 singleton boolean primary key default true check(singleton),revision bigint not null default 0
);
insert into public.student_section_badge_signal_v1(singleton) values(true) on conflict do nothing;
alter table public.student_section_badge_signal_v1 enable row level security;
revoke all on public.student_section_badge_signal_v1 from public,anon,authenticated;
grant select on public.student_section_badge_signal_v1 to authenticated;
create policy student_section_signal_read_v1 on public.student_section_badge_signal_v1 for select to authenticated using((select auth.uid()) is not null);
create or replace function student_section_badge_private.invalidate_reel_badges_v1()
returns trigger language plpgsql security definer set search_path='' as $$
declare before_visible boolean:=false; after_visible boolean:=false; actor uuid;
begin
 if tg_op<>'INSERT' then before_visible:=old.state='ready' and not coalesce(old.review_pending,false);actor:=old.user_id;end if;
 if tg_op<>'DELETE' then after_visible:=new.state='ready' and not coalesce(new.review_pending,false);actor:=new.user_id;end if;
 if before_visible is distinct from after_visible and exists(select 1 from public.profiles p where p.id=actor and p.account_status='public') then
  update public.student_section_badge_signal_v1 set revision=revision+1 where singleton;end if;
 return null;
end $$;
create or replace function student_section_badge_private.invalidate_post_badges_v1()
returns trigger language plpgsql security definer set search_path='' as $$
declare before_visible boolean:=false;after_visible boolean:=false;actor uuid;
begin
 if tg_op<>'INSERT' then before_visible:=coalesce(old.moderation_status='approved' and old.deleted_at is null,false);actor:=old.user_id;end if;
 if tg_op<>'DELETE' then after_visible:=coalesce(new.moderation_status='approved' and new.deleted_at is null,false);actor:=new.user_id;end if;
 if before_visible is distinct from after_visible and exists(select 1 from public.profiles p where p.id=actor and p.account_status='public') then
  update public.student_section_badge_signal_v1 set revision=revision+1 where singleton;end if;
 return null;
end $$;
revoke all on function student_section_badge_private.invalidate_reel_badges_v1(),student_section_badge_private.invalidate_post_badges_v1() from public,anon,authenticated;
create trigger student_reel_badge_signal_v1 after insert or update of state,review_pending or delete on student_reels_v2_private.reels for each row execute function student_section_badge_private.invalidate_reel_badges_v1();
create trigger student_post_badge_signal_v1 after insert or update of moderation_status,deleted_at or delete on public.posts for each row execute function student_section_badge_private.invalidate_post_badges_v1();
do $$begin
 if exists(select 1 from pg_catalog.pg_publication where pubname='supabase_realtime') and not exists(select 1 from pg_catalog.pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='student_section_badge_signal_v1') then alter publication supabase_realtime add table public.student_section_badge_signal_v1;end if;
end $$;
