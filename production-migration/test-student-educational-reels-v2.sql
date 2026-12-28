-- Run AFTER migration in a disposable DB or same rollback transaction.
update public.student_preview_flags_v1 set state='active' where feature_key='educational_reels';
do $$
declare owner_id uuid;viewer_id uuid;req uuid:=gen_random_uuid();r jsonb;i uuid;
begin
 select p.id into owner_id from public.profiles p join auth.users a on a.id=p.id where p.account_status='public' and (a.banned_until is null or a.banned_until<=now()) limit 1;
 select p.id into viewer_id from public.profiles p join auth.users a on a.id=p.id where p.account_status='public' and p.id<>owner_id and (a.banned_until is null or a.banned_until<=now()) and not exists(select 1 from public.blocks b where (b.blocker_id=p.id and b.blocked_id=owner_id) or (b.blocker_id=owner_id and b.blocked_id=p.id)) limit 1;
 if owner_id is null or viewer_id is null then raise exception 'fixture missing';end if;
 r:=public.student_reel_v2_reserve(owner_id,req,'TEST','rollback','video/mp4',1000,100);
 i:=(r->>'id')::uuid;
 if r->>'state'<>'pending' then raise exception 'reservation';end if;
 if public.student_reel_v2_reserve(owner_id,req,'TEST','rollback','video/mp4',1000,100)->>'id'<>i::text then raise exception 'reservation dedup';end if;
 if public.student_reel_v2_read_info(viewer_id,i) is not null then raise exception 'pending visible';end if;
 r:=public.student_reel_v2_claim_finish(owner_id,i);
 if r->>'state'<>'verifying' then raise exception 'claim';end if;
 begin perform public.student_reel_v2_claim_finish(owner_id,i);raise exception 'claim duplicate allowed';exception when others then if sqlerrm<>'reel_verifying' then raise;end if;end;
 begin perform public.student_reel_v2_finalize(owner_id,i,62,720,1280,1000,100);raise exception 'invalid duration';exception when others then if sqlerrm<>'reel_invalid_media' then raise;end if;end;
 r:=public.student_reel_v2_finalize(owner_id,i,60,720,1280,1000,100);
 if r->>'state'<>'ready' then raise exception 'publish';end if;
 if public.student_reel_v2_read_info(viewer_id,i) is null then raise exception 'read authorization';end if;
 perform set_config('request.jwt.claim.sub',viewer_id::text,true);
 if public.student_reel_v2_get(i)->>'id'<>i::text then raise exception 'get';end if;
 if jsonb_array_length(public.student_reel_v2_feed())<>1 then raise exception 'feed';end if;
 if (public.student_reel_v2_like(i,true)->>'likes_count')::int<>1 or (public.student_reel_v2_like(i,true)->>'likes_count')::int<>1 or (public.student_reel_v2_like(i,false)->>'likes_count')::int<>0 then raise exception 'like dedup';end if;
 if not public.student_reel_v2_report(i,'test rollback') then raise exception 'report';end if;
 begin perform public.student_reel_v2_remove(viewer_id,i);raise exception 'foreign removal allowed';exception when others then if sqlerrm<>'reel_not_found' then raise;end if;end;
 perform public.student_reel_v2_remove(owner_id,i);
 if public.student_reel_v2_get(i) is not null or public.student_reel_v2_read_info(viewer_id,i) is not null then raise exception 'removed visible';end if;
 if jsonb_array_length(public.student_reel_v2_cleanup_candidates())<>0 then raise exception 'cleanup before signed expiry';end if;
 update student_reels_v2_private.reels set expires_at=now()-interval '11min' where id=i;
 if jsonb_array_length(public.student_reel_v2_cleanup_candidates())<>1 or not public.student_reel_v2_cleanup_done(i,'all') then raise exception 'cleanup';end if;
 if has_function_privilege('authenticated','public.student_reel_v2_finalize(uuid,uuid,numeric,int,int,bigint,bigint)','execute') then raise exception 'unsafe service grant';end if;
 if has_schema_privilege('authenticated','student_reels_v2_private','usage') then raise exception 'private schema exposure';end if;
end $$;
select 'reels_v2_pass' as result;
