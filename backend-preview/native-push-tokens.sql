
create table lab_private.native_preview_push_tokens(
 user_id uuid not null references auth.users(id) on delete cascade,token text primary key,active boolean not null default true,updated_at timestamptz not null default now()
);
alter table lab_private.native_preview_push_tokens enable row level security;
revoke all on lab_private.native_preview_push_tokens from public,anon,authenticated;
create function public.lab_native_push_register(p_token text) returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or p_token is null or length(p_token) not between 40 and 4096 or p_token !~ '^[A-Za-z0-9_:.-]+$' then raise exception 'رمز جهاز غير صالح';end if;
 if (select count(*) from lab_private.native_preview_push_tokens where user_id=auth.uid() and active and token<>p_token)>=5 then raise exception 'عدد الأجهزة المسموح به 5';end if;
 insert into lab_private.native_preview_push_tokens(user_id,token) values(auth.uid(),p_token)
 on conflict(token) do update set active=true,updated_at=now() where lab_private.native_preview_push_tokens.user_id=auth.uid();
 if not found then raise exception 'رمز الجهاز مرتبط بحساب اختبار آخر؛ سجّل الخروج أولاً';end if;
end$$;
create function public.lab_native_push_status(p_token text) returns boolean language sql stable security definer set search_path='' as $$select auth.uid() is not null and exists(select 1 from lab_private.native_preview_push_tokens where user_id=auth.uid() and token=p_token and active)$$;
create function public.lab_native_push_disable(p_token text) returns void language plpgsql security definer set search_path='' as $$begin if auth.uid() is not null then update lab_private.native_preview_push_tokens set active=false,updated_at=now() where user_id=auth.uid() and token=p_token;end if;end$$;
revoke all on function public.lab_native_push_register(text),public.lab_native_push_status(text),public.lab_native_push_disable(text) from public,anon;
grant execute on function public.lab_native_push_register(text),public.lab_native_push_status(text),public.lab_native_push_disable(text) to authenticated;

