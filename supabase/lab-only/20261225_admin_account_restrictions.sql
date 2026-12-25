
-- Account control is scoped to Student Lab; no room table, RPC, or storage bucket is altered.
create table public.lab_account_restrictions(
 user_id uuid primary key references auth.users(id) on delete cascade,
 status text not null check(status in('active','restricted','banned')),reason text not null,
 updated_at timestamptz not null default now(),updated_by uuid references auth.users(id)
);
alter table public.lab_account_restrictions enable row level security;
revoke all on public.lab_account_restrictions from public,anon,authenticated;
grant select on public.lab_account_restrictions to authenticated;
create policy lab_account_restrictions_read on public.lab_account_restrictions for select to authenticated using(user_id=(select auth.uid()) or (select lab_private.staff_has('users')));
create function lab_private.account_state() returns text language sql stable security definer set search_path='' as $$select coalesce((select status from public.lab_account_restrictions where user_id=auth.uid()),'active')$$;
create function public.lab_account_state() returns jsonb language sql stable security definer set search_path='' as $$select jsonb_build_object('status',lab_private.account_state(),'reason',(select reason from public.lab_account_restrictions where user_id=auth.uid()))$$;
create function lab_private.admin_account_state(p_user uuid,p_state text,p_reason text) returns void language plpgsql security definer set search_path='' as $$
begin
 if lab_private.staff_role() not in('owner','moderator') or lab_private.staff_role() is null or p_user=auth.uid() or exists(select 1 from public.admin_users where user_id=p_user) or exists(select 1 from public.lab_staff_roles where user_id=p_user) then raise exception 'لا يمكن تقييد هذا الحساب';end if;
 if not exists(select 1 from public.profiles where id=p_user) or p_state not in('active','restricted','banned') or p_state is null or coalesce(length(trim(p_reason)),0) not between 5 and 500 then raise exception 'حدد الحالة والسبب';end if;
 insert into public.lab_account_restrictions(user_id,status,reason,updated_by) values(p_user,p_state,trim(p_reason),auth.uid()) on conflict(user_id) do update set status=excluded.status,reason=excluded.reason,updated_by=excluded.updated_by,updated_at=now();
 perform lab_private.log_admin('account_status','account',p_user::text,jsonb_build_object('status',p_state));
end$$;
create function public.lab_admin_account_state(p_user uuid,p_state text,p_reason text) returns void language sql set search_path='' as $$select lab_private.admin_account_state(p_user,p_state,p_reason)$$;
revoke all on function lab_private.account_state(),public.lab_account_state(),lab_private.admin_account_state(uuid,text,text),public.lab_admin_account_state(uuid,text,text) from public,anon;
grant execute on function lab_private.account_state(),public.lab_account_state(),lab_private.admin_account_state(uuid,text,text),public.lab_admin_account_state(uuid,text,text) to authenticated;
create function public.lab_api_guard() returns void language plpgsql security definer set search_path='' as $$
declare state text;req text:=coalesce(current_setting('request.path',true),'');method text:=coalesce(current_setting('request.method',true),'');
begin
 if auth.uid() is null then return;end if;
 state:=lab_private.account_state();
 if state='active' or req ~ '/rpc/lab_account_state$' then return;end if;
 if state='banned' then raise insufficient_privilege using message='الحساب محظور';end if;
 if method in('GET','HEAD','OPTIONS') or req ~ '/rpc/lab_(my_profile_details|admin_access|server_time|heartbeat|report_client_error|notice_feed|notice_unread_count|notice_mark|chat_threads|chat_discover|chat_owner_settings|web_push_status|web_push_key|web_push_disable|username_available)$' then return;end if;
 raise insufficient_privilege using message='الحساب مقيد مؤقتاً: القراءة فقط';
end$$;
revoke all on function public.lab_api_guard() from public;
grant execute on function public.lab_api_guard() to anon,authenticated,service_role;
-- Prevent banned JWTs from reading realtime rows on the existing non-room surfaces.
do $$declare t text;begin
 foreach t in array array['profiles','posts','comments','post_likes','notifications','chat_conversations','chat_members','chat_messages','chat_blocks','lab_chat_activity','lab_chat_options','lab_chat_reactions','lab_chat_reports','lab_market_items','lab_market_delivery','lab_market_orders','lab_market_verifications','lab_profile_edit_requests'] loop
 execute format('create policy lab_banned_access on public.%I as restrictive for select to authenticated using ((select lab_private.account_state()) <> ''banned'')',t);
 end loop;
end$$;
create policy lab_restriction_storage_read on storage.objects as restrictive for select to authenticated using(bucket_id not in('student-lab-chat','student-lab-avatars','student-lab-market-images','student-lab-market-files','student-lab-market-id','student-lab-market-receipts') or (select lab_private.account_state())<>'banned');
create policy lab_restriction_storage_insert on storage.objects as restrictive for insert to authenticated with check(bucket_id not in('student-lab-chat','student-lab-avatars','student-lab-market-images','student-lab-market-files','student-lab-market-id','student-lab-market-receipts') or (select lab_private.account_state())='active');
create policy lab_restriction_storage_update on storage.objects as restrictive for update to authenticated using(bucket_id not in('student-lab-chat','student-lab-avatars','student-lab-market-images','student-lab-market-files','student-lab-market-id','student-lab-market-receipts') or (select lab_private.account_state())='active') with check(bucket_id not in('student-lab-chat','student-lab-avatars','student-lab-market-images','student-lab-market-files','student-lab-market-id','student-lab-market-receipts') or (select lab_private.account_state())='active');
create policy lab_restriction_storage_delete on storage.objects as restrictive for delete to authenticated using(bucket_id not in('student-lab-chat','student-lab-avatars','student-lab-market-images','student-lab-market-files','student-lab-market-id','student-lab-market-receipts') or (select lab_private.account_state())='active');
alter publication supabase_realtime add table public.lab_account_restrictions;
alter role authenticator set pgrst.db_pre_request='public.lab_api_guard';
notify pgrst,'reload config';

