-- Activate only the community and post sections when the matching web bundle is published.
-- Existing post/comment/like records and unrelated features are untouched.
update public.student_preview_flags_v1
set state='active', message='', launch_at=null, updated_at=clock_timestamp()
where feature_key in ('community','posts') and state='coming_soon';
