-- Owner-requested, labeled demo notices. Does not create fake users, and does not broadcast.
create or replace function lab_private.demo_push_notice() returns uuid language plpgsql security definer set search_path='' as $$declare me uuid:=auth.uid();result uuid;begin
 if me is null then raise exception 'Authentication required';end if;
 if exists(select 1 from public.notifications where user_id=me and kind='lab_demo_push' and created_at>now()-interval '30 seconds') then raise exception 'انتظر قليلاً قبل إعادة التجربة';end if;
 insert into public.notifications(user_id,type,kind,title,body,metadata) values(me,'lab_demo_push','lab_demo_push','إشعار تجريبي · Student','هذا اختبار بطاقة الإشعار خارج تطبيق Student Lab فقط.',jsonb_build_object('lab_demo',true)) returning id into result;return result;
end;$$;
create or replace function public.lab_notice_demo_push() returns uuid language sql set search_path='' as $$select lab_private.demo_push_notice()$$;
revoke all on function lab_private.demo_push_notice(),public.lab_notice_demo_push() from public,anon;
grant execute on function lab_private.demo_push_notice(),public.lab_notice_demo_push() to authenticated;
