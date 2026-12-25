-- Аналитика двух сайтов. Отдельная приватная схема; существующие таблицы не меняются.
begin;
create schema if not exists matt_analytics_private;
revoke all on schema matt_analytics_private from public, anon, authenticated;
grant usage on schema matt_analytics_private to service_role;
create table if not exists matt_analytics_private.events (
  event_id uuid primary key,
  site text not null check (site in ('portfolio','gym')),
  session_id uuid not null,
  kind text not null check (kind in ('view','engagement')),
  device text not null check (device in ('mobile','tablet','desktop')),
  source text not null check (source in ('direct','search','telegram','portfolio','other')),
  seconds integer not null default 0 check (seconds between 0 and 1800),
  received_at timestamptz not null default now()
);
alter table matt_analytics_private.events enable row level security;
revoke all on matt_analytics_private.events from public, anon, authenticated;
grant select, insert, delete on matt_analytics_private.events to service_role;
create index if not exists matt_analytics_events_time_idx on matt_analytics_private.events (site, received_at);
create index if not exists matt_analytics_events_session_idx on matt_analytics_private.events (site, session_id, received_at);

create or replace function public.matt_analytics_ingest(
  p_event uuid, p_site text, p_session uuid, p_kind text, p_device text,
  p_source text, p_seconds integer
) returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  if p_event is null or p_session is null or p_site is null or p_kind is null or
    p_device is null or p_source is null or p_seconds is null then return false; end if;
  if p_site not in ('portfolio','gym') or p_kind not in ('view','engagement') or
      p_device not in ('mobile','tablet','desktop') or
      p_source not in ('direct','search','telegram','portfolio','other') or
      p_seconds not between 0 and 1800 or (p_kind = 'view' and p_seconds <> 0)
    then return false; end if;
  -- Дедупликация и мягкие ограничения от повторов/спама.
  if exists(select 1 from matt_analytics_private.events where event_id=p_event) then return true; end if;
  if (select count(*) from matt_analytics_private.events where site=p_site and session_id=p_session and received_at > now()-interval '1 hour') >= 60
    then return false; end if;
  if (select count(*) from matt_analytics_private.events where site=p_site and received_at > now()-interval '1 minute') >= 600
    then return false; end if;
  insert into matt_analytics_private.events(event_id,site,session_id,kind,device,source,seconds)
    values(p_event,p_site,p_session,p_kind,p_device,p_source,p_seconds)
    on conflict (event_id) do nothing;
  return true;
end $$;
revoke all on function public.matt_analytics_ingest(uuid,text,uuid,text,text,text,integer) from public, anon, authenticated;
grant execute on function public.matt_analytics_ingest(uuid,text,uuid,text,text,text,integer) to service_role;

create or replace function public.matt_analytics_summary(p_days integer)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  from_time timestamptz := ((date_trunc('day',now() at time zone 'Europe/Minsk') - make_interval(days => greatest(1,least(7,coalesce(p_days,1)))-1)) at time zone 'Europe/Minsk');
  summary jsonb;
begin
  delete from matt_analytics_private.events where received_at < now()-interval '90 days';
  select coalesce(jsonb_agg(to_jsonb(t) order by t.site),'[]'::jsonb) into summary from (
    select s.site,
      count(*) filter (where e.kind='view') as views,
      count(distinct e.session_id) filter (where e.kind='view') as sessions,
      count(*) filter (where e.kind='view' and e.device='mobile') as mobile,
      count(*) filter (where e.kind='view' and e.device='tablet') as tablet,
      count(*) filter (where e.kind='view' and e.device='desktop') as desktop,
      count(*) filter (where e.kind='view' and e.source='direct') as direct,
      count(*) filter (where e.kind='view' and e.source='search') as search,
      count(*) filter (where e.kind='view' and e.source='telegram') as telegram,
      count(*) filter (where e.kind='view' and e.source='portfolio') as portfolio,
      count(*) filter (where e.kind='view' and e.source='other') as other,
      coalesce(round(avg(e.seconds) filter (where e.kind='engagement')),0)::int as avg_seconds
    from (values ('portfolio'),('gym')) s(site)
    left join matt_analytics_private.events e on e.site=s.site and e.received_at>=from_time
    group by s.site
  ) t;
  return summary;
end $$;
revoke all on function public.matt_analytics_summary(integer) from public, anon, authenticated;
grant execute on function public.matt_analytics_summary(integer) to service_role;
create or replace function public.matt_analytics_visits(p_site text default null)
returns jsonb language sql stable security invoker set search_path = '' as $
  select coalesce(jsonb_agg(jsonb_build_object(
    'time', to_char(t.minute, 'DD.MM.YYYY HH24:MI'),
    'site', t.site, 'views', t.views
  ) order by t.minute desc, t.site), '[]'::jsonb)
  from (
    select date_trunc('minute', e.received_at at time zone 'Europe/Minsk') as minute,
      e.site, count(*) as views
    from matt_analytics_private.events e
    where e.kind = 'view'
      and e.received_at >= now() - interval '90 days'
      and (p_site is null or e.site = p_site)
    group by 1, 2
    order by 1 desc, 2
    limit 30
  ) t;
$;
revoke all on function public.matt_analytics_visits(text) from public, anon, authenticated;
grant execute on function public.matt_analytics_visits(text) to service_role;
notify pgrst, 'reload schema';
commit;
