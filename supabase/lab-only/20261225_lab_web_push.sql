-- Student Lab ONLY. Opt-in encrypted Web Push, no production tokens or forced updates.
create extension if not exists pg_net with schema extensions;
create table lab_private.web_push_config(singleton boolean primary key default true check(singleton),public_key text not null,private_secret uuid not null,dispatch_secret uuid not null);
create table lab_private.web_push_subs(id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users(id) on delete cascade,endpoint text not null unique,p256dh text not null,auth_key text not null,active boolean not null default true,updated_at timestamptz not null default now());
create index lab_web_push_active_user on lab_private.web_push_subs(user_id) where active;
revoke all on lab_private.web_push_config,lab_private.web_push_subs from public,anon,authenticated,service_role;
create or replace function lab_private.web_push_register(endpoint_url text,key_p256dh text,key_auth text) returns void language plpgsql security definer set search_path='' as $$declare me uuid:=auth.uid();begin
 if me is null or length(endpoint_url)>2048 or endpoint_url !~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.push\.apple\.com)/[^[:space:]]+$' or key_p256dh !~ '^[A-Za-z0-9_-]{87,88}=?$' or key_auth !~ '^[A-Za-z0-9_-]{22,24}=?$' then raise exception 'Invalid push subscription';end if;
 if not exists(select 1 from lab_private.web_push_subs where endpoint=endpoint_url and user_id=me) and (select count(*) from lab_private.web_push_subs where user_id=me and active)>=5 then raise exception 'Maximum five devices';end if;
 insert into lab_private.web_push_subs(user_id,endpoint,p256dh,auth_key) values(me,endpoint_url,key_p256dh,key_auth) on conflict(endpoint) do update set p256dh=excluded.p256dh,auth_key=excluded.auth_key,active=true,updated_at=now() where lab_private.web_push_subs.user_id=me;
 if not found then raise exception 'Subscription belongs to another account';end if;
end;$$;
create or replace function public.lab_web_push_register(endpoint_url text,key_p256dh text,key_auth text) returns void language sql set search_path='' as $$select lab_private.web_push_register(endpoint_url,key_p256dh,key_auth)$$;
create or replace function lab_private.web_push_key() returns text language sql stable security definer set search_path='' as $$select public_key from lab_private.web_push_config where auth.uid() is not null and singleton$$;
create or replace function public.lab_web_push_key() returns text language sql stable set search_path='' as $$select lab_private.web_push_key()$$;
create or replace function lab_private.web_push_status(endpoint_url text) returns boolean language sql stable security definer set search_path='' as $$select auth.uid() is not null and exists(select 1 from lab_private.web_push_subs where user_id=auth.uid() and endpoint=endpoint_url and active)$$;
create or replace function public.lab_web_push_status(endpoint_url text) returns boolean language sql stable set search_path='' as $$select lab_private.web_push_status(endpoint_url)$$;
create or replace function lab_private.web_push_disable(endpoint_url text) returns void language sql security definer set search_path='' as $$update lab_private.web_push_subs set active=false,updated_at=now() where user_id=auth.uid() and endpoint=endpoint_url$$;
create or replace function public.lab_web_push_disable(endpoint_url text) returns void language sql set search_path='' as $$select lab_private.web_push_disable(endpoint_url)$$;
revoke all on function lab_private.web_push_register(text,text,text),lab_private.web_push_key(),lab_private.web_push_status(text),lab_private.web_push_disable(text),public.lab_web_push_register(text,text,text),public.lab_web_push_key(),public.lab_web_push_status(text),public.lab_web_push_disable(text) from public,anon;
grant execute on function lab_private.web_push_register(text,text,text),lab_private.web_push_key(),lab_private.web_push_status(text),lab_private.web_push_disable(text),public.lab_web_push_register(text,text,text),public.lab_web_push_key(),public.lab_web_push_status(text),public.lab_web_push_disable(text) to authenticated;
-- Only the Edge runtime's direct database role can read this function. Nothing exposed on PostgREST returns credentials.
create or replace function lab_private.web_push_payload(notice_id uuid,dispatch_token text) returns jsonb language plpgsql security definer set search_path='' as $$declare cfg lab_private.web_push_config%rowtype;token text;priv text;n public.notifications%rowtype;subs jsonb;begin
 select * into cfg from lab_private.web_push_config where singleton;if cfg.public_key is null then return null;end if;select decrypted_secret into token from vault.decrypted_secrets where id=cfg.dispatch_secret;if token is null or dispatch_token is null or token<>dispatch_token then return null;end if;
 select * into n from public.notifications where id=notice_id;if n.id is null or (n.user_id is not null and n.is_read) then return jsonb_build_object('subscriptions','[]'::jsonb);end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'endpoint',s.endpoint,'keys',jsonb_build_object('p256dh',s.p256dh,'auth',s.auth_key))),'[]'::jsonb) into subs from (select s.* from lab_private.web_push_subs s join auth.users u on u.id=s.user_id where s.active and coalesce(u.banned_until,'-infinity'::timestamptz)<=now() and (s.user_id=n.user_id or (n.user_id is null and n.is_broadcast and n.audience in ('all','all_users','everyone'))) and (n.reference_type is distinct from 'chat' or exists(select 1 from public.chat_members m where m.conversation_id=n.reference_id and m.user_id=s.user_id and not m.is_banned)) order by s.updated_at desc limit 100)s;
 if jsonb_array_length(subs)=0 then return jsonb_build_object('subscriptions',subs);end if;
 select decrypted_secret into priv from vault.decrypted_secrets where id=cfg.private_secret;
 return jsonb_build_object('public_key',cfg.public_key,'private_key',priv,'notification',jsonb_build_object('id',n.id,'title',n.title,'body',coalesce(nullif(n.body,''),n.title),'tag',lab_private.notice_key(n),'actor_id',n.actor_id),'subscriptions',subs);
end;$$;
revoke all on function lab_private.web_push_payload(uuid,text) from public,anon,authenticated,service_role;
create or replace function lab_private.web_push_expire(subscription_id uuid,dispatch_token text) returns void language plpgsql security definer set search_path='' as $$begin if exists(select 1 from lab_private.web_push_config c join vault.decrypted_secrets v on v.id=c.dispatch_secret where c.singleton and v.decrypted_secret=dispatch_token) then update lab_private.web_push_subs set active=false,updated_at=now() where id=subscription_id;end if;end;$$;
revoke all on function lab_private.web_push_expire(uuid,text) from public,anon,authenticated,service_role;
create or replace function lab_private.web_push_queue() returns trigger language plpgsql security definer set search_path='' as $$declare token text;begin
 if exists(select 1 from lab_private.web_push_subs s where s.active and (s.user_id=new.user_id or (new.user_id is null and new.is_broadcast and new.audience in ('all','all_users','everyone')))) then
 select v.decrypted_secret into token from lab_private.web_push_config c join vault.decrypted_secrets v on v.id=c.dispatch_secret where c.singleton;
 if token is not null then begin perform net.http_post(url:='https://qscypxckybvnrtvaogkf.supabase.co/functions/v1/student-lab-web-push',headers:=jsonb_build_object('Content-Type','application/json','x-lab-dispatch',token),body:=jsonb_build_object('notice_id',new.id),timeout_milliseconds:=10000);exception when others then null;end;end if;
 end if;return new;
end;$$;
revoke all on function lab_private.web_push_queue() from public,anon,authenticated;
create trigger lab_web_push_on_notice after insert on public.notifications for each row execute function lab_private.web_push_queue();
