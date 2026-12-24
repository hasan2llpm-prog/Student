-- Enrich existing admin-only notification generators only; no new trigger/source,
-- no historical row rewrites, no change to daily/admin broadcasts or voice/study.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
create or replace function public.student_admin_activity_trigger()
returns trigger language plpgsql security definer set search_path=pg_catalog as $activity$
declare
 v_new jsonb:=case when tg_op='DELETE' then '{}'::jsonb else to_jsonb(new) end;
 v_old jsonb:=case when tg_op='INSERT' then '{}'::jsonb else to_jsonb(old) end;
 v_row jsonb; v_account uuid; v_performer uuid:=auth.uid(); v_actor uuid;
 v_name text; v_username text; v_actor_name text; v_performer_user text;
 v_account_label text; v_title text; v_body text; v_row_id text;
 v_fields text[]:=array[]::text[]; v_safe jsonb;
begin
 v_row:=case when tg_op='DELETE' then v_old else v_new end;
 v_row_id:=coalesce(v_row->>'id','');
 -- Associated account is from the actual changed database row, never free-form text.
 v_account:=case when tg_table_name='profiles' then nullif(v_row->>'id','')::uuid
  when tg_table_name='follows' then nullif(v_row->>'follower_id','')::uuid
  else coalesce(nullif(v_row->>'user_id','')::uuid,nullif(v_row->>'author_id','')::uuid,
       nullif(v_row->>'sender_id','')::uuid,nullif(v_row->>'owner_id','')::uuid,
       nullif(v_row->>'reporter_id','')::uuid,v_performer) end;
 v_actor:=coalesce(v_performer,v_account);
 if tg_table_name='profiles' then
  -- AFTER DELETE has no remaining profile, so use the trusted OLD profile snapshot.
  v_name:=coalesce(nullif(btrim(v_row->>'full_name'),''),nullif(btrim(v_row->>'display_name'),''));
  v_username:=nullif(btrim(v_row->>'username'),'');
 elsif v_account is not null then
  select coalesce(nullif(btrim(p.full_name),''),nullif(btrim(p.display_name),'')),nullif(btrim(p.username),'')
   into v_name,v_username from public.profiles p where p.id=v_account;
 end if;
 v_name:=nullif(left(regexp_replace(coalesce(v_name,''),'[[:cntrl:]]',' ','g'),80),'');
 v_username:=nullif(left(regexp_replace(coalesce(v_username,''),'[[:cntrl:]]',' ','g'),40),'');
 v_account_label:=coalesce(v_name,case when v_username is not null then '@'||trim(both '@' from v_username) end,'الاسم غير متاح');
 if v_name is not null and v_username is not null and lower(v_name)<>lower(v_username) then
  v_account_label:=v_account_label||' (@'||trim(both '@' from v_username)||')';
 end if;
 if v_actor=v_account then
  v_actor_name:=coalesce(v_name,v_username);
 elsif v_actor is not null then
  select coalesce(nullif(btrim(p.full_name),''),nullif(btrim(p.display_name),'')),nullif(btrim(p.username),'')
   into v_actor_name,v_performer_user from public.profiles p where p.id=v_actor;
  v_actor_name:=coalesce(nullif(left(regexp_replace(coalesce(v_actor_name,''),'[[:cntrl:]]',' ','g'),80),''),
     case when nullif(btrim(v_performer_user),'') is not null then '@'||left(regexp_replace(trim(both '@' from v_performer_user),'[[:cntrl:]]',' ','g'),40) end);
 end if;

 -- Only field categories, never changed values, are exposed in the admin notification.
 if tg_table_name='profiles' and tg_op='UPDATE' then
  v_fields:=array_remove(array[
   case when v_old->'full_name' is distinct from v_new->'full_name' or v_old->'display_name' is distinct from v_new->'display_name' then 'الاسم' end,
   case when v_old->'username' is distinct from v_new->'username' then 'اسم المستخدم' end,
   case when v_old->'avatar_url' is distinct from v_new->'avatar_url' then 'صورة الحساب' end,
   case when v_old->'governorate' is distinct from v_new->'governorate' or v_old->'city' is distinct from v_new->'city' then 'المحافظة أو المدينة' end,
   case when v_old->'requested_role' is distinct from v_new->'requested_role' or v_old->'role' is distinct from v_new->'role' or v_old->'account_type_selected' is distinct from v_new->'account_type_selected' then 'نوع الحساب أو الصلاحية' end,
   case when v_old->'is_verified' is distinct from v_new->'is_verified' or v_old->'verification_color' is distinct from v_new->'verification_color' or v_old->'verification_source' is distinct from v_new->'verification_source' then 'توثيق الحساب' end,
   case when v_old->'bio' is distinct from v_new->'bio' then 'النبذة' end,
   case when v_old->'account_status' is distinct from v_new->'account_status' then 'حالة الحساب' end,
   case when v_old->'school_name' is distinct from v_new->'school_name' or v_old->'university_name' is distinct from v_new->'university_name' or v_old->'university' is distinct from v_new->'university' or v_old->'stage' is distinct from v_new->'stage' or v_old->'education_stage' is distinct from v_new->'education_stage' or v_old->'grade_name' is distinct from v_new->'grade_name' then 'البيانات الدراسية' end
  ],null);
 end if;
 v_title:=case tg_table_name
  when 'profiles' then case tg_op when 'INSERT' then 'إنشاء حساب جديد' when 'DELETE' then 'حذف حساب' else
   case when cardinality(v_fields)>0 then 'تحديث بيانات الحساب'
    when v_old->'last_active_at' is distinct from v_new->'last_active_at'
      and (v_old-array['last_active_at','updated_at'])=(v_new-array['last_active_at','updated_at']) then 'تحديث نشاط الحساب'
    else 'تحديث الحساب' end end
  when 'posts' then case tg_op when 'INSERT' then 'نشر منشور' when 'DELETE' then 'حذف منشور' else 'تحديث منشور' end
  when 'reels' then case tg_op when 'INSERT' then 'نشر ريلز' when 'DELETE' then 'حذف ريلز' else 'تحديث ريلز' end
  when 'stories' then case tg_op when 'INSERT' then 'نشر ستوري' when 'DELETE' then 'حذف ستوري' else 'تحديث ستوري' end
  when 'comments' then case tg_op when 'INSERT' then 'إضافة تعليق' when 'DELETE' then 'حذف تعليق' else 'تحديث تعليق' end
  when 'reel_comments' then case tg_op when 'INSERT' then 'إضافة تعليق ريلز' when 'DELETE' then 'حذف تعليق ريلز' else 'تحديث تعليق ريلز' end
  when 'post_likes' then case tg_op when 'INSERT' then 'إعجاب بمنشور' when 'DELETE' then 'إلغاء إعجاب بمنشور' else 'تحديث إعجاب بمنشور' end
  when 'reel_likes' then case tg_op when 'INSERT' then 'إعجاب بريلز' when 'DELETE' then 'إلغاء إعجاب بريلز' else 'تحديث إعجاب بريلز' end
  when 'follows' then case tg_op when 'INSERT' then 'متابعة حساب' when 'DELETE' then 'إلغاء متابعة حساب' else 'تحديث متابعة حساب' end
  when 'reports' then case tg_op when 'INSERT' then 'إضافة بلاغ' when 'DELETE' then 'حذف بلاغ' else 'تحديث بلاغ' end
  when 'reel_reports' then case tg_op when 'INSERT' then 'بلاغ جديد عن ريلز' when 'DELETE' then 'حذف بلاغ ريلز' else 'تحديث بلاغ ريلز' end
  when 'store_orders' then case tg_op when 'INSERT' then 'طلب متجر جديد' when 'DELETE' then 'حذف طلب متجر' else 'تحديث طلب متجر' end
  when 'store_task_claims' then case tg_op when 'INSERT' then 'إضافة مطالبة مهمة ألماس' when 'DELETE' then 'حذف مطالبة مهمة ألماس' else 'تحديث مطالبة مهمة ألماس' end
  else case tg_op when 'INSERT' then 'إضافة داخل التطبيق' when 'DELETE' then 'حذف داخل التطبيق' else 'تحديث داخل التطبيق' end end;
 v_body:='الحساب: '||v_account_label;
 if v_performer is not null and v_performer is distinct from v_account then
  v_body:=v_body||E'\nالمنفّذ: '||coalesce(v_actor_name,'الاسم غير متاح');
 end if;
 if cardinality(v_fields)>0 then v_body:=v_body||E'\nالبيانات المعدّلة: '||array_to_string(v_fields,'، '); end if;
 v_safe:=jsonb_strip_nulls(jsonb_build_object(
  'table',tg_table_name,'operation',tg_op,'row_id',v_row_id,
  'account_id',v_account,'account_name',coalesce(v_name,v_username),'actor_name',v_actor_name,
  'performed_by_id',v_performer,'action_type',tg_table_name||'_'||lower(tg_op),
  'action_label',v_title,'changed_fields',to_jsonb(v_fields)));
 perform public.student_create_notification(null,v_actor,v_title,v_body,'admin_activity','🛡️',null,'admin',v_safe);
 if tg_op='DELETE' then return old; end if;
 return new;
exception when others then
 -- Preserve original behavior: reporting must not break the inspected transaction.
 if tg_op='DELETE' then return old; end if;
 return new;
end $activity$;
commit;
