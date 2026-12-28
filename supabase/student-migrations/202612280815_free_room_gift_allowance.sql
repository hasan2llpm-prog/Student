-- Free room gift allowance only; independent from task-earned points, XP and wallet.
begin;
alter table student_room_gifts_private.settings
 add column if not exists free_allowance_enabled boolean not null default true,
 add column if not exists free_allowance_amount integer not null default 5000000 check(free_allowance_amount between 1 and 50000000);
alter table student_room_gifts_private.receipts
 add column if not exists free_points integer not null default 0 check(free_points between 0 and points);
create table if not exists student_room_gifts_private.free_allowances(
 user_id uuid primary key references public.profiles(id) on delete cascade,
 balance integer not null check(balance between 0 and 50000000),
 grant_count bigint not null check(grant_count>0),
 total_granted bigint not null check(total_granted>0),
 last_refill_at timestamptz not null
);
alter table student_room_gifts_private.free_allowances enable row level security;
revoke all on student_room_gifts_private.free_allowances from public,anon,authenticated;
-- The authenticated app's foreground heartbeat is server-timed. Unlike
-- editable profile columns, app_last_seen has no grants to app clients.
create or replace function student_room_gifts_private.free_eligible(u uuid) returns boolean
language sql stable set search_path='' as $$
 select coalesce(student_rooms_v3_private.eligible(u),false)
 and not student_education_bots_private.bot_uuid(u)
 and exists(select 1 from public.profiles p where p.id=u and p.profile_completed_at is not null)
 and exists(select 1 from student_preview_games_private.app_last_seen a where a.user_id=u and a.last_seen_at>=statement_timestamp()-interval '5 minutes')
$$;
-- Called only by trusted heartbeat/owner-authenticated treasury/send.
-- Shared setting lock serializes disable/amount change against debits.
-- Advisory lock is the same one as existing send RPC, including retries.
create or replace function student_room_gifts_private.ensure_free(u uuid) returns integer
language plpgsql volatile set search_path='' as $$
declare s student_room_gifts_private.settings%rowtype; b integer;
begin
 if not student_earned_verification_private.flag_enabled('room_gifts') or not student_room_gifts_private.free_eligible(u) then return 0;end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text,91017));
 select * into s from student_room_gifts_private.settings where singleton for share;
 if not s.free_allowance_enabled then return 0;end if;
 insert into student_room_gifts_private.free_allowances as a(user_id,balance,grant_count,total_granted,last_refill_at)
 values(u,s.free_allowance_amount,1,s.free_allowance_amount,clock_timestamp())
 on conflict(user_id) do update set balance=excluded.balance,grant_count=a.grant_count+1,total_granted=a.total_granted+excluded.total_granted,last_refill_at=excluded.last_refill_at
 where a.balance=0;
 select balance into b from student_room_gifts_private.free_allowances where user_id=u;
 return coalesce(b,0);
end $$;
-- Award automatically when a genuine active account next opens the app.
-- Do not scan all profiles, bulk credit tasks, or generate fake notifications.
-- This is a best-effort gift bonus; never break the critical presence heartbeat.
create or replace function student_room_gifts_private.free_on_heartbeat() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from student_room_gifts_private.free_allowances a where a.user_id=new.user_id and a.balance>0) then
  perform student_room_gifts_private.ensure_free(new.user_id);
 end if;
 return new;
exception when others then
 -- Treasury/send also performs the same safe idempotent grant, repairing a failed bonus.
 return new;
end $$;
drop trigger if exists student_room_gift_free_heartbeat on student_preview_games_private.app_last_seen;
create trigger student_room_gift_free_heartbeat after insert or update of last_seen_at on student_preview_games_private.app_last_seen
for each row execute function student_room_gifts_private.free_on_heartbeat();

create or replace function public.student_room_gift_treasury_v1() returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare u uuid:=student_earned_verification_private.require_user(); free_b integer; earned_b bigint; cfg student_room_gifts_private.settings%rowtype; begin
 free_b:=student_room_gifts_private.ensure_free(u);
 select * into cfg from student_room_gifts_private.settings where singleton;
 select coalesce((select balance from student_room_gifts_private.accounts where user_id=u),0) into earned_b;
 return jsonb_build_object(
 'enabled',student_earned_verification_private.flag_enabled('room_gifts'),
 'balance',earned_b+free_b,
 'earned_balance',earned_b,
 'free_balance',free_b,
 'free_enabled',cfg.free_allowance_enabled,
 'free_eligible',student_room_gifts_private.free_eligible(u),
 'free_amount',cfg.free_allowance_amount,
 'gift_spendable',earned_b+free_b+case when free_b>0 and cfg.free_allowance_enabled then cfg.free_allowance_amount else 0 end,
 'free_spent',coalesce((select sum(free_points) from student_room_gifts_private.receipts where sender_id=u),0),
 'earned',coalesce((select sum(points) from student_room_gifts_private.earned where user_id=u),0),
 'spent',coalesce((select sum(points) from student_room_gifts_private.receipts where sender_id=u),0),
 'received', (select count(*) from student_room_gifts_private.receipts where recipient_id=u),
 'owner',coalesce(student_preview_admin_private.role()='owner',false),
 'tasks',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'label',t.label,'period',t.period,'target',t.target,'points',coalesce(r.points,case when t.period='weekly' then s.weekly_points else s.daily_points end)) order by t.period,t.label) from student_earned_verification_private.xp_tasks t cross join student_room_gifts_private.settings s left join student_room_gifts_private.task_rewards r on t.id=r.task_id where t.active),'[]'::jsonb),
 'catalog',coalesce((select jsonb_agg(to_jsonb(c) order by c.price,c.id) from student_room_gifts_private.catalog c where c.active),'[]'::jsonb),
 'ledger',coalesce((select jsonb_agg(to_jsonb(l) order by l.created_at desc) from (
 select * from (select 'earned'::text as kind,e.task_label as title,e.points,e.created_at from student_room_gifts_private.earned e where e.user_id=u order by e.created_at desc limit 30) a
 union all select * from (select 'sent',r.title,-r.points,r.created_at from student_room_gifts_private.receipts r where r.sender_id=u order by r.created_at desc limit 30) b
 union all select * from (select 'received',r.title,0,r.created_at from student_room_gifts_private.receipts r where r.recipient_id=u order by r.created_at desc limit 30) c
 order by created_at desc limit 30) l),'[]'::jsonb)
 );
 end $$;

create or replace function public.student_room_gift_send_v1(p_room_id uuid,p_recipient_id uuid,p_gift_id text,p_request_id uuid,p_expected_price integer default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=student_earned_verification_private.require_user(); c student_room_gifts_private.catalog%rowtype; r student_room_gifts_private.receipts%rowtype; actual_price integer; b bigint; topic text; free_b integer; spent_free integer:=0; left_cost integer; take_next integer;
begin
 if not student_earned_verification_private.flag_enabled('room_gifts') then raise exception 'gift_disabled';end if;
 if p_request_id is null or p_room_id is null or p_recipient_id is null or p_recipient_id=u then raise exception 'gift_invalid_recipient';end if;
 -- serialize each sender, including retry receipts; room membership cannot change while checking or charging.
 perform pg_advisory_xact_lock(hashtextextended(u::text,91017));
 select * into r from student_room_gifts_private.receipts where id=p_request_id;
 if found then
 if r.sender_id<>u or r.room_id<>p_room_id or r.recipient_id<>p_recipient_id or r.gift_id<>p_gift_id then raise exception 'gift_request_conflict';end if;
 return jsonb_build_object('id',r.id,'title',r.title,'points',r.points,'balance',coalesce((select balance from student_room_gifts_private.accounts where user_id=u),0)+coalesce((select a.balance from student_room_gifts_private.free_allowances a cross join student_room_gifts_private.settings s where a.user_id=u and s.free_allowance_enabled and student_room_gifts_private.free_eligible(u)),0),'free_points',r.free_points);
 end if;
 perform 1 from public.student_rooms_v3 where id=p_room_id and expires_at>now() for share;
 if not found then raise exception 'gift_room_unavailable';end if;
 perform 1 from public.student_rooms_v3_members where room_id=p_room_id and user_id in (u,p_recipient_id) order by user_id for share;
 if not coalesce(student_rooms_v3_private.active_member(p_room_id,u),false) or not coalesce(student_rooms_v3_private.active_member(p_room_id,p_recipient_id),false) then raise exception 'gift_room_unavailable';end if;
 if (select count(*) from student_room_gifts_private.receipts where sender_id=u and created_at>now()-interval '1 minute')>=6 then raise exception 'gift_rate_limit';end if;
 if coalesce(public.student_is_blocked_with(p_recipient_id),true) then raise exception 'gift_invalid_recipient';end if;
 select * into c from student_room_gifts_private.catalog where id=p_gift_id and active for share;if not found then raise exception 'gift_unavailable';end if;
 actual_price:=c.price;
 if p_expected_price is null or p_expected_price<>actual_price then raise exception 'gift_price_changed';end if;
 -- Spend only from this non-cash allowance and earned gift balance, never XP.
 -- Consume current cycle first. If a gift crosses zero, at most one following
 -- cycle contributes to the same gift. If insufficient, the entire transaction
 -- (including refill and receipt) rolls back, leaving no artificial grants.
 free_b:=student_room_gifts_private.ensure_free(u);
 left_cost:=actual_price;
 if free_b>0 then
  spent_free:=least(free_b,left_cost);
  update student_room_gifts_private.free_allowances set balance=balance-spent_free where user_id=u;
  left_cost:=left_cost-spent_free;
  if spent_free=free_b then
   free_b:=student_room_gifts_private.ensure_free(u);
   if left_cost>0 and free_b>0 then
    take_next:=least(free_b,left_cost);
    update student_room_gifts_private.free_allowances set balance=balance-take_next where user_id=u;
    spent_free:=spent_free+take_next;left_cost:=left_cost-take_next;
   end if;
  end if;
 end if;
 if left_cost>0 then
  insert into student_room_gifts_private.accounts(user_id) values(u) on conflict do nothing;
  update student_room_gifts_private.accounts set balance=balance-left_cost where user_id=u and balance>=left_cost returning balance into b;
  if not found then raise exception 'gift_insufficient_points';end if;
 else select coalesce((select balance from student_room_gifts_private.accounts where user_id=u),0) into b;end if;
 -- Refill immediately after a successful debit that consumed the last point.
 free_b:=student_room_gifts_private.ensure_free(u);
 insert into student_room_gifts_private.receipts(id,room_id,sender_id,recipient_id,gift_id,title,icon,color,points,free_points)
 values(p_request_id,p_room_id,u,p_recipient_id,c.id,c.title,c.icon,c.color,actual_price,spent_free) returning * into r;
 -- Only a server-generated, private hint. Clients re-read authorized receipts.
 select 'room_v3_'||id::text||'_'||channel_epoch::text into topic from public.student_rooms_v3 where id=p_room_id;
 begin perform realtime.send('{}'::jsonb,'gift_changed',topic,true);exception when others then null;end;
 return jsonb_build_object('id',r.id,'title',r.title,'points',r.points,'balance',b+free_b,'free_points',spent_free);
end $$;

create or replace function public.student_room_gift_admin_save_v1(p_kind text,p_id text,p_points integer,p_active boolean default true,p_weekly integer default null) returns jsonb
language plpgsql security definer set search_path='' as $$begin
 perform student_earned_verification_private.require_owner();
 if p_kind='free_allowance' and p_points between 1 and 50000000 and p_active is not null then
 update student_room_gifts_private.settings set free_allowance_enabled=p_active,free_allowance_amount=p_points where singleton;
 elsif p_kind='settings' and p_points between 0 and 10000 and p_weekly between 0 and 10000 then
 update student_room_gifts_private.settings set daily_points=p_points,weekly_points=p_weekly where singleton;
 elsif p_kind='task' and (p_points is null or p_points between 0 and 10000) then
 if not exists(select 1 from student_earned_verification_private.xp_tasks where id=p_id::uuid and active) then raise exception 'gift_invalid_task';end if;
 if p_points is null then delete from student_room_gifts_private.task_rewards where task_id=p_id::uuid;
 else insert into student_room_gifts_private.task_rewards values(p_id::uuid,p_points) on conflict(task_id) do update set points=excluded.points;end if;
 elsif p_kind='catalog' and p_points between 1 and 100000 and p_active is not null then
 update student_room_gifts_private.catalog set price=p_points,active=p_active where id=p_id;if not found then raise exception 'gift_unavailable';end if;
 else raise exception 'gift_invalid_settings';end if;
 perform student_preview_admin_private.audit('room_gift_settings','room_gifts',coalesce(p_id,p_kind),jsonb_build_object('kind',p_kind,'points',p_points,'weekly',p_weekly,'active',p_active));
 return jsonb_build_object('ok',true);
end $$;
revoke all on function student_room_gifts_private.free_eligible(uuid),student_room_gifts_private.ensure_free(uuid),student_room_gifts_private.free_on_heartbeat() from public,anon,authenticated;
-- Existing public authenticated RPC grants are unchanged by CREATE OR REPLACE.
commit;
