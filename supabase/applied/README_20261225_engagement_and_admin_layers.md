# Engagement and foreground navigation repair

Applied to Student production Supabase: 20261225113233_student_social_engagement_people_verified. All four engagement list RPCs tested with transactional synthetic fixtures (rolled back), including cursor tie ordering, blocked account exclusion and anonymous denial; post-apply privileges verified. No real engagement mutations.

Android personal stable branch: replace native admin action dialogs with in-content forms, inline expandable choices, exclusive selection, and guarded back navigation. Community and post detail present liker lists as independent pages, with distinct count buttons; community comment reactions and options isolated. Reel liker and comment reactor layers no longer stack with the respective feed/sheet. Existing permission checks and destructive confirmations retained. No APK build, device test, or public release performed; verify Android compilation/device behavior when requested.
