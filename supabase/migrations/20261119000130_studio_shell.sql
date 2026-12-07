-- =====================================================================
-- Sprint 11 · barbería suspendida (A4): su equipo tiene que poder entrar al panel y ver el aviso con
-- el motivo (solo lectura). get_public_studio sigue mostrando solo los que operan (el sitio público
-- de una barbería suspendida no se ve); get_studio_shell devuelve los mismos datos públicos también
-- de una barbería suspendida, más su estado. El motivo solo lo ve su equipo.
-- =====================================================================

create or replace function public.get_studio_shell(p_slug text)
returns table (
  slug                       text,
  name                       text,
  description                text,
  timezone                   text,
  currency                   char(3),
  contact                    jsonb,
  brand                      jsonb,
  deposit_percent            smallint,
  cancellation_window_hours  smallint,
  policy_text                text,
  policy_version             integer,
  status                     public.tenant_status,
  status_reason              text
)
language sql stable security definer set search_path = '' as $$
  select t.slug, coalesce(s.display_name, t.name), s.description, t.timezone, t.currency,
         s.contact, s.brand, s.deposit_percent, s.cancellation_window_hours,
         s.policy_text, s.policy_version, t.status,
         case when exists (select 1 from public.memberships m where m.tenant_id = t.id and m.user_id = auth.uid() and m.status = 'active')
              then t.status_reason end
  from public.tenants t
  join public.tenant_settings s on s.tenant_id = t.id
  where t.slug = lower(btrim(p_slug))
    and t.status in ('trial', 'active', 'past_due', 'suspended')
$$;
revoke execute on function public.get_studio_shell(text) from public;
grant execute on function public.get_studio_shell(text) to anon, authenticated;
