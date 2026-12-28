CREATE OR REPLACE FUNCTION public.student_smart_notification_page_beta(p_limit integer DEFAULT 15, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
 with events as materialized (select * from public.student_smart_notification_events_beta()),
 ranked as (select e.*,row_number() over(partition by e.group_key order by e.created_at desc,e.event_id desc) rn from events e),
 summaries as (
  select e.group_key,count(*)::int event_count,count(distinct e.actor_id)::int actor_count,bool_and(e.is_read) is_read,count(*) filter(where not e.is_read)::int unread_count
  from events e group by e.group_key
 ),
 page as (
  select r.*,s.event_count,s.actor_count,s.is_read grouped_read,s.unread_count
  from ranked r join summaries s using(group_key)
  where r.rn=1 and (p_before is null or (r.created_at,r.event_id)<(p_before,coalesce(p_before_id,'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
  order by r.created_at desc,r.event_id desc limit greatest(1,least(coalesce(p_limit,15),15))
 )
 select coalesce(jsonb_agg(jsonb_build_object(
 'id',q.event_id,'group_key',q.group_key,'kind',q.kind,'title',q.title,'body',q.body,
 'created_at',q.created_at,'is_read',q.grouped_read,'unread_count',q.unread_count,'event_count',q.event_count,'actor_count',q.actor_count,
 'actors',coalesce(actor_rows.actors,'[]'::jsonb),'target_type',q.target_type,'target_id',q.target_id,
 'comment_id',case when q.target_type='post' and c.id is not null then c.id::text
                   when q.target_type='reel' and rc.id is not null then rc.id::text when q.target_type='reel' then v2.target->>'comment_id' else null end,'link',q.link,
 'post_type',p.post_type,
 'target_available',case when q.target_type='post' then p.id is not null when q.target_type='reel' then re.id is not null or coalesce((v2.target->>'available')::boolean,false) else null end,
 'thumbnail_url',case when q.target_type='post' and (p.post_type='image' or p.media_mime like 'image/%') then coalesce(nullif(p.media_low_url,''),p.media_url)
                      when q.target_type='reel' then re.thumbnail_url end,
 'excerpt',left(coalesce(c.content,rc.content,v2.target->>'excerpt',''),180)
 ) order by q.created_at desc,q.event_id desc),'[]'::jsonb)
 from page q
 left join public.posts p on q.target_type='post' and p.id=case when q.target_id ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then q.target_id::uuid end and p.deleted_at is null and p.moderation_status='approved'
  and public.student_can_view_owner_content_v27(p.user_id)
 left join public.reels re on q.target_type='reel' and re.id=case when q.target_id ~ '^[0-9]{1,18}$' then q.target_id::bigint end
  and re.moderation_status='approved' and public.student_can_view_owner_content_v27(re.user_id)
  and (re.visibility='public' or re.user_id=auth.uid())
 left join public.comments c on q.target_type='post' and c.id=case when q.comment_id ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then q.comment_id::uuid end and c.post_id=p.id and c.deleted_at is null
 left join public.reel_comments rc on q.target_type='reel' and rc.id=case when q.comment_id ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then q.comment_id::uuid end and rc.reel_id=re.id and rc.deleted_at is null
 left join lateral (
  select public.student_reel_v2_notice_target(
    case when q.target_type='reel' and q.target_id ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then q.target_id::uuid end,
    case when q.comment_id ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then q.comment_id::uuid end
  ) target
 ) v2 on q.target_type='reel'
 left join lateral (
  select jsonb_agg(jsonb_build_object('id',a.actor_id,'name',coalesce(nullif(pr.full_name,''),nullif(pr.username,''),a.actor_name),
        'avatar_url',pr.avatar_url) order by a.latest desc,a.actor_id) actors
  from (
   select e.actor_id,max(e.created_at) latest,max(e.actor_name) actor_name
   from events e where e.group_key=q.group_key and e.actor_id is not null
   group by e.actor_id order by latest desc,e.actor_id limit 2
  ) a left join public.profiles pr on pr.id=a.actor_id
 ) actor_rows on true
$function$;
