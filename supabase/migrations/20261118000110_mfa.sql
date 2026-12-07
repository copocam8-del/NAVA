-- =====================================================================
-- Sprint 10 · paso 5: verificación en dos pasos (D2–D4).
--
-- Dueñas y encargadas (roles del sistema `owner` y `manager`) y Cleo Admin necesitan una sesión
-- que pasó por el código de 6 dígitos (aal2) hace menos de 30 días. Se exige EN LA BASE, así no
-- se puede saltear con la clave pública:
--   * app.is_member y app.has_permission (y por lo tanto app.can y todas las políticas RLS)
--     dan falso para esas personas sin la sesión verificada;
--   * app.is_platform_admin da falso sin la sesión verificada.
-- Recepción y profesionales siguen igual (los dos pasos son opcionales para ellas).
--
-- El reinicio de los dos pasos (celular perdido) lo hace Cleo Admin con
-- scripts/reset-mfa.mjs (API de administración de Auth) y queda en la auditoría con
-- svc_audit_mfa_reset.
-- =====================================================================

-- ¿La sesión actual pasó por el código (aal2) hace menos de 30 días?
-- `amr` trae cada método con su momento: el del código es `totp`.
create or replace function app.session_mfa_fresh() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
     and coalesce((
           select max((e ->> 'timestamp')::bigint)
           from jsonb_array_elements(
                  case when jsonb_typeof(auth.jwt() -> 'amr') = 'array' then auth.jwt() -> 'amr' else '[]'::jsonb end) e
           where e ->> 'method' in ('totp', 'mfa/totp') and (e ->> 'timestamp') ~ '^\d+$'), 0)
         >= extract(epoch from now() - interval '30 days')::bigint
$$;
revoke execute on function app.session_mfa_fresh() from public, anon;
grant execute on function app.session_mfa_fresh() to authenticated, service_role;

-- ¿Ese rol exige los dos pasos? (dueña y encargada del sistema)
create or replace function app.role_requires_mfa(p_role uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.roles r where r.id = p_role and r.tenant_id is null and r.key in ('owner', 'manager'))
$$;
revoke execute on function app.role_requires_mfa(uuid) from public, anon;
grant execute on function app.role_requires_mfa(uuid) to authenticated, service_role;

create or replace function app.is_member(p_tenant uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships m
    where m.tenant_id = p_tenant and m.user_id = auth.uid() and m.status = 'active'
      and (not app.role_requires_mfa(m.role_id) or app.session_mfa_fresh())
  )
$$;

create or replace function app.has_permission(p_tenant uuid, p_permission text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.memberships m
    join public.role_permissions rp on rp.role_id = m.role_id
    where m.tenant_id = p_tenant
      and m.user_id = auth.uid()
      and m.status = 'active'
      and rp.permission_code = p_permission
      and (not app.role_requires_mfa(m.role_id) or app.session_mfa_fresh())
  )
$$;

create or replace function app.is_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select app.session_mfa_fresh()
     and exists (select 1 from public.platform_admins pa where pa.user_id = auth.uid())
$$;

-- Para la app: ¿qué le falta a la persona para entrar al panel de este estudio?
--   'ok'       → puede entrar
--   'enroll'   → su rol exige los dos pasos y todavía no los configuró (lo decide la app con Auth)
--   'verify'   → su rol los exige y esta sesión no pasó por el código (o pasaron 30 días)
-- La base solo sabe si la sesión está verificada; si tiene un celular registrado lo mira la app.
create or replace function public.my_mfa_requirement(p_slug text)
returns text
language sql stable security definer set search_path = '' as $$
  select case
    when not exists (
      select 1 from public.memberships m join public.tenants t on t.id = m.tenant_id
      where t.slug = lower(btrim(p_slug)) and m.user_id = auth.uid() and m.status = 'active'
        and app.role_requires_mfa(m.role_id)) then 'ok'
    when app.session_mfa_fresh() then 'ok'
    else 'verify'
  end
$$;
revoke execute on function public.my_mfa_requirement(text) from public, anon;
grant execute on function public.my_mfa_requirement(text) to authenticated;

-- ¿Es superadministradora (sin mirar los dos pasos)? Para que el login de Cleo Admin sepa si
-- tiene que pedir el código. Solo responde por la propia persona.
create or replace function public.am_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.platform_admins pa where pa.user_id = auth.uid())
$$;
revoke execute on function public.am_platform_admin() from public, anon;
grant execute on function public.am_platform_admin() to authenticated;

-- Auditoría del reinicio de los dos pasos (lo llama scripts/reset-mfa.mjs con la clave de
-- servidor, después de borrar los factores con la API de administración de Auth).
create or replace function public.svc_audit_mfa_reset(p_user uuid, p_reason text, p_operator text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid;
begin
  if p_user is null or coalesce(btrim(p_reason), '') = '' or coalesce(btrim(p_operator), '') = '' then
    raise exception 'Faltan datos del reinicio' using errcode = '22023';
  end if;
  for v_tenant in select m.tenant_id from public.memberships m where m.user_id = p_user and m.status = 'active' loop
    perform app.write_audit(v_tenant, 'mfa.reset', 'auth.users', p_user::text, null,
      jsonb_build_object('reason', left(btrim(p_reason), 200), 'operator', left(btrim(p_operator), 80)));
  end loop;
  if not found then
    perform app.write_audit(null, 'mfa.reset', 'auth.users', p_user::text, null,
      jsonb_build_object('reason', left(btrim(p_reason), 200), 'operator', left(btrim(p_operator), 80)));
  end if;
end $$;
revoke execute on function public.svc_audit_mfa_reset(uuid, text, text) from public, anon, authenticated;
grant execute on function public.svc_audit_mfa_reset(uuid, text, text) to service_role;
