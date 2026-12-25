-- Время посещений: только агрегированные просмотры по минутам и сайтам.
begin;
create or replace function public.matt_analytics_visits(p_site text default null)
returns jsonb language sql stable security invoker set search_path = '' as $$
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
$$;
revoke all on function public.matt_analytics_visits(text) from public, anon, authenticated;
grant execute on function public.matt_analytics_visits(text) to service_role;
notify pgrst, 'reload schema';
commit;
