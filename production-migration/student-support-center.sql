-- Expand the existing support settings without changing unrelated admin actions.
alter table public.student_preview_settings_v1 add column if not exists support_user_id uuid references public.profiles(id) on delete set null;
insert into public.student_preview_flags_v1(feature_key,name,description,state) values
 ('support','الدعم والتواصل','عرض روابط الدعم وفتح محادثة مع الحساب الذي تحدده الإدارة.','active')
on conflict(feature_key) do nothing;

-- Explicitly accept both WhatsApp phone-number and newer username links.
-- Use character classes for dots (not doubled SQL backslashes), enforce exact host and path.
create or replace function student_preview_admin_private.normalize_support_link(p_value text,p_kind text)
returns text language plpgsql immutable set search_path='' as $$
declare s text:=btrim(coalesce(p_value,''));begin
 if s='' then return '';end if;
 if p_kind='telegram' then
  if s ~* '^t[.]me/' then s:='https://'||s;end if;
  if s !~* '^https://t[.]me/[a-z0-9_]{4,64}/?$' then raise exception 'invalid_support_telegram';end if;
  return regexp_replace(s,'^https://t[.]me/','https://t.me/','i');
 elsif p_kind='whatsapp' then
  if s ~* '^wa[.]me/' then s:='https://'||s;end if;
  if s !~* '^https://wa[.]me/([1-9][0-9]{6,14}|[a-z][a-z0-9_.]{2,34})/?([?]s=t)?$' then raise exception 'invalid_support_whatsapp';end if;
  return regexp_replace(s,'^https://wa[.]me/','https://wa.me/','i');
 else raise exception 'invalid_support_link';end if;
end $$;
revoke all on function student_preview_admin_private.normalize_support_link(text,text) from public,anon,authenticated;

create or replace function student_preview_admin_private.write_support_settings(d jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare old public.student_preview_settings_v1%rowtype; tg text; wa text; em text; recipient uuid;
begin
 perform student_preview_admin_private.require('settings');
 if jsonb_typeof(d)<>'object' or greatest(length(coalesce(d->>'terms','')),length(coalesce(d->>'rules','')))>12000 then raise exception 'invalid_settings';end if;
 select * into old from public.student_preview_settings_v1 where id=1 for update;
 if not found or old.updated_at is distinct from (d->>'updated_at')::timestamptz then raise exception 'refresh_required';end if;
 em:=btrim(coalesce(d->>'support_email',''));
 if length(em)>150 or (em<>'' and em !~* '^[^@[:space:]]+@[^@[:space:]]+[.][a-z]{2,}$') then raise exception 'invalid_support_email';end if;
 tg:=student_preview_admin_private.normalize_support_link(d->>'support_telegram','telegram');
 wa:=student_preview_admin_private.normalize_support_link(d->>'support_whatsapp','whatsapp');
 recipient:=old.support_user_id;
 -- Old installed clients can still save settings without overwriting this newer field.
 if d?'support_user_id' then recipient:=nullif(d->>'support_user_id','')::uuid;end if;
 if recipient is not null and not exists(select 1 from public.profiles p join auth.users u on u.id=p.id where p.id=recipient and nullif(btrim(p.username),'') is not null and (u.banned_until is null or u.banned_until<=now())) then raise exception 'invalid_support_account';end if;
 update public.student_preview_settings_v1 set terms=coalesce(d->>'terms',''),rules=coalesce(d->>'rules',''),support_email=em,support_telegram=tg,support_whatsapp=wa,support_user_id=recipient,updated_at=clock_timestamp() where id=1;
 perform student_preview_admin_private.audit('update_settings','settings','1',jsonb_build_object('support_account',recipient));
end $$;
revoke all on function student_preview_admin_private.write_support_settings(jsonb) from public,anon,authenticated;

-- Change just the settings branch of the existing audited dispatcher, preserving its other actions.
do $$
declare definition text; start_at integer; end_at integer;
begin
 select pg_get_functiondef('student_preview_admin_private.write(text,jsonb)'::regprocedure) into definition;
 if position('write_support_settings(d)' in definition)=0 then
  start_at:=position(E'\n when ''settings'' then ' in definition);
  end_at:=position(E'\n when ''error'' then ' in definition);
  if start_at=0 or end_at<=start_at then raise exception 'settings_dispatcher_patch_missing';end if;
  execute overlay(definition placing E'\n when ''settings'' then perform student_preview_admin_private.write_support_settings(d);' from start_at for end_at-start_at);
 end if;
end $$;

create or replace function public.student_preview_support_candidates_v1(p_term text default '',p_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare q text:=lower(left(btrim(coalesce(p_term,'')),120));result jsonb;
begin
 perform student_preview_admin_private.require('settings');
 q:=trim(leading '@' from q);
 select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into result from (
  select p.id,p.full_name,p.username,p.avatar_url,coalesce(st.role,p.role,'student') role
  from public.profiles p join auth.users u on u.id=p.id left join student_preview_admin_private.staff st on st.user_id=p.id
  where nullif(btrim(p.username),'') is not null and (u.banned_until is null or u.banned_until<=now())
  and (p_id is null or p.id=p_id) and (q='' or strpos(lower(p.username),q)>0 or strpos(lower(coalesce(p.full_name,'')),q)>0)
  order by case when lower(p.username)=q then 0 else 1 end,case when p.role='admin' then 0 when st.role is not null then 1 else 2 end,lower(p.username),p.id limit 25
 ) x;
 return result;
end $$;
revoke all on function public.student_preview_support_candidates_v1(text,uuid) from public,anon,authenticated;
grant execute on function public.student_preview_support_candidates_v1(text,uuid) to authenticated;

create or replace function public.student_preview_support_target_v1() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare me uuid:=auth.uid(); result jsonb;
begin
 if me is null or not coalesce(public.student_beta_chat_account_allowed(),false) then return null;end if;
 if not exists(select 1 from public.student_preview_flags_v1 f where f.feature_key='support' and (f.state='active' or (f.state='scheduled' and f.launch_at<=now()))) then return null;end if;
 select jsonb_build_object('id',p.id,'full_name',p.full_name,'username',p.username,'avatar_url',p.avatar_url,'role',coalesce(st.role,p.role,'student'))
 into result from public.student_preview_settings_v1 s join public.profiles p on p.id=s.support_user_id join auth.users u on u.id=p.id left join student_preview_admin_private.staff st on st.user_id=p.id
 where s.id=1 and p.id<>me and nullif(btrim(p.username),'') is not null and (u.banned_until is null or u.banned_until<=now()) and not coalesce(public.student_is_blocked_with(p.id),true);
 return result;
end $$;
revoke all on function public.student_preview_support_target_v1() from public,anon,authenticated;
grant execute on function public.student_preview_support_target_v1() to authenticated;

-- These are the public support addresses explicitly provided by the app owner.
update public.student_preview_settings_v1 set support_telegram='https://t.me/jrbn2',support_whatsapp='https://wa.me/jrnb2?s=t',updated_at=clock_timestamp() where id=1;
-- Default to the sole canonical administrator, if unambiguous. No account identifier is hardcoded.
with owners as (
 select p.id from public.profiles p join public.admin_users a on a.user_id=p.id join auth.users u on u.id=p.id
 where p.role='admin' and a.role='admin' and nullif(btrim(p.username),'') is not null and (u.banned_until is null or u.banned_until<=now())
)
update public.student_preview_settings_v1 set support_user_id=(select id from owners limit 1),updated_at=clock_timestamp()
where id=1 and support_user_id is null and (select count(*) from owners)=1;
