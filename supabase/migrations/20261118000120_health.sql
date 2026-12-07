-- =====================================================================
-- Sprint 10 · paso 7: datos para la ruta de salud (/api/salud) y el chequeo diario.
--   * la base responde;
--   * cada tarea de pg_cron: última vez que salió bien y última vez que falló;
--   * avisos de Mercado Pago sin procesar hace más de 30 minutos;
--   * el chequeo de entorno (svc_environment_report).
-- Solo la clave de servidor. Sin datos de personas ni de barberías.
-- =====================================================================

create or replace function public.svc_health()
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_cron jsonb;
  v_stuck integer;
begin
  begin
    execute $q$
      select coalesce(jsonb_agg(jsonb_build_object(
        'job', j.jobname,
        'last_ok', (select max(d.end_time) from cron.job_run_details d where d.jobid = j.jobid and d.status = 'succeeded'),
        'last_fail', (select max(d.end_time) from cron.job_run_details d where d.jobid = j.jobid and d.status = 'failed')
      ) order by j.jobname), '[]'::jsonb)
      from cron.job j where j.jobname like 'cleo-%'
    $q$ into v_cron;
  exception when others then
    v_cron := null;   -- sin pg_cron (base local de tests)
  end;

  select count(*) into v_stuck
  from public.payment_notifications n
  where n.processed_at is null and n.received_at < now() - interval '30 minutes';

  return jsonb_build_object(
    'db', true,
    'now', now(),
    'cron', v_cron,
    'stuck_notifications', v_stuck,
    'environment', public.svc_environment_report()
  );
end $$;
revoke execute on function public.svc_health() from public, anon, authenticated;
grant execute on function public.svc_health() to service_role;
