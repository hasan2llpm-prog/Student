-- Isolated beta draft: deliver an in-app notification to the invited account.
begin;
create or replace function student_duel_private.notify_invitation() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.status='pending' then
  insert into public.notifications(user_id,actor_id,type,kind,title,body,reference_type,reference_id,link,icon)
  values(new.invitee_id,new.inviter_id,'word_duel','word_duel','دعوة تحدي المفردات','دعاك زميل للمبارزة. افتح الدعوة للقبول أو الرفض.','word_duel',new.id,'word_duel/'||new.id::text,'🏆');
 end if;
 return new;
end $$;
revoke all on function student_duel_private.notify_invitation() from public,anon,authenticated;
drop trigger if exists student_duel_invite_notification on public.student_word_duels_beta_v1;
create trigger student_duel_invite_notification after insert on public.student_word_duels_beta_v1
for each row execute function student_duel_private.notify_invitation();
commit;
