-- =====================================================================
-- Dominio de la plataforma en la restricción de dominios propios.
--
-- NAVA todavía no tiene dominio: se usa el marcador nava.example (el mismo de los tests). Una
-- barbería no puede cargar como dominio propio el de la plataforma (ni un subdominio) ni localhost.
-- La base no conoce NEXT_PUBLIC_ROOT_DOMAIN: cuando NAVA tenga su dominio, nueva migración que lo
-- agregue a esta restricción.
-- =====================================================================

do $$
begin
  if exists (select 1 from public.tenant_domains where domain ~ '(^|\.)nava\.example$') then
    raise exception 'Hay dominios propios bajo nava.example en tenant_domains: revisarlos antes de aplicar esta migración.';
  end if;
end $$;

alter table public.tenant_domains drop constraint tenant_domains_not_platform;
alter table public.tenant_domains add constraint tenant_domains_not_platform check (
  domain !~ '(^|\.)nava\.example$'
  and domain !~ '(^|\.)localhost$');
