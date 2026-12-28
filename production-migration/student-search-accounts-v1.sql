create or replace function public.student_search_accounts_v1(p_term text)
returns table(id uuid,full_name text,username text,avatar_url text,governorate text,role text,is_verified boolean,verification_color text)
language sql stable security invoker set search_path='' as $$
 with q as (select lower(left(trim(leading '@' from btrim(coalesce(p_term,''))),120)) as term)
 select p.id,p.full_name,p.username,p.avatar_url,p.governorate,p.role,p.is_verified,p.verification_color
 from public.profiles p cross join q
 where auth.uid() is not null and length(q.term)>0 and nullif(btrim(p.username),'') is not null
 and (strpos(lower(coalesce(p.full_name,'')),q.term)>0 or strpos(lower(p.username),q.term)>0)
 order by case when lower(p.username)=q.term then 0 when strpos(lower(p.username),q.term)=1 then 1 when strpos(lower(coalesce(p.full_name,'')),q.term)=1 then 2 else 3 end,lower(p.username),p.id
 limit 30
$$;
revoke all on function public.student_search_accounts_v1(text) from public,anon;
grant execute on function public.student_search_accounts_v1(text) to authenticated;
