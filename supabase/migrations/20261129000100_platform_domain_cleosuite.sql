-- =====================================================================
-- Dominio real de la plataforma: cleosuite.com.ar.
--
-- tenant_domains_not_platform (20261110000800) solo rechazaba cleo.com.ar: con el dominio
-- comprado, un dominio propio como «turnos.cleosuite.com.ar» habría pasado. Se rechazan los dos
-- (el viejo no se usa, pero tampoco puede ser de una barbería) y localhost, como antes.
-- La base no conoce NEXT_PUBLIC_ROOT_DOMAIN: si el dominio cambia otra vez, nueva migración.
-- =====================================================================

-- Por si quedó cargado algún dominio de la plataforma antes de este cambio, el chequeo falla
-- con un mensaje claro en vez de un error de restricción genérico.
do $$
begin
  if exists (select 1 from public.tenant_domains where domain ~ '(^|\.)cleosuite\.com\.ar$') then
    raise exception 'Hay dominios propios bajo cleosuite.com.ar en tenant_domains: revisarlos antes de aplicar esta migración.';
  end if;
end $$;

alter table public.tenant_domains drop constraint tenant_domains_not_platform;
alter table public.tenant_domains add constraint tenant_domains_not_platform check (
  domain !~ '(^|\.)cleosuite\.com\.ar$'
  and domain !~ '(^|\.)cleo\.com\.ar$'
  and domain !~ '(^|\.)localhost$');
