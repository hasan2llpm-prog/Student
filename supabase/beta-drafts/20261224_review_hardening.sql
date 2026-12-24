-- Apply only to isolated Beta after the first two draft migrations.
begin;
-- Explicit membership and locked role checks prevent NULL from bypassing authorization.
create or replace function public.student_set_social_room_member_role(p_room uuid,p_username text,p_role text)
returns void language plpgsql security definer set search_path=public as $$
declare target uuid; caller_role text; target_role text;
begin
 perform 1 from public.student_social_rooms where id=p_room for update;
 select member_role into caller_role from public.student_social_room_members where room_id=p_room and user_id=auth.uid();
 if caller_role is distinct from 'owner' then raise exception 'room_owner_required' using errcode='42501'; end if;
 if coalesce(lower(p_role),'') not in ('admin','member') then raise exception 'role_invalid'; end if;
 select p.id,m.member_role into target,target_role from public.student_social_room_members m join public.profiles p on p.id=m.user_id
 where m.room_id=p_room and lower(p.username)=lower(trim(both '@' from trim(p_username)));
 if target is null then raise exception 'user_not_room_member'; end if;
 if target_role='owner' then raise exception 'owner_role_locked'; end if;
 update public.student_social_room_members set member_role=lower(p_role) where room_id=p_room and user_id=target;
end $$;

create or replace function public.student_remove_social_room_member(p_room uuid,p_username text)
returns void language plpgsql security definer set search_path=public as $$
declare target uuid; caller_role text; target_role text;
begin
 perform 1 from public.student_social_rooms where id=p_room for update;
 select member_role into caller_role from public.student_social_room_members where room_id=p_room and user_id=auth.uid();
 if caller_role is null or caller_role not in ('owner','admin') then raise exception 'room_admin_required' using errcode='42501'; end if;
 select p.id,m.member_role into target,target_role from public.student_social_room_members m join public.profiles p on p.id=m.user_id
 where m.room_id=p_room and lower(p.username)=lower(trim(both '@' from trim(p_username)));
 if target is null then raise exception 'user_not_room_member'; end if;
 if target=auth.uid() or target_role='owner' or (caller_role='admin' and target_role='admin') then raise exception 'protected_member'; end if;
 delete from public.student_social_room_members where room_id=p_room and user_id=target;
end $$;

create or replace function public.student_transfer_social_room_ownership(p_room uuid,p_username text)
returns void language plpgsql security definer set search_path=public as $$
declare target uuid; owner_id_actual uuid;
begin
 select owner_id into owner_id_actual from public.student_social_rooms where id=p_room for update;
 if auth.uid() is null or owner_id_actual is distinct from auth.uid() then raise exception 'room_owner_required' using errcode='42501'; end if;
 select p.id into target from public.profiles p join public.student_social_room_members m on m.user_id=p.id
 where m.room_id=p_room and lower(p.username)=lower(trim(both '@' from trim(p_username)));
 if target is null or target=auth.uid() then raise exception 'target_must_be_other_member'; end if;
 update public.student_social_room_members set member_role='member' where room_id=p_room and user_id=auth.uid();
 update public.student_social_room_members set member_role='owner' where room_id=p_room and user_id=target;
 update public.student_social_rooms set owner_id=target,updated_at=now() where id=p_room;
end $$;

create or replace function public.student_delete_social_room_message_v17(p_message uuid)
returns void language plpgsql security definer set search_path=public as $$
begin
 delete from public.student_social_room_messages msg where msg.id=p_message and exists(
   select 1 from public.student_social_room_members m where m.room_id=msg.room_id and m.user_id=auth.uid()
   and (msg.sender_id=auth.uid() or m.member_role in ('owner','admin')));
 if not found then raise exception 'message_not_deletable' using errcode='42501'; end if;
end $$;

create or replace function public.student_edit_social_room_message_v17(p_message uuid,p_body text)
returns void language plpgsql security definer set search_path=public as $$
begin
 if length(trim(coalesce(p_body,''))) not between 1 and 4000 then raise exception 'message_invalid'; end if;
 update public.student_social_room_messages msg set body=trim(p_body),edited_at=now()
 where msg.id=p_message and msg.sender_id=auth.uid() and msg.message_type='text' and exists(
   select 1 from public.student_social_room_members m join public.student_social_rooms r on r.id=m.room_id
   where m.room_id=msg.room_id and m.user_id=auth.uid() and (m.member_role in ('owner','admin') or r.members_can_text));
 if not found then raise exception 'message_not_editable' using errcode='42501'; end if;
end $$;

-- Guard private accounts even if a legacy client tries direct table inserts:
-- restrictive policy is AND-ed with existing permissive policies.
drop policy if exists beta_follow_private_guard on public.follows;
create policy beta_follow_private_guard on public.follows as restrictive for insert to authenticated with check (
 auth.uid()=follower_id and follower_id<>following_id
 and exists(select 1 from public.profiles p where p.id=following_id and p.account_status='public')
);
-- Accept/reject requests serialize against each other. Approval inserts under a trusted definer.
create or replace function public.accept_follow_request(p_request_id uuid)
returns text language plpgsql security definer set search_path=public as $$
declare sender uuid; receiver uuid;
begin
 select sender_id,receiver_id into sender,receiver from public.follow_requests
 where id=p_request_id and receiver_id=auth.uid() and status='pending' for update;
 if sender is null then return 'request_not_found'; end if;
 if exists(select 1 from public.blocks where (blocker_id=sender and blocked_id=receiver) or (blocker_id=receiver and blocked_id=sender)) then return 'blocked'; end if;
 insert into public.follows(follower_id,following_id) values(sender,receiver) on conflict do nothing;
 update public.follow_requests set status='accepted' where id=p_request_id;
 return 'accepted';
end $$;

-- A general diamond gift is deliberately opt-in, positive only, and exactly-once for a request ID.
create table if not exists public.student_admin_public_gifts_beta(
 id uuid primary key, actor_id uuid not null, amount integer not null check(amount between 1 and 10000),
 recipients integer not null default 0, created_at timestamptz not null default now()
);
alter table public.student_admin_public_gifts_beta enable row level security;
revoke all on public.student_admin_public_gifts_beta from anon,authenticated;
create or replace function public.student_admin_gift_diamonds_all_beta(p_id uuid,p_amount integer)
returns integer language plpgsql security definer set search_path=public as $$
declare n integer; recorded public.student_admin_public_gifts_beta%rowtype;
begin
 perform public.student_assert_admin();
 if p_id is null or coalesce(p_amount,0) not between 1 and 10000 then raise exception 'invalid_amount'; end if;
 insert into public.student_admin_public_gifts_beta(id,actor_id,amount) values(p_id,auth.uid(),p_amount) on conflict do nothing;
 if not found then
  select * into recorded from public.student_admin_public_gifts_beta where id=p_id;
  if recorded.actor_id<>auth.uid() or recorded.amount<>p_amount then raise exception 'gift_id_conflict'; end if;
  return recorded.recipients;
 end if;
 insert into public.store_user_diamonds(user_id,balance)
 select p.id,p_amount from public.profiles p join auth.users u on u.id=p.id
 where coalesce(u.banned_until<=now(),true)
 on conflict(user_id) do update set balance=public.store_user_diamonds.balance+excluded.balance;
 get diagnostics n=row_count;
 update public.student_admin_public_gifts_beta set recipients=n where id=p_id;
 return n;
end $$;
revoke all on function public.student_admin_gift_diamonds_all_beta(uuid,integer) from public,anon;
grant execute on function public.student_admin_gift_diamonds_all_beta(uuid,integer) to authenticated;
-- Create persisted, named request notifications; the existing dedupe guard suppresses duplicate inserts.
create or replace function public.student_beta_notify_follow_request()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.status<>'pending' then return new; end if;
 if tg_op='UPDATE' and old.status='pending' then return new; end if;
 if new.sender_id=new.receiver_id then return new; end if;
 insert into public.notifications(user_id,actor_id,title,body,kind,link,audience,is_broadcast,is_read,metadata)
 values(new.receiver_id,new.sender_id,'طلب متابعة','لديك طلب متابعة جديد','follow_request','profile/'||new.sender_id,'all',false,false,
 jsonb_build_object('target_type','profile','target_id',new.sender_id,'request_id',new.id));
 return new;
end $$;
drop trigger if exists student_beta_persist_follow_request on public.follow_requests;
create trigger student_beta_persist_follow_request after insert or update of status on public.follow_requests
for each row execute function public.student_beta_notify_follow_request();
-- A current JWT can remain valid after an Auth ban; Beta checks this server-side status periodically.
create or replace function public.student_account_allowed_beta()
returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from auth.users u where u.id=auth.uid() and coalesce(u.banned_until<=now(),true));
$$;
revoke all on function public.student_account_allowed_beta() from public,anon;
grant execute on function public.student_account_allowed_beta() to authenticated;
commit;
