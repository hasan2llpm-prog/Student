-- Additive, separate from the old diamond wallet and XP; apply after room v3.
begin;
create schema if not exists student_room_gifts_private;
revoke all on schema student_room_gifts_private from public,anon,authenticated;
create table if not exists student_room_gifts_private.settings (
 singleton boolean primary key default true check(singleton),
 daily_points integer not null default 10 check(daily_points between 0 and 10000),
 weekly_points integer not null default 25 check(weekly_points between 0 and 10000)
);
insert into student_room_gifts_private.settings(singleton) values(true) on conflict do nothing;
create table if not exists student_room_gifts_private.task_rewards(
 task_id uuid primary key references student_earned_verification_private.xp_tasks(id),
 points integer not null check(points between 0 and 10000)
);
create table if not exists student_room_gifts_private.catalog(
 id text primary key check(id ~ '^[a-z_]{2,32}$'),
 title text not null check(length(btrim(title)) between 2 and 60),
 icon text not null check(icon in ('heart','rose','star','sparkles','moon','bird','crown')),
 color text not null check(color ~ '^#[0-9a-fA-F]{6}$'),
 price integer not null check(price between 1 and 100000),
 active boolean not null default true
);
insert into student_room_gifts_private.catalog(id,title,icon,color,price) values
 ('heart','قلب متحرك','heart','#f87199',10),('rose','وردة','rose','#f43f5e',20),('star','نجمة','star','#fbbf24',30),
 ('crystal','كريستال','sparkles','#67e8f9',50),('moon','قمر اللؤلؤ','moon','#ddd6fe',70),
 ('bird','طائر الكريستال','bird','#5eead4',100),('crown','تاج ذهبي','crown','#fbbf24',300)
on conflict do nothing;
create table if not exists student_room_gifts_private.accounts(
 user_id uuid primary key references public.profiles(id) on delete cascade,
 balance bigint not null default 0 check(balance>=0)
);
create table if not exists student_room_gifts_private.earned(
 user_id uuid not null references public.profiles(id) on delete cascade,
 task_id uuid not null references student_earned_verification_private.xp_tasks(id),
 period_start timestamptz not null,
 task_label text not null,
 points integer not null check(points>0),
 created_at timestamptz not null default clock_timestamp(),
 primary key(user_id,task_id,period_start)
);
create table if not exists student_room_gifts_private.receipts(
 id uuid primary key,
 room_id uuid not null, -- room lifecycle deletion must not erase spending history
 sender_id uuid references public.profiles(id) on delete set null,
 recipient_id uuid references public.profiles(id) on delete set null,
 gift_id text not null references student_room_gifts_private.catalog(id),
 title text not null, icon text not null, color text not null,
 points integer not null check(points>0),
 created_at timestamptz not null default clock_timestamp(),
 check(sender_id<>recipient_id)
);
create index if not exists student_room_gifts_received_idx on student_room_gifts_private.receipts(recipient_id,created_at desc);
create index if not exists student_room_gifts_outgoing_idx on student_room_gifts_private.receipts(sender_id,created_at desc);
create index if not exists student_room_gifts_room_idx on student_room_gifts_private.receipts(room_id,created_at desc);
create index if not exists student_room_gifts_earned_idx on student_room_gifts_private.earned(user_id,created_at desc);
alter table student_room_gifts_private.settings enable row level security;
alter table student_room_gifts_private.task_rewards enable row level security;
alter table student_room_gifts_private.catalog enable row level security;
alter table student_room_gifts_private.accounts enable row level security;
alter table student_room_gifts_private.earned enable row level security;
alter table student_room_gifts_private.receipts enable row level security;
revoke all on all tables in schema student_room_gifts_private from public,anon,authenticated;
insert into public.student_preview_flags_v1(feature_key,name,state,description)
values('room_gifts','هدايا الغرف وخزنة النقاط','hidden','نقاط مكتسبة من المهام، لا شراء أو تحويل مالي.')
on conflict(feature_key) do nothing;

-- Trusted award trigger only. Existing historic XP is never converted/backfilled.
create or replace function student_room_gifts_private.credit_task() returns trigger
language plpgsql security definer set search_path='' as $$
declare n integer; lbl text; begin
 if not student_earned_verification_private.flag_enabled('room_gifts') then return new;end if;
 if not exists(select 1 from public.profiles p join auth.users u on u.id=p.id where p.id=new.user_id and coalesce(p.username,'') !~ '^studentbot_[0-9]+$' and (u.banned_until is null or u.banned_until<=now())) then return new;end if;
 select coalesce(r.points,case when t.period='weekly' then s.weekly_points else s.daily_points end),t.label into n,lbl
 from student_earned_verification_private.xp_tasks t cross join student_room_gifts_private.settings s left join student_room_gifts_private.task_rewards r on r.task_id=t.id where t.id=new.task_id;
 if coalesce(n,0)<=0 then return new;end if;
 insert into student_room_gifts_private.earned(user_id,task_id,period_start,task_label,points)
 values(new.user_id,new.task_id,new.period_start,lbl,n) on conflict do nothing;
 if found then
 insert into student_room_gifts_private.accounts(user_id,balance) values(new.user_id,n) on conflict(user_id) do update set balance=student_room_gifts_private.accounts.balance+excluded.balance;
 end if;
 return new;
end $$;
drop trigger if exists student_room_gifts_credit_task on student_earned_verification_private.xp_awards;
create trigger student_room_gifts_credit_task after insert on student_earned_verification_private.xp_awards for each row execute function student_room_gifts_private.credit_task();

create or replace function public.student_room_gift_treasury_v1() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare u uuid:=student_earned_verification_private.require_user(); begin
 return jsonb_build_object(
 'enabled',student_earned_verification_private.flag_enabled('room_gifts'),
 'balance',coalesce((select balance from student_room_gifts_private.accounts where user_id=u),0),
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
declare u uuid:=student_earned_verification_private.require_user(); c student_room_gifts_private.catalog%rowtype; r student_room_gifts_private.receipts%rowtype; actual_price integer; b bigint; topic text;
begin
 if not student_earned_verification_private.flag_enabled('room_gifts') then raise exception 'gift_disabled';end if;
 if p_request_id is null or p_room_id is null or p_recipient_id is null or p_recipient_id=u then raise exception 'gift_invalid_recipient';end if;
 -- serialize each sender, including retry receipts; room membership cannot change while checking or charging.
 perform pg_advisory_xact_lock(hashtextextended(u::text,91017));
 select * into r from student_room_gifts_private.receipts where id=p_request_id;
 if found then
 if r.sender_id<>u or r.room_id<>p_room_id or r.recipient_id<>p_recipient_id or r.gift_id<>p_gift_id then raise exception 'gift_request_conflict';end if;
 return jsonb_build_object('id',r.id,'title',r.title,'points',r.points,'balance',coalesce((select balance from student_room_gifts_private.accounts where user_id=u),0));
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
 insert into student_room_gifts_private.accounts(user_id) values(u) on conflict do nothing;
 update student_room_gifts_private.accounts set balance=balance-actual_price where user_id=u and balance>=actual_price returning balance into b;
 if not found then raise exception 'gift_insufficient_points';end if;
 insert into student_room_gifts_private.receipts(id,room_id,sender_id,recipient_id,gift_id,title,icon,color,points)
 values(p_request_id,p_room_id,u,p_recipient_id,c.id,c.title,c.icon,c.color,actual_price) returning * into r;
 -- Only a server-generated, private hint. Clients re-read authorized receipts.
 select 'room_v3_'||id::text||'_'||channel_epoch::text into topic from public.student_rooms_v3 where id=p_room_id;
 begin perform realtime.send('{}'::jsonb,'gift_changed',topic,true);exception when others then null;end;
 return jsonb_build_object('id',r.id,'title',r.title,'points',r.points,'balance',b);
end $$;
-- Active members see only bounded room gift events, not another member's wallet.
create or replace function public.student_room_gift_events_v1(p_room_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare u uuid:=student_earned_verification_private.require_user();begin
 if not student_earned_verification_private.flag_enabled('room_gifts') or not coalesce(student_rooms_v3_private.active_member(p_room_id,u),false) then return '[]'::jsonb;end if;
 return coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at) from (
 select g.id,g.title,g.icon,g.color,g.sender_id,g.recipient_id,g.created_at,coalesce(s.full_name,s.username,'Student') sender,coalesce(t.full_name,t.username,'Student') recipient
 from student_room_gifts_private.receipts g join public.profiles s on s.id=g.sender_id join public.profiles t on t.id=g.recipient_id
 where g.room_id=p_room_id and g.created_at>now()-interval '2 minutes' and (g.sender_id=u or not coalesce(public.student_is_blocked_with(g.sender_id),true)) and (g.recipient_id=u or not coalesce(public.student_is_blocked_with(g.recipient_id),true)) order by g.created_at desc limit 20) r),'[]'::jsonb);
end $$;

create or replace function public.student_room_gift_admin_v1() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin perform student_earned_verification_private.require_owner();
return jsonb_build_object('settings',(select to_jsonb(s)-'singleton' from student_room_gifts_private.settings s),
 'tasks',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'label',t.label,'period',t.period,'points',r.points) order by t.period,t.label) from student_earned_verification_private.xp_tasks t left join student_room_gifts_private.task_rewards r on t.id=r.task_id where t.active),'[]'::jsonb),
 'catalog',coalesce((select jsonb_agg(to_jsonb(c) order by c.price) from student_room_gifts_private.catalog c),'[]'::jsonb));end $$;

create or replace function public.student_room_gift_admin_save_v1(p_kind text,p_id text,p_points integer,p_active boolean default true,p_weekly integer default null) returns jsonb
language plpgsql security definer set search_path='' as $$begin
 perform student_earned_verification_private.require_owner();
 if p_kind='settings' and p_points between 0 and 10000 and p_weekly between 0 and 10000 then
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
revoke all on all functions in schema student_room_gifts_private from public,anon,authenticated;
revoke all on function public.student_room_gift_treasury_v1(),public.student_room_gift_send_v1(uuid,uuid,text,uuid,integer),public.student_room_gift_events_v1(uuid),public.student_room_gift_admin_v1(),public.student_room_gift_admin_save_v1(text,text,integer,boolean,integer) from public,anon,authenticated;
grant execute on function public.student_room_gift_treasury_v1(),public.student_room_gift_send_v1(uuid,uuid,text,uuid,integer),public.student_room_gift_events_v1(uuid),public.student_room_gift_admin_v1(),public.student_room_gift_admin_save_v1(text,text,integer,boolean,integer) to authenticated;
commit;
