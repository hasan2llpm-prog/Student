do $migration$
declare d text:=pg_get_functiondef('public.student_admin_activity_trigger()'::regprocedure);
 needle text:=' perform public.student_create_notification(null,v_actor,v_title,v_body,''admin_activity'',''🛡️'',null,''admin'',v_safe);';
 patch text:=$patch$
 if tg_table_name='follows' then
  declare
   v_follow_target uuid:=nullif(v_row->>'following_id','')::uuid;
   v_target_name text; v_target_username text; v_target_label text;
  begin
   select nullif(left(regexp_replace(coalesce(nullif(btrim(p.full_name),''),nullif(btrim(p.display_name),''),''),'[[:cntrl:]]',' ','g'),80),''),
          nullif(left(regexp_replace(coalesce(nullif(btrim(p.username),''),''),'[[:cntrl:]]',' ','g'),40),'')
    into v_target_name,v_target_username from public.profiles p where p.id=v_follow_target;
   v_target_label:=coalesce(v_target_name,case when v_target_username is not null then '@'||trim(both '@' from v_target_username) end,'الاسم غير متاح');
   if v_target_name is not null and v_target_username is not null and lower(v_target_name)<>lower(v_target_username) then
    v_target_label:=v_target_label||' (@'||trim(both '@' from v_target_username)||')';
   end if;
   v_body:=v_account_label||case tg_op when 'INSERT' then ' تابع ' when 'DELETE' then ' ألغى متابعة ' else ' عدّل متابعة ' end||v_target_label;
   if v_performer is not null and v_performer is distinct from v_account then
    v_body:=v_body||E'\nالمنفّذ: '||coalesce(v_actor_name,'الاسم غير متاح');
   end if;
   v_safe:=v_safe||jsonb_strip_nulls(jsonb_build_object('follower_id',v_account,'following_id',v_follow_target,'follower_label',v_account_label,'following_label',v_target_label,'target_name',coalesce(v_target_name,v_target_username)));
  end;
 end if;
$patch$;
begin
 if position('''follower_label'',v_account_label' in d)>0 then return;end if;
 if position(needle in d)=0 then raise exception 'admin_activity_trigger_version_changed';end if;
 execute replace(d,needle,patch||needle);
end $migration$;
