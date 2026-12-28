insert into public.student_preview_flags_v1(feature_key,name,description,state) values
 ('visual_theme','الثيم الملون','تشغيل الثيم الملون والحدود المضيئة في التطبيق.','active'),
 ('home_compact','تصغير الرئيسية','عرض الرئيسية والإعلانات والأيقونات بتنسيق مصغر.','active'),
 ('game_friend_invites','تحديات الأصدقاء','السماح بالبحث عن الأصدقاء المتصلين وإرسال دعوات التحدي.','active')
on conflict(feature_key) do nothing;
-- New invites only; previously opened matches can finish.
do $$
declare definition text;
begin
 select pg_get_functiondef('public.student_preview_game_invite_v1(text,text)'::regprocedure) into definition;
 if position('game_friend_invites' in definition)=0 then
  definition:=replace(definition,
   'if not student_preview_games_private.is_online(other) then',
   'if not exists(select 1 from public.student_preview_flags_v1 where feature_key=''game_friend_invites'' and (state=''active'' or (state=''scheduled'' and launch_at<=now()))) then raise exception ''game_feature_disabled''; end if; if not student_preview_games_private.is_online(other) then');
  execute definition;
 end if;
end $$;
-- Initialize the ticker only while blank; admin edits are never overwritten.
update public.student_preview_flags_v1
 set description=E'اختبر مستواك لتظهر لك مفردات وتحديات مناسبة.\nابحث عن أصدقائك بالاسم أو اليوزر من أول حرف.',updated_at=now()
 where feature_key='home_news_ticker' and btrim(description)='';
