-- =====================================================================
-- Sprint 12 · B9: calendario del tablero de NAVA Admin, de cualquier mes (turnos por día de todos
-- las barberías o de uno). Solo conteos. Sin cancelados ni vencidos.
-- =====================================================================
create or replace function public.admin_calendar(p_month date, p_tenant uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_month date := date_trunc('month', coalesce(p_month, (now() at time zone 'America/Argentina/Buenos_Aires')::date))::date;
begin
  perform app.require_platform_admin();
  return coalesce((select jsonb_object_agg(to_char(d, 'YYYY-MM-DD'), n) from (
      select (a.starts_at at time zone 'America/Argentina/Buenos_Aires')::date as d, count(*) as n
      from public.appointments a
      where (p_tenant is null or a.tenant_id = p_tenant) and a.status not in ('expired', 'cancelled')
        and (a.starts_at at time zone 'America/Argentina/Buenos_Aires')::date >= v_month
        and (a.starts_at at time zone 'America/Argentina/Buenos_Aires')::date < (v_month + interval '1 month')::date
      group by 1) c), '{}'::jsonb);
end $$;
revoke execute on function public.admin_calendar(date, uuid) from public, anon;
grant execute on function public.admin_calendar(date, uuid) to authenticated;
