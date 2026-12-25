-- Release default unreleased Preview features only; preserve administrator custom schedules.
update public.student_preview_flags_v1 set state='active',message='',updated_at=now()
where feature_key in ('game_guess','game_duel','game_context','game_listen','game_odd','game_wheel','game_truefalse')
and state='coming_soon' and message='سيتوفر قريباً' and launch_at is null;
update public.student_preview_flags_v1 set state='active',updated_at=now()
where feature_key='follow_suggestions' and state='coming_soon' and coalesce(message,'')='' and launch_at is null;
