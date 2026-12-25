
create or replace function lab_private.audit_market_admin() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if not lab_private.staff_has('market') then return new;end if;
 if tg_table_name='lab_market_verifications' then
  if old.status is distinct from new.status and new.status in('approved','rejected') then perform lab_private.log_admin('review_identity','market_verification',new.user_id::text,jsonb_build_object('status',new.status));end if;
 elsif tg_table_name='lab_market_orders' then
  if old.status='disputed' and new.status in('released','cancelled') and new.reviewed_by=auth.uid() then perform lab_private.log_admin('resolve_dispute','market_order',new.id::text,jsonb_build_object('status',new.status));end if;
 elsif tg_table_name='lab_market_items' then
  if old.status is distinct from new.status and new.status='hidden' then perform lab_private.log_admin('hide_listing','market_item',new.id::text);end if;
 end if;return new;
end$$;
-- Activity counts are based on a bounded heartbeat, not fabricated online users.
create function lab_private.heartbeat() returns void language plpgsql security definer set search_path='' as $$
begin if auth.uid() is not null then update public.profiles set last_active_at=now() where id=auth.uid() and (last_active_at is null or last_active_at<now()-interval '1 minute');end if;end$$;
create function public.lab_heartbeat() returns void language sql set search_path='' as $$select lab_private.heartbeat()$$;
create function lab_private.admin_metrics() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb:='{}';
begin
 if not lab_private.staff_has('overview') then raise exception 'غير مصرح';end if;
 if lab_private.staff_has('users') then result:=result||jsonb_build_object('users',(select count(*) from public.profiles),'active',(select count(*) from public.profiles where last_active_at>=now()-interval '5 minutes'),'new',(select count(*) from public.profiles where created_at>=now()-interval '24 hours'));end if;
 if lab_private.staff_has('content') then result:=result||jsonb_build_object('interactions',(select count(*) from public.post_likes where created_at>=now()-interval '24 hours')+(select count(*) from public.comments where created_at>=now()-interval '24 hours'),'posts',(select count(*) from public.posts where created_at>=now()-interval '24 hours'));end if;
 if lab_private.staff_has('reports') then result:=result||jsonb_build_object('reports',(select count(*) from public.lab_chat_reports where status='pending'));end if;
 if lab_private.staff_has('market') then result:=result||jsonb_build_object('verifications',(select count(*) from public.lab_market_verifications where status='pending'),'disputes',(select count(*) from public.lab_market_orders where status='disputed'));end if;
 if lab_private.staff_has('profiles') then result:=result||jsonb_build_object('profiles',(select count(*) from public.lab_profile_edit_requests where status='pending'));end if;
 if lab_private.staff_has('flags') then result:=result||jsonb_build_object('flags',(select count(*) from public.feature_flags where feature_key !~* '(room|voice|diamond|wallet|gem)' and (enabled or lab_state='scheduled' and release_at<=now())));end if;
 return result;
end$$;
create function public.lab_admin_metrics() returns jsonb language sql stable set search_path='' as $$select lab_private.admin_metrics()$$;
revoke all on function lab_private.heartbeat(),public.lab_heartbeat(),lab_private.admin_metrics(),public.lab_admin_metrics() from public,anon;
grant execute on function lab_private.heartbeat(),public.lab_heartbeat(),lab_private.admin_metrics(),public.lab_admin_metrics() to authenticated;

create table public.lab_admin_errors(
 id bigint generated always as identity primary key,user_id uuid references auth.users(id) on delete set null,scope text not null,message text not null,
 status text not null default 'open' check(status in('open','reviewed')),created_at timestamptz not null default now(),reviewed_at timestamptz,reviewed_by uuid references auth.users(id)
);
alter table public.lab_admin_errors enable row level security;
revoke all on public.lab_admin_errors from public,anon,authenticated;
grant select on public.lab_admin_errors to authenticated;
create policy lab_admin_error_read on public.lab_admin_errors for select to authenticated using((select lab_private.staff_has('errors')));
create index lab_admin_errors_user_time on public.lab_admin_errors(user_id,created_at desc);
create index lab_admin_errors_status_time on public.lab_admin_errors(status,created_at desc);
create function lab_private.report_client_error(p_scope text,p_message text) returns void language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid();msg text;
begin
 if me is null then return;end if;
 perform pg_advisory_xact_lock(hashtextextended(me::text||':lab-error',0));
 if (select count(*) from public.lab_admin_errors where user_id=me and created_at>now()-interval '1 hour')>=10 then return;end if;
 msg:=left(coalesce(p_message,'خطأ غير معروف'),400);
 msg:=regexp_replace(msg,'https?://[^[:space:]]+','[رابط محذوف]','gi');
 msg:=regexp_replace(msg,'[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}','[بريد محذوف]','gi');
 msg:=regexp_replace(msg,'[A-Za-z0-9_-]{25,}(\.[A-Za-z0-9_-]{10,})*','[بيانات محذوفة]','g');
 insert into public.lab_admin_errors(user_id,scope,message) values(me,left(regexp_replace(coalesce(p_scope,'app'),'[^a-zA-Z0-9_-]','','g'),40),msg);
end$$;
create function public.lab_report_client_error(p_scope text,p_message text) returns void language sql set search_path='' as $$select lab_private.report_client_error(p_scope,p_message)$$;
create function lab_private.admin_review_error(p_id bigint) returns void language plpgsql security definer set search_path='' as $$
begin if not lab_private.staff_has('errors') then raise exception 'غير مصرح';end if;update public.lab_admin_errors set status='reviewed',reviewed_at=now(),reviewed_by=auth.uid() where id=p_id and status='open';if found then perform lab_private.log_admin('review_error','client_error',p_id::text);end if;end$$;
create function public.lab_admin_review_error(p_id bigint) returns void language sql set search_path='' as $$select lab_private.admin_review_error(p_id)$$;
revoke all on function lab_private.report_client_error(text,text),public.lab_report_client_error(text,text),lab_private.admin_review_error(bigint),public.lab_admin_review_error(bigint) from public,anon;
grant execute on function lab_private.report_client_error(text,text),public.lab_report_client_error(text,text),lab_private.admin_review_error(bigint),public.lab_admin_review_error(bigint) to authenticated;
alter publication supabase_realtime add table public.lab_admin_errors,public.lab_admin_audit,public.lab_staff_roles;

create table public.lab_app_settings(
 id integer primary key default 1 check(id=1),terms text not null default '',rules text not null default '',
 support_email text not null default '',support_telegram text not null default '',support_whatsapp text not null default '',
 updated_at timestamptz not null default now()
);
insert into public.lab_app_settings(id) values(1);
alter table public.lab_app_settings enable row level security;
revoke all on public.lab_app_settings from public,anon,authenticated;
grant select on public.lab_app_settings to authenticated;
create policy lab_app_settings_read on public.lab_app_settings for select to authenticated using(true);
create function lab_private.admin_settings_save(p_terms text,p_rules text,p_email text,p_telegram text,p_whatsapp text) returns void language plpgsql security definer set search_path='' as $$
begin
 if not lab_private.staff_has('settings') then raise exception 'غير مصرح';end if;
 if greatest(length(coalesce(p_terms,'')),length(coalesce(p_rules,'')))>12000 or length(coalesce(p_email,''))>150 or length(coalesce(p_telegram,''))>200 or length(coalesce(p_whatsapp,''))>100 then raise exception 'النص طويل جداً';end if;
 if coalesce(p_email,'')<>'' and p_email !~* '^[^@[:space:]]+@[^@[:space:]]+\.[a-z]{2,}$' then raise exception 'البريد غير صالح';end if;
 if coalesce(p_telegram,'')<>'' and p_telegram !~ '^https://t\.me/[A-Za-z0-9_]{4,64}$' then raise exception 'رابط تلغرام غير صالح';end if;
 if coalesce(p_whatsapp,'')<>'' and p_whatsapp !~ '^https://wa\.me/[0-9]{7,15}$' then raise exception 'رابط واتساب غير صالح';end if;
 update public.lab_app_settings set terms=coalesce(p_terms,''),rules=coalesce(p_rules,''),support_email=coalesce(p_email,''),support_telegram=coalesce(p_telegram,''),support_whatsapp=coalesce(p_whatsapp,''),updated_at=now() where id=1;
 perform lab_private.log_admin('update_settings','system','1');
end$$;
create function public.lab_admin_save_settings(p_terms text,p_rules text,p_email text,p_telegram text,p_whatsapp text) returns void language sql set search_path='' as $$select lab_private.admin_settings_save(p_terms,p_rules,p_email,p_telegram,p_whatsapp)$$;
revoke all on function lab_private.admin_settings_save(text,text,text,text,text),public.lab_admin_save_settings(text,text,text,text,text) from public,anon;
grant execute on function lab_private.admin_settings_save(text,text,text,text,text),public.lab_admin_save_settings(text,text,text,text,text) to authenticated;
alter publication supabase_realtime add table public.lab_app_settings;

create function lab_private.admin_send_notice(p_user uuid,p_title text,p_body text) returns uuid language plpgsql security definer set search_path='' as $$
declare nid uuid;
begin
 if not lab_private.staff_has('notices') then raise exception 'غير مصرح';end if;
 if p_user is null or not exists(select 1 from public.profiles where id=p_user) or coalesce(length(trim(p_title)),0) not between 2 and 120 or coalesce(length(trim(p_body)),0) not between 2 and 1000 then raise exception 'حدد الحساب والنص';end if;
 insert into public.notifications(user_id,actor_id,type,kind,title,body,reference_type,audience,is_broadcast,metadata) values(p_user,auth.uid(),'admin','admin',trim(p_title),trim(p_body),'admin','user',false,jsonb_build_object('lab_admin',true)) returning id into nid;
 perform lab_private.log_admin('send_notice','notification',nid::text,jsonb_build_object('recipient',p_user));return nid;
end$$;
create function public.lab_admin_send_notice(p_user uuid,p_title text,p_body text) returns uuid language sql set search_path='' as $$select lab_private.admin_send_notice(p_user,p_title,p_body)$$;
revoke all on function lab_private.admin_send_notice(uuid,text,text),public.lab_admin_send_notice(uuid,text,text) from public,anon;
grant execute on function lab_private.admin_send_notice(uuid,text,text),public.lab_admin_send_notice(uuid,text,text) to authenticated;
create policy lab_staff_content_read on public.posts for select to authenticated using((select lab_private.staff_has('content')));
create function lab_private.admin_post_visibility(p_post uuid,p_visible boolean) returns void language plpgsql security definer set search_path='' as $$
begin
 if not lab_private.staff_has('content') then raise exception 'غير مصرح';end if;
 update public.posts set moderation_status=case when p_visible then 'approved' else 'rejected' end where id=p_post and deleted_at is null;
 if not found then raise exception 'المنشور غير متاح';end if;
 perform lab_private.log_admin(case when p_visible then 'restore_post' else 'hide_post' end,'post',p_post::text);
end$$;
create function public.lab_admin_post_visibility(p_post uuid,p_visible boolean) returns void language sql set search_path='' as $$select lab_private.admin_post_visibility(p_post,p_visible)$$;
create function lab_private.admin_publish_post(p_text text) returns uuid language plpgsql security definer set search_path='' as $$
declare pid uuid;
begin
 if not lab_private.staff_has('content') then raise exception 'غير مصرح';end if;
 if coalesce(length(trim(p_text)),0) not between 2 and 3000 then raise exception 'اكتب محتوى المنشور';end if;
 insert into public.posts(user_id,content,post_type,moderation_status) values(auth.uid(),trim(p_text),'text','approved') returning id into pid;
 perform lab_private.log_admin('publish_post','post',pid::text);return pid;
end$$;
create function public.lab_admin_publish_post(p_text text) returns uuid language sql set search_path='' as $$select lab_private.admin_publish_post(p_text)$$;
revoke all on function lab_private.admin_post_visibility(uuid,boolean),public.lab_admin_post_visibility(uuid,boolean),lab_private.admin_publish_post(text),public.lab_admin_publish_post(text) from public,anon;
grant execute on function lab_private.admin_post_visibility(uuid,boolean),public.lab_admin_post_visibility(uuid,boolean),lab_private.admin_publish_post(text),public.lab_admin_publish_post(text) to authenticated;

