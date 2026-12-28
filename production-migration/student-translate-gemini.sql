-- Gemini translation is disabled until a real, unbilled Free-tier project is confirmed.
-- No API keys, prompts, account details, or provider response data are stored here.
insert into public.student_preview_flags_v1(feature_key,name,description,state,message)
values('translation_gemini','الترجمة الذكية عبر Gemini','الأولوية للترجمة المجانية باستخدام Gemini 3.5 Flash-Lite، ثم MyMemory أو الترجمة المحلية.','coming_soon','بانتظار إعداد مفتاح مشروع Gemini المجاني والتحقق من عدم تفعيل الفوترة.')
on conflict(feature_key) do nothing;
create schema if not exists student_gemini_private;
revoke all on schema student_gemini_private from public,anon,authenticated;
create table if not exists student_gemini_private.quota_config(
 singleton boolean primary key default true check(singleton),
 daily_requests integer not null default 100 check(daily_requests between 1 and 1000),
 daily_chars integer not null default 50000 check(daily_chars between 1 and 200000),
 enabled boolean not null default true
);
insert into student_gemini_private.quota_config(singleton) values(true) on conflict do nothing;
create table if not exists student_gemini_private.daily_budget(
 day_utc date primary key,
 reserved_requests integer not null check(reserved_requests between 0 and 1000),
 reserved_chars integer not null check(reserved_chars between 0 and 200000)
);
alter table student_gemini_private.quota_config enable row level security;
alter table student_gemini_private.daily_budget enable row level security;
revoke all on student_gemini_private.quota_config,student_gemini_private.daily_budget from public,anon,authenticated;
-- Local conservative cap, not a claim about Google's per-project provider quota.
-- Failed requests are not refunded because Google may have processed them.
create or replace function public.student_translation_gemini_reserve_v1(p_user uuid,p_chars integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare cfg student_gemini_private.quota_config%rowtype; d date:=(clock_timestamp() at time zone 'UTC')::date; requests integer;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'translation_service_only' using errcode='42501';end if;
 if p_user is null or not exists(select 1 from auth.users u where u.id=p_user and (u.banned_until is null or u.banned_until<=now()) and u.deleted_at is null) then
  return jsonb_build_object('allowed',false,'reason','unauthorized');
 end if;
 if not student_earned_verification_private.flag_enabled('translation') or not student_earned_verification_private.flag_enabled('translation_gemini') then
  return jsonb_build_object('allowed',false,'reason','disabled');
 end if;
 if p_chars is null or p_chars not between 1 and 2000 then return jsonb_build_object('allowed',false,'reason','invalid_size');end if;
 select * into cfg from student_gemini_private.quota_config where singleton for share;
 if not found or not cfg.enabled then return jsonb_build_object('allowed',false,'reason','disabled');end if;
 if p_chars>cfg.daily_chars then return jsonb_build_object('allowed',false,'reason','quota');end if;
 insert into student_gemini_private.daily_budget as budget(day_utc,reserved_requests,reserved_chars) values(d,1,p_chars)
 on conflict(day_utc) do update set reserved_requests=budget.reserved_requests+1,reserved_chars=budget.reserved_chars+excluded.reserved_chars
 where budget.reserved_requests+1<=cfg.daily_requests and budget.reserved_chars+excluded.reserved_chars<=cfg.daily_chars
 returning reserved_requests into requests;
 if not found then return jsonb_build_object('allowed',false,'reason','quota');end if;
 return jsonb_build_object('allowed',true);
end $$;
revoke all on function public.student_translation_gemini_reserve_v1(uuid,integer) from public,anon,authenticated;
grant execute on function public.student_translation_gemini_reserve_v1(uuid,integer) to service_role;
notify pgrst,'reload schema';
