-- Server-only MyMemory configuration. No email, text, translated content or real account data is embedded in this migration.
insert into public.student_preview_flags_v1(feature_key,name,description,state)
values('translation_mymemory','الترجمة الأونلاين المجانية','ترجمة عربية وإنجليزية عبر MyMemory ضمن الحصة المجانية؛ إيقافها لا يلغي الترجمة المحلية.','active')
on conflict(feature_key) do nothing;
create schema if not exists student_translation_private;
revoke all on schema student_translation_private from public,anon,authenticated;
create table if not exists student_translation_private.config(
 singleton boolean primary key default true check(singleton),
 contact_email text check(contact_email is null or (length(contact_email)<=254 and contact_email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$')),
 daily_limit integer not null default 50000 check(daily_limit between 1 and 50000),
 enabled boolean not null default true
);
insert into student_translation_private.config(singleton) values(true) on conflict do nothing;
create table if not exists student_translation_private.daily_budget(
 day_utc date primary key,
 reserved_units integer not null check(reserved_units between 0 and 50000)
);
alter table student_translation_private.config enable row level security;
alter table student_translation_private.daily_budget enable row level security;
revoke all on student_translation_private.config,student_translation_private.daily_budget from public,anon,authenticated;
-- Unicode characters are reserved against the provider's free allowance; UTF-8 byte limit is enforced in the authenticated Edge function.
-- Never refund failed/aborted requests: the provider may have counted them.
create or replace function public.student_translation_reserve_v1(p_user uuid,p_chars integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare cfg student_translation_private.config%rowtype; d date:=(clock_timestamp() at time zone 'UTC')::date; reserved integer;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'translation_service_only' using errcode='42501';end if;
 if p_user is null or not exists(select 1 from auth.users u where u.id=p_user and (u.banned_until is null or u.banned_until<=now()) and u.deleted_at is null) then
  return jsonb_build_object('allowed',false,'reason','unauthorized');
 end if;
 if not student_earned_verification_private.flag_enabled('translation') or not student_earned_verification_private.flag_enabled('translation_mymemory') then return jsonb_build_object('allowed',false,'reason','disabled');end if;
 if p_chars is null or p_chars not between 1 and 500 then return jsonb_build_object('allowed',false,'reason','invalid_size');end if;
 select * into cfg from student_translation_private.config where singleton for share;
 if not found or not cfg.enabled or cfg.contact_email is null then return jsonb_build_object('allowed',false,'reason','unavailable');end if;
 if p_chars>cfg.daily_limit then return jsonb_build_object('allowed',false,'reason','quota');end if;
 insert into student_translation_private.daily_budget as budget(day_utc,reserved_units) values(d,p_chars)
 on conflict(day_utc) do update set reserved_units=budget.reserved_units+excluded.reserved_units
 where budget.reserved_units+excluded.reserved_units<=cfg.daily_limit
 returning reserved_units into reserved;
 if not found then return jsonb_build_object('allowed',false,'reason','quota');end if;
 return jsonb_build_object('allowed',true,'de',cfg.contact_email);
end $$;
revoke all on function public.student_translation_reserve_v1(uuid,integer) from public,anon,authenticated;
grant execute on function public.student_translation_reserve_v1(uuid,integer) to service_role;
notify pgrst,'reload schema';
-- Owner provisions contact_email in this private singleton through a separate authorized administrative step.
