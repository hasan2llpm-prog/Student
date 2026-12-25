-- Permit authenticated clients to read only the single non-personal price row.
CREATE POLICY student_social_room_settings_read_authenticated ON public.student_social_room_settings FOR SELECT TO authenticated USING (id=1);
GRANT SELECT ON public.student_social_room_settings TO authenticated;
