-- Preview-only copy: never change legacy home_ads or its storage objects.
create table public.student_preview_home_ads_v1 (
 id uuid primary key default gen_random_uuid(), title text not null,
 image_url text not null, image_path text not null, link_url text,
 sort_order integer not null default 0, is_active boolean not null default true,
 starts_at timestamptz, ends_at timestamptz, created_by uuid,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 check(ends_at is null or starts_at is null or ends_at>starts_at)
);
insert into public.student_preview_home_ads_v1 select id,coalesce(nullif(trim(title),''),'إعلان'),image_url,coalesce(image_path,''),nullif(link_url,''),sort_order,is_active,starts_at,ends_at,created_by,created_at,updated_at from public.home_ads;
alter table public.student_preview_home_ads_v1 enable row level security;
revoke all on public.student_preview_home_ads_v1 from public,anon,authenticated;
grant select on public.student_preview_home_ads_v1 to authenticated;
create policy preview_home_ads_select on public.student_preview_home_ads_v1 for select to authenticated using (
 (is_active and (starts_at is null or starts_at<=now()) and (ends_at is null or ends_at>now()))
 or (select public.student_is_dashboard_admin_v1())
);
create index preview_home_ads_order on public.student_preview_home_ads_v1(sort_order,id);
alter publication supabase_realtime add table public.student_preview_home_ads_v1;
insert into public.student_preview_flags_v1(feature_key,name,state) values ('home_ads','إعلانات الرئيسية','active') on conflict(feature_key) do nothing;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('student-preview-home-ads','student-preview-home-ads',true,5242880,array['image/jpeg','image/png','image/webp']);
create policy preview_ads_upload on storage.objects for insert to authenticated with check (
 bucket_id='student-preview-home-ads' and (select public.student_is_dashboard_admin_v1()) and split_part(name,'/',1)=(select auth.uid())::text
);
-- Existing storage policies cannot grant other users access to this new bucket.
create policy preview_ads_upload_guard on storage.objects as restrictive for insert to authenticated with check(
 bucket_id<>'student-preview-home-ads' or ((select public.student_is_dashboard_admin_v1()) and split_part(name,'/',1)=(select auth.uid())::text)
);
create policy preview_ads_anon_guard on storage.objects as restrictive for insert to anon with check(bucket_id<>'student-preview-home-ads');
create policy preview_ads_update_guard on storage.objects as restrictive for update to public using(bucket_id<>'student-preview-home-ads') with check(bucket_id<>'student-preview-home-ads');
create policy preview_ads_delete_guard on storage.objects as restrictive for delete to public using(bucket_id<>'student-preview-home-ads');

create function public.student_preview_home_ad_save_v1(p_id uuid,p_expected timestamptz,p_title text,p_path text,p_link text,p_order integer,p_active boolean,p_start timestamptz,p_end timestamptz)
returns public.student_preview_home_ads_v1 language plpgsql security definer set search_path='' as $$
declare old public.student_preview_home_ads_v1; r public.student_preview_home_ads_v1; t text:=trim(coalesce(p_title,'')); l text:=nullif(trim(coalesce(p_link,'')),''); u text;
begin
 perform student_preview_admin_private.require('flags');
 if length(t) not between 1 and 100 or (p_order is null or p_order not between 0 and 10000) or p_active is null or (p_start is not null and p_end is not null and p_end<=p_start) then raise exception 'invalid_ad'; end if;
 if l is not null and (length(l)>1000 or l !~ '^https://[A-Za-z0-9][A-Za-z0-9.-]*(:443)?([/?#][^[:space:]]*)?$' or l ~ '[\\]') then raise exception 'invalid_ad_link'; end if;
 if p_id is not null then
  select * into old from public.student_preview_home_ads_v1 where id=p_id for update;
  if not found or old.updated_at is distinct from p_expected then raise exception 'refresh_required'; end if;
 end if;
 if p_id is not null and p_path is null then
  u:=old.image_url; p_path:=old.image_path;
 else
  if p_path is null or p_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|png|webp)$' or split_part(p_path,'/',1)<>auth.uid()::text or not exists(select 1 from storage.objects where bucket_id='student-preview-home-ads' and name=p_path) then raise exception 'invalid_ad_image'; end if;
  u:='https://mlcbixsyizsuxxfjwrym.supabase.co/storage/v1/object/public/student-preview-home-ads/'||p_path;
 end if;
 if p_id is null then
  insert into public.student_preview_home_ads_v1(title,image_url,image_path,link_url,sort_order,is_active,starts_at,ends_at,created_by)
  values(t,u,p_path,l,p_order,p_active,p_start,p_end,auth.uid()) returning * into r;
 else
  update public.student_preview_home_ads_v1 set title=t,image_url=u,image_path=p_path,link_url=l,sort_order=p_order,is_active=p_active,starts_at=p_start,ends_at=p_end,updated_at=clock_timestamp() where id=p_id returning * into r;
 end if;
 perform student_preview_admin_private.audit('home_ad_save','home_ad',r.id::text,jsonb_build_object('active',r.is_active));
 return r;
end $$;
revoke all on function public.student_preview_home_ad_save_v1(uuid,timestamptz,text,text,text,integer,boolean,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.student_preview_home_ad_save_v1(uuid,timestamptz,text,text,text,integer,boolean,timestamptz,timestamptz) to authenticated;
