-- =====================================================================
-- Tests de aislamiento multi-tenant y permisos (Sprint 1)
-- Se ejecutan dentro de UNA transacción que al final se descarta.
-- Cada usuaria se simula igual que en Supabase: rol "authenticated"
-- + request.jwt.claims con su id.
-- =====================================================================
\ir lib/setup.sql

-- =====================================================================
-- 1. Visitante sin sesión (página pública)
-- =====================================================================
:as_anon
select tests.throws('select * from public.tenants', 'anon: no puede leer la tabla de barberías', 'permission denied');
select tests.throws('select * from public.memberships', 'anon: no puede leer membresías', 'permission denied');
select tests.ok((select count(*) = 1 from public.get_public_studio('lavalle')), 'anon: ve la página pública de Barbería Lavalle');
select tests.ok((select deposit_percent = 50 and cancellation_window_hours = 24 from public.get_public_studio(' Lavalle ')),
                'anon: la página pública muestra seña 50% y 24 h (y normaliza la URL)');
select tests.ok((select count(*) = 0 from public.get_public_studio('no-existe')), 'anon: URL inexistente no devuelve nada');
select tests.throws($$select public.accept_invitation('x')$$, 'anon: no puede aceptar invitaciones', 'permission denied');

-- =====================================================================
-- 2. Dueño de la barbería B prepara un rol propio (se usa en tests de A)
-- =====================================================================
:as_owner_b
insert into public.roles (tenant_id, key, name) values (:B, 'recepcion_b', 'Recepción B') returning id as role_b \gset
select tests.ok(:'role_b' is not null, 'dueño B: puede crear un rol propio en su barbería');

-- =====================================================================
-- 3. Dueño de la barbería A: no ve ni toca nada de B
-- =====================================================================
:as_owner_a
select tests.ok((select count(*) = 1 from public.tenants), 'dueño A: ve exactamente 1 barbería');
select tests.ok((select bool_and(id = :A) from public.tenants), 'dueño A: esa barbería es el suyo');
select tests.ok((select count(*) = 1 from public.tenant_settings), 'dueño A: ve solo su configuración');
select tests.ok((select count(*) = 0 from public.memberships where tenant_id = :B), 'dueño A: no ve el equipo de B');
select tests.ok((select count(*) = 0 from public.audit_logs where tenant_id = :B), 'dueño A: no ve la auditoría de B');
select tests.ok((select count(*) = 0 from public.roles where id = :'role_b'), 'dueño A: no ve los roles propios de B');
select tests.ok((select count(*) = 0 from public.profiles where id = :'uid_owner_b'), 'dueño A: no ve el perfil del dueño de B');
select tests.ok(tests.affected(format('update public.tenant_settings set deposit_percent = 10 where tenant_id = %L', :B)) = 0,
                'dueño A: no puede modificar la configuración de B');
select tests.ok(tests.affected(format('update public.tenants set name = %L where id = %L', 'Hackeado', :B)) = 0,
                'dueño A: no puede renombrar la barbería B');
select tests.ok(tests.affected(format('update public.memberships set status = %L where tenant_id = %L', 'revoked', :B)) = 0,
                'dueño A: no puede dar de baja al equipo de B');
select tests.throws(format('select public.create_invitation(%L, %L, %L)', :B, 'intrusa@x.test', :'role_receptionist'),
                    'dueño A: no puede invitar gente a la barbería B', 'No tenés permiso');
select tests.throws(format('select public.create_invitation(%L, %L, %L)', :A, 'alguien@x.test', :'role_b'),
                    'dueño A: no puede usar en A un rol propio de B', 'no pertenece');
-- Lo frena el trigger o la RLS (lo que corra primero); importa que falle
select tests.throws(format('insert into public.role_permissions values (%L, %L)', :'role_b', 'agenda.manage'),
                    'dueño A: no puede agregar permisos a un rol de B', null);
select tests.ok((select count(*) = 0 from public.role_permissions where role_id = :'role_b'),
                'dueño A: no ve los permisos de un rol de B');
select tests.throws(format('update public.tenants set status = %L where id = %L', 'active', :A),
                    'dueño A: no puede cambiar el estado comercial de su barbería', 'permission denied');
select tests.throws($$insert into public.tenants (slug, name) values ('otro-estudio', 'Otro')$$,
                    'dueño A: no puede crear barberías', 'permission denied');
select tests.throws($$select * from public.admin_create_studio('otro-estudio', 'Otro', 'x@x.test')$$,
                    'dueño A: no puede usar la función de NAVA Admin', 'Solo NAVA Admin');
select tests.throws(format('select public.admin_set_tenant_status(%L, %L)', :B, 'suspended'),
                    'dueño A: no puede suspender otra barbería', 'Solo NAVA Admin');
select tests.ok((select count(*) = 4 from public.profiles), 'dueño A: ve los perfiles de su equipo (4)');
select tests.ok((select count(*) = 1 and bool_and(role_key = 'owner') from public.my_studios()), 'dueño A: my_studios() devuelve su barbería con rol dueño');

-- Políticas versionadas
select policy_version as v_before from public.tenant_settings where tenant_id = :A \gset
select tests.ok(tests.affected(format('update public.tenant_settings set deposit_percent = 40 where tenant_id = %L', :A)) = 1,
                'dueño A: puede cambiar el % de seña de su barbería');
select tests.ok((select policy_version = :v_before + 1 from public.tenant_settings where tenant_id = :A),
                'al cambiar la seña, la política sube una versión');
select tests.ok((select count(*) = :v_before + 1 and max(version) = :v_before + 1 and min(version) = 1
                 from public.tenant_policy_versions where tenant_id = :A),
                'quedan guardadas todas las versiones anteriores');
select tests.ok((select deposit_percent = 50 from public.tenant_policy_versions where tenant_id = :A and version = :v_before),
                'la versión anterior conserva la seña de 50% (las reservas viejas no cambian)');
select tests.ok(tests.affected(format('update public.tenant_settings set description = %L where tenant_id = %L', 'Nuevo texto', :A)) = 1
                and (select policy_version = :v_before + 1 from public.tenant_settings where tenant_id = :A),
                'cambiar solo la descripción NO crea versión de política');
select tests.throws(format('update public.tenant_settings set policy_version = 99 where tenant_id = %L', :A),
                    'dueño A: no puede manipular el número de versión', 'permission denied');
select tests.ok((select count(*) >= 2 and bool_and(actor_user_id = :'uid_owner_a') from public.audit_logs
                 where tenant_id = :A and entity_type = 'tenant_settings' and action = 'update'),
                'auditoría: los cambios de configuración quedan registrados con su autora');
select tests.throws('delete from public.audit_logs', 'dueño A: no puede borrar la auditoría', 'permission denied');

-- =====================================================================
-- 4. Encargado de la barbería A: gestiona el equipo pero sin escalar
-- =====================================================================
:as_manager_a
select tests.ok((select count(*) = 4 from public.memberships), 'encargado A: ve el equipo completo de su barbería');
select tests.throws(format('select public.create_invitation(%L, %L, %L)', :A, 'otra@x.test', :'role_owner'),
                    'encargado A: no puede invitar a alguien como dueño', 'más permisos');
select tests.throws(format('update public.memberships set role_id = %L where user_id = %L', :'role_receptionist', :'uid_owner_a'),
                    'encargado A: no puede bajar de rol al dueño', 'más permisos que vos');
select tests.throws(format('update public.memberships set role_id = %L where user_id = auth.uid()', :'role_owner'),
                    'encargado A: no puede auto-ascenderse a dueño', 'propio acceso');
insert into public.roles (tenant_id, key, name) values (:A, 'recepcion_plus', 'Recepción plus') returning id as role_plus \gset
select tests.ok(tests.affected(format('insert into public.role_permissions values (%L, %L)', :'role_plus', 'agenda.manage')) = 1,
                'encargado A: puede armar un rol propio con permisos que ella tiene');
select tests.throws(format('insert into public.role_permissions values (%L, %L)', :'role_plus', 'payments.manage'),
                    'encargado A: no puede dar permisos que no tiene (Mercado Pago)', 'no tenés');
select tests.ok(tests.affected(format('update public.roles set name = %L where tenant_id is null and key = %L', 'Jefa', 'owner')) = 0,
                'encargado A: los roles de sistema no se pueden editar');
select tests.ok(tests.affected($$delete from public.role_permissions rp using public.roles r
                                 where r.id = rp.role_id and r.tenant_id is null$$) = 0,
                'encargado A: no puede quitar permisos a los roles de sistema');
select public.create_invitation(:A, '  Nueva@BarberiaLavalle.test ', :'role_receptionist') as tok_nueva \gset
select tests.ok(length(:'tok_nueva') = 64, 'encargado A: puede invitar a una recepcionista (token de 64 caracteres)');
select tests.ok((select count(*) = 1 from public.invitations where email = 'nueva@barberialavalle.test' and accepted_at is null),
                'la invitación queda pendiente y con el email normalizado');
select tests.ok((select count(*) = 0 from public.invitations where encode(token_hash, 'hex') = :'tok_nueva'),
                'el token NO se guarda en claro en la base');

-- =====================================================================
-- 5. Barbero de la barbería A: acceso mínimo
-- =====================================================================
:as_pro_a
select tests.ok((select count(*) = 1 from public.tenants), 'barbero A: ve su barbería');
select tests.ok((select count(*) = 1 from public.memberships), 'barbero A: ve solo su propia membresía');
select tests.ok((select count(*) = 1 from public.profiles), 'barbero A: ve solo su propio perfil');
select tests.ok((select count(*) = 0 from public.audit_logs), 'barbero A: no ve la auditoría');
select tests.ok((select count(*) = 0 from public.invitations), 'barbero A: no ve invitaciones');
select tests.ok(tests.affected(format('update public.tenant_settings set deposit_percent = 30 where tenant_id = %L', :A)) = 0,
                'barbero A: no puede cambiar la configuración');
select tests.throws(format('select public.create_invitation(%L, %L, %L)', :A, 'amiga@x.test', :'role_receptionist'),
                    'barbero A: no puede invitar', 'No tenés permiso');
select tests.ok(tests.affected($$update public.profiles set full_name = 'Profe A' where id = auth.uid()$$) = 1,
                'barbero A: puede editar su propio perfil');
select tests.ok(tests.affected(format('update public.profiles set full_name = %L where id = %L', 'X', :'uid_owner_a')) = 0,
                'barbero A: no puede editar el perfil de otra persona');

-- =====================================================================
-- 6. Invitaciones
-- =====================================================================
:as_externa
select tests.throws(format('select public.accept_invitation(%L)', :'tok_nueva'),
                    'invitación: otra persona no puede usar el link ajeno', 'otra dirección');
select tests.ok((select count(*) = 0 from public.tenants), 'invitación: tras el intento fallido, la externa sigue sin acceso');

:as_nueva
select tests.ok(public.accept_invitation(:'tok_nueva') = :A, 'invitación: la destinataria la acepta');
select tests.ok((select count(*) = 1 and bool_and(role_key = 'receptionist') from public.my_studios()),
                'invitación: queda en la barbería A con rol recepción');
select tests.ok((select count(*) = 0 from public.tenants where id = :B), 'invitación: no obtiene acceso a B');
select tests.throws(format('select public.accept_invitation(%L)', :'tok_nueva'), 'invitación: no se puede reutilizar', 'ya fue usada');
select tests.throws($$select public.accept_invitation('token-inventado')$$, 'invitación: un token inventado no sirve', 'no es válida');

:as_super
select app.issue_invitation(:A, 'externa@otro.test', :'role_receptionist', interval '1 day') as tok_exp \gset
update public.invitations set expires_at = now() - interval '1 minute'
 where email = 'externa@otro.test' and accepted_at is null and revoked_at is null;
:as_externa
select tests.throws(format('select public.accept_invitation(%L)', :'tok_exp'), 'invitación: una vencida no se puede aceptar', 'vencida');

-- =====================================================================
-- 7. Bajas y dueño obligatorio
-- =====================================================================
:as_owner_a
select tests.ok(tests.affected(format('update public.memberships set status = %L where user_id = %L', 'revoked', :'uid_pro_a')) = 1,
                'dueño A: puede dar de baja a un barbero');
select tests.throws(format('update public.memberships set status = %L where user_id = auth.uid()', 'revoked'),
                    'dueño A: no puede darse de baja a sí misma', 'propio acceso');
:as_pro_a
select tests.ok((select count(*) = 0 from public.tenants), 'barbero dado de baja: pierde el acceso al instante');
select tests.ok((select count(*) = 0 from public.my_studios()), 'barbero dado de baja: my_studios() vacío');
:as_admin
select tests.throws(format('update public.memberships set status = %L where user_id = %L', 'revoked', :'uid_owner_a'),
                    'ni NAVA Admin puede dejar una barbería sin dueño', 'al menos un dueño');

-- =====================================================================
-- 8. NAVA Admin
-- =====================================================================
:as_admin
select tests.ok((select count(*) = 2 from public.tenants), 'NAVA Admin: ve todas las barberías');
select * from public.admin_create_studio('nuevo-estudio', 'Nueva Barbería', 'Duena@Nuevo.test') \gset new_
select tests.ok(:'new_tenant_id' is not null and length(:'new_owner_invitation_token') = 64,
                'NAVA Admin: crea una barbería y recibe el link de invitación del dueño');
select tests.ok((select deposit_percent = 50 and cancellation_window_hours = 24 and policy_version = 1
                 from public.tenant_settings where tenant_id = :'new_tenant_id'),
                'barbería nueva: nace con seña 50% y regla de 24 h');
select tests.ok((select count(*) = 1 from public.invitations i join public.roles r on r.id = i.role_id
                 where i.tenant_id = :'new_tenant_id' and i.email = 'duena@nuevo.test' and r.key = 'owner'),
                'barbería nueva: la invitación del dueño tiene rol dueño');
select tests.throws($$select * from public.admin_create_studio('admin', 'X', 'x@x.test')$$, 'URL reservada rechazada', 'reservada');
select tests.throws($$select * from public.admin_create_studio('Mi Barbería', 'X', 'x@x.test')$$, 'URL con espacios/mayúsculas rechazada', null);
select tests.throws($$select * from public.admin_create_studio('ok-estudio', 'X', 'x@x.test', 'Marte/Olympus')$$, 'zona horaria inválida rechazada', 'Zona horaria');
select tests.throws($$select * from public.admin_create_studio('lavalle', 'Copia', 'x@x.test')$$, 'URL duplicada rechazada', 'duplicate');
select tests.throws($$select * from public.admin_create_studio('otro-ok', 'Otro', 'no-es-un-email')$$, 'email inválido rechazado', 'email');
select public.admin_set_tenant_status(:B, 'suspended');
select tests.ok((select status = 'suspended' and suspended_at is not null from public.tenants where id = :B),
                'NAVA Admin: suspende la barbería B y queda registrada la fecha');

:as_owner_b
select tests.ok((select count(*) = 1 from public.tenant_settings), 'barbería suspendida: el dueño todavía puede consultar sus datos');
select tests.ok(tests.affected(format('update public.tenant_settings set deposit_percent = 30 where tenant_id = %L', :B)) = 0,
                'barbería suspendida: no se puede modificar nada');
select tests.throws(format('insert into public.roles (tenant_id, key, name) values (%L, %L, %L)', :B, 'otro_rol', 'Otro'),
                    'barbería suspendida: no se pueden crear roles', 'row-level security');
:as_anon
select tests.ok((select count(*) = 0 from public.get_public_studio('estudio-prueba')), 'barbería suspendida: su página pública no se muestra');

-- =====================================================================
-- 9. Auditoría inmutable (incluso para el superusuario)
-- =====================================================================
:as_super
select tests.throws($$update public.audit_logs set action = 'borrado'$$, 'auditoría: nadie puede editarla', 'solo agregado');
select tests.throws($$delete from public.audit_logs$$, 'auditoría: nadie puede borrarla', 'solo agregado');
select tests.throws($$delete from public.tenant_policy_versions$$, 'historial de políticas: nadie puede borrarlo', 'solo agregado');
select tests.ok((select count(*) >= 1 from public.audit_logs where action = 'studio.created' and tenant_id = :'new_tenant_id'),
                'auditoría: el alta de barbería quedó registrada');
select tests.ok((select count(*) = 0 from public.audit_logs where entity_type = 'invitations' and (new_data ? 'token_hash' or old_data ? 'token_hash')),
                'auditoría: nunca guarda el hash del token de invitación');

-- =====================================================================
-- 10. Tests "meta": protegen las tablas que se agreguen en el futuro
-- =====================================================================
select tests.ok((select count(*) = 0 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                 where n.nspname = 'public' and c.relkind = 'r'
                   and not (c.relrowsecurity and c.relforcerowsecurity)),
                'meta: TODAS las tablas de public tienen RLS activada y forzada');
select tests.ok((select count(*) = 0 from information_schema.role_table_grants
                 where grantee = 'anon' and table_schema = 'public'),
                'meta: anon no tiene privilegios sobre ninguna tabla');
select tests.ok((select count(*) = 0 from information_schema.column_privileges
                 where grantee = 'anon' and table_schema = 'public'),
                'meta: anon no tiene privilegios sobre ninguna columna');
-- Todas las funciones propias (SECURITY DEFINER o INVOKER, incluidos triggers) fijan
-- search_path = '' y nombran cada objeto con su esquema. Se excluyen las que pertenecen
-- a extensiones, que no controlamos. Si falla, la lista de funciones queda en el nombre.
create view tests.unpinned_functions as
  select n.nspname || '.' || p.proname as fn
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'app')
    and not exists (select 1 from pg_depend d
                    where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
    and not ('search_path=""' = any (coalesce(p.proconfig, '{}')));

select tests.ok(
  not exists (select 1 from tests.unpinned_functions),
  'meta: toda función de public y app fija search_path = ''''' ||
  coalesce(' (sin fijar: ' || (select string_agg(fn, ', ' order by fn) from tests.unpinned_functions) || ')', ''));
select tests.ok((select count(*) >= 30 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                 where n.nspname in ('public', 'app')),
                'meta: el chequeo de search_path realmente ve las funciones de public y app');
select tests.ok((select count(*) = 0 from information_schema.columns c
                 join pg_class t on t.relname = c.table_name
                 join pg_namespace n on n.oid = t.relnamespace and n.nspname = c.table_schema
                 where c.table_schema = 'public' and c.column_name = 'tenant_id' and c.is_nullable = 'YES'
                   and c.table_name not in ('roles', 'audit_logs')),
                'meta: tenant_id es obligatorio en toda tabla de negocio');

\ir lib/finish.sql
