
-- Preview overrides are separate from the original 5,000-entry asset.
create table public.lab_vocabulary_overrides(
 rank integer primary key check(rank between 1 and 5000),
 word text not null check(length(trim(word)) between 1 and 100),
 meaning_ar text not null check(length(trim(meaning_ar)) between 1 and 500),
 level text not null check(level in('A1','A2','B1','B2','C1','B2/C1')),
 part_of_speech text not null default '',updated_at timestamptz not null default now()
);
alter table public.lab_vocabulary_overrides enable row level security;
revoke all on public.lab_vocabulary_overrides from public,anon,authenticated;
grant select on public.lab_vocabulary_overrides to authenticated;
create policy lab_vocabulary_read on public.lab_vocabulary_overrides for select to authenticated using(true);
create function lab_private.vocabulary_override_save(p_rank integer,p_word text,p_meaning text,p_level text,p_pos text) returns void language plpgsql security definer set search_path='' as $$
begin
 if not lab_private.staff_has('content') then raise exception 'غير مصرح';end if;
 if p_rank not between 1 and 5000 or coalesce(length(trim(p_word)),0) not between 1 and 100 or coalesce(length(trim(p_meaning)),0) not between 1 and 500 or p_level not in('A1','A2','B1','B2','C1','B2/C1') or length(coalesce(p_pos,''))>60 then raise exception 'بيانات الكلمة غير صالحة';end if;
 insert into public.lab_vocabulary_overrides(rank,word,meaning_ar,level,part_of_speech) values(p_rank,trim(p_word),trim(p_meaning),p_level,trim(coalesce(p_pos,'')))
 on conflict(rank) do update set word=excluded.word,meaning_ar=excluded.meaning_ar,level=excluded.level,part_of_speech=excluded.part_of_speech,updated_at=now();
 perform lab_private.log_admin('vocabulary_override','vocabulary',p_rank::text);
end$$;
create function public.lab_vocabulary_override_save(p_rank integer,p_word text,p_meaning text,p_level text,p_pos text) returns void language sql set search_path='' as $$select lab_private.vocabulary_override_save(p_rank,p_word,p_meaning,p_level,p_pos)$$;
revoke all on function lab_private.vocabulary_override_save(integer,text,text,text,text),public.lab_vocabulary_override_save(integer,text,text,text,text) from public,anon;
grant execute on function lab_private.vocabulary_override_save(integer,text,text,text,text),public.lab_vocabulary_override_save(integer,text,text,text,text) to authenticated;
alter publication supabase_realtime add table public.lab_vocabulary_overrides;

