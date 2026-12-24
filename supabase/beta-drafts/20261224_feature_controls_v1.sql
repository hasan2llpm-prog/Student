-- Beta-only dynamic feature control. REVIEW and apply to an isolated Beta database
-- after authorization; this draft does not modify the existing Stable flags.
begin;

create table if not exists public.student_beta_feature_controls_v1 (
    feature_key text primary key check (feature_key in (
      'stories','reels','posts','chats','rooms','store','diamonds','file_reader','speech','education','game_hub','guess_game','word_duel','context_run','listen_spell','guess_game_diamonds')),
    scope text not null default 'beta' check (scope = 'beta'),
    availability text not null check (availability in ('ACTIVE','HIDDEN','COMING_SOON','SCHEDULED')),
    custom_message text not null default '' check (char_length(custom_message) <= 500),
    launch_at timestamptz,
    updated_at timestamptz not null default clock_timestamp(),
    check ((availability = 'SCHEDULED') = (launch_at is not null))
);

-- Add newly registered controls safely if an earlier isolated draft was applied.
alter table public.student_beta_feature_controls_v1 drop constraint if exists student_beta_feature_controls_v1_feature_key_check;
alter table public.student_beta_feature_controls_v1 add constraint student_beta_feature_controls_v1_feature_key_check
check (feature_key in ('stories','reels','posts','chats','rooms','store','diamonds','file_reader','speech','education','game_hub','guess_game','word_duel','context_run','listen_spell','guess_game_diamonds'));

-- Defaults intentionally preserve the current Beta rollout. Never overwrite an
-- administrator's earlier choice when reapplying the draft.
insert into public.student_beta_feature_controls_v1(feature_key, availability) values
 ('stories','HIDDEN'), ('reels','ACTIVE'), ('posts','ACTIVE'), ('chats','ACTIVE'),
 ('rooms','ACTIVE'), ('store','COMING_SOON'), ('diamonds','ACTIVE'),
 ('file_reader','ACTIVE'), ('speech','ACTIVE'), ('education','COMING_SOON'),
 ('game_hub','ACTIVE'), ('guess_game','ACTIVE'), ('word_duel','ACTIVE'), ('context_run','ACTIVE'), ('listen_spell','ACTIVE'),
 ('guess_game_diamonds','HIDDEN')
on conflict(feature_key) do nothing;

alter table public.student_beta_feature_controls_v1 enable row level security;
revoke all on public.student_beta_feature_controls_v1 from public, anon, authenticated;
grant select on public.student_beta_feature_controls_v1 to authenticated;

drop policy if exists beta_feature_controls_authenticated_read on public.student_beta_feature_controls_v1;
create policy beta_feature_controls_authenticated_read on public.student_beta_feature_controls_v1
    for select to authenticated using ((select auth.uid()) is not null and scope = 'beta');

-- Snapshot gives the client a trusted UTC clock and all configuration rows
-- in one request, including after a missed Realtime event.
create or replace function public.student_beta_feature_snapshot_v1()
returns jsonb language sql stable security invoker set search_path = '' as $$
    select jsonb_build_object(
        'server_now', statement_timestamp(),
        'controls', coalesce(jsonb_agg(to_jsonb(c) order by c.feature_key), '[]'::jsonb)
    )
    from public.student_beta_feature_controls_v1 c
    where auth.uid() is not null and c.scope = 'beta'
$$;
revoke all on function public.student_beta_feature_snapshot_v1() from public, anon;
grant execute on function public.student_beta_feature_snapshot_v1() to authenticated;

-- The only authenticated write path. The current_user_is_admin() check is made
-- on the database, not inferred from a client role. Optimistic concurrency
-- avoids silently overwriting a newer setting made by another administrator.
create or replace function public.student_beta_feature_save_v1(
    p_feature_key text, p_availability text, p_custom_message text,
    p_launch_at timestamptz, p_expected_updated_at timestamptz
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    saved public.student_beta_feature_controls_v1%rowtype;
    requested_status text := upper(trim(coalesce(p_availability, '')));
begin
    if auth.uid() is null or not coalesce(public.current_user_is_admin(),false) then
        raise exception 'forbidden' using errcode = '42501';
    end if;
    if p_feature_key is null or p_feature_key not in
        ('stories','reels','posts','chats','rooms','store','diamonds','file_reader','speech','education','game_hub','guess_game','word_duel','context_run','listen_spell','guess_game_diamonds') then
        raise exception 'invalid_feature';
    end if;
    if requested_status not in ('ACTIVE','HIDDEN','COMING_SOON','SCHEDULED') then
        raise exception 'invalid_status';
    end if;
    if char_length(coalesce(p_custom_message,'')) > 500 then
        raise exception 'message_too_long';
    end if;
    if requested_status = 'SCHEDULED' then
        if p_launch_at is null or p_launch_at <= statement_timestamp() then
            raise exception 'launch_must_be_in_future';
        end if;
    elsif p_launch_at is not null then
        raise exception 'launch_requires_scheduled_status';
    end if;
    if p_expected_updated_at is null then raise exception 'refresh_required'; end if;

    update public.student_beta_feature_controls_v1 c
       set availability = requested_status, custom_message = trim(coalesce(p_custom_message,'')),
           launch_at = p_launch_at, updated_at = clock_timestamp()
     where c.feature_key = p_feature_key and c.scope = 'beta'
       and c.updated_at = p_expected_updated_at returning c.* into saved;
    if not found then raise exception 'feature_changed_refresh_required' using errcode = '40001'; end if;
    return jsonb_build_object('server_now', statement_timestamp(), 'control', to_jsonb(saved));
end $$;
revoke all on function public.student_beta_feature_save_v1(text,text,text,timestamptz,timestamptz) from public, anon;
grant execute on function public.student_beta_feature_save_v1(text,text,text,timestamptz,timestamptz) to authenticated;

-- Realtime can stream the same RLS-readable Beta config rows. Existing Stable
-- tables and their publication settings are not changed.
do $$
begin
    if exists (select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime')
       and not exists (select 1 from pg_catalog.pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public'
                        and tablename = 'student_beta_feature_controls_v1') then
        alter publication supabase_realtime add table public.student_beta_feature_controls_v1;
    end if;
end $$;
commit;
