-- =====================================================================
-- Sprint 11 · asistente de primera configuración (docs/sprint-11-plan.md, A10).
-- Cada paso se calcula con datos reales; el dueño puede marcarlo como terminado.
-- =====================================================================

create or replace function public.setup_progress(p_tenant uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_s public.tenant_settings;
begin
  if not app.is_member(p_tenant) then
    raise exception 'No tenés acceso a esta barbería' using errcode = '42501';
  end if;
  select * into v_s from public.tenant_settings where tenant_id = p_tenant;
  return jsonb_build_object(
    'studio', coalesce(nullif(v_s.contact ->> 'whatsapp', ''), nullif(v_s.contact ->> 'address', ''), nullif(v_s.contact ->> 'phone', '')) is not null,
    'services', exists (select 1 from public.services where tenant_id = p_tenant and archived_at is null),
    'professionals', exists (select 1 from public.professionals where tenant_id = p_tenant and archived_at is null),
    'hours', exists (select 1 from public.working_hours where tenant_id = p_tenant),
    'payments', coalesce(v_s.transfer_enabled, false) or (coalesce(v_s.mercadopago_enabled, false) and coalesce(v_s.payments_connected, false)),
    'brand', coalesce((v_s.brand ->> 'enabled')::boolean, false) or (v_s.brand ->> 'logo_path') is not null,
    'done', exists (select 1 from public.tenant_plans where tenant_id = p_tenant and setup_done_at is not null)
  );
end $$;
revoke execute on function public.setup_progress(uuid) from public, anon;
grant execute on function public.setup_progress(uuid) to authenticated;

-- «Listo, no mostrar más» (o volver a mostrarlo).
create or replace function public.set_setup_done(p_tenant uuid, p_done boolean)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.can(p_tenant, 'settings.manage') then
    raise exception 'No tenés permiso para cambiar la configuración' using errcode = '42501';
  end if;
  update public.tenant_plans set setup_done_at = case when p_done then now() end, updated_at = now() where tenant_id = p_tenant;
end $$;
revoke execute on function public.set_setup_done(uuid, boolean) from public, anon;
grant execute on function public.set_setup_done(uuid, boolean) to authenticated;
