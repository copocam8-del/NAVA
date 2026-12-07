-- =====================================================================
-- Sprint 10 · paso 5: verificación en dos pasos exigida en la base.
--   * Dueño y encargado sin la sesión verificada (aal1): la RLS no deja ver ni hacer nada.
--   * Con el código de hace más de 30 días, tampoco.
--   * Recepción y barbero trabajan normal sin código.
--   * NAVA Admin sin código no es NAVA Admin.
--   * El reinicio queda auditado y solo con la clave de servidor.
-- =====================================================================
\ir lib/setup.sql

\set as_owner_a_aal1   'reset role; do $x$ begin perform tests.login_mfa(''dueno@barberialavalle.test'', ''aal1''); end $x$; set local role authenticated;'
\set as_owner_a_old    'reset role; do $x$ begin perform tests.login_mfa(''dueno@barberialavalle.test'', ''aal2'', 31); end $x$; set local role authenticated;'
\set as_owner_a_29     'reset role; do $x$ begin perform tests.login_mfa(''dueno@barberialavalle.test'', ''aal2'', 29); end $x$; set local role authenticated;'
\set as_manager_a_aal1 'reset role; do $x$ begin perform tests.login_mfa(''encargado@barberialavalle.test'', ''aal1''); end $x$; set local role authenticated;'
\set as_recep_a_aal1   'reset role; do $x$ begin perform tests.login_mfa(''recepcionista@barberialavalle.test'', ''aal1''); end $x$; set local role authenticated;'
\set as_pro_a_aal1     'reset role; do $x$ begin perform tests.login_mfa(''barbero@barberialavalle.test'', ''aal1''); end $x$; set local role authenticated;'
\set as_admin_aal1     'reset role; do $x$ begin perform tests.login_mfa(''admin@cleo.test'', ''aal1''); end $x$; set local role authenticated;'

-- Con el código: todo normal
:as_owner_a
select tests.ok(app.session_mfa_fresh(), 'dueño con código: sesión verificada');
select tests.ok(app.has_permission(:A, 'cash.read'), 'dueño con código: tiene sus permisos');
select tests.ok((select count(*) > 0 from public.services where tenant_id = :A), 'dueño con código: ve los servicios');
select tests.ok(public.my_mfa_requirement('lavalle') = 'ok', 'dueño con código: puede entrar al panel');

-- Sin el código (aal1)
:as_owner_a_aal1
select tests.ok(not app.session_mfa_fresh(), 'dueño sin código: sesión NO verificada');
select tests.ok(not app.is_member(:A), 'dueño sin código: no cuenta como del equipo');
select tests.ok(not app.has_permission(:A, 'cash.read'), 'dueño sin código: no tiene permisos');
select tests.ok((select count(*) = 0 from public.services where tenant_id = :A), 'dueño sin código: no ve ni los servicios (RLS)');
select tests.ok((select count(*) = 0 from public.client_profiles where tenant_id = :A and user_id is distinct from auth.uid()), 'dueño sin código: no ve fichas de clientes (RLS)');
select tests.ok((select count(*) = 0 from public.cash_movements where tenant_id = :A), 'dueño sin código: no ve la caja');
select tests.throws(format('select public.cash_status(%L::uuid)', :A), 'dueño sin código: no puede consultar la caja', null);
select tests.ok(public.my_mfa_requirement('lavalle') = 'verify', 'dueño sin código: la app le pide el código');
select tests.ok((select count(*) = 1 from public.my_studios() where slug = 'lavalle'), 'dueño sin código: igual sabe en qué barbería trabaja (para pedirle el código)');

:as_owner_a_old
select tests.ok(not app.session_mfa_fresh() and not app.has_permission(:A, 'cash.read'), 'dueño con código de hace 31 días: se lo vuelven a pedir');
:as_owner_a_29
select tests.ok(app.session_mfa_fresh() and app.has_permission(:A, 'cash.read'), 'dueño con código de hace 29 días: sigue entrando');

:as_manager_a_aal1
select tests.ok(not app.has_permission(:A, 'cash.read'), 'encargado sin código: no tiene permisos');
select tests.throws(format('select public.confirm_transfer(%L::uuid, gen_random_uuid(), 100)', :A), 'encargado sin código: no confirma transferencias', null);

-- Recepción y barbero: opcional
:as_recep_a_aal1
select tests.ok(app.has_permission(:A, 'cash.read'), 'recepción sin código: trabaja normal');
select tests.ok(public.my_mfa_requirement('lavalle') = 'ok', 'recepción sin código: entra al panel');
:as_pro_a_aal1
select tests.ok(app.is_member(:A), 'barbero sin código: trabaja normal');

-- NAVA Admin
:as_admin
select tests.ok(app.is_platform_admin(), 'NAVA Admin con código: es superadministradora');
:as_admin_aal1
select tests.ok(not app.is_platform_admin(), 'NAVA Admin sin código: no es superadministradora');
select tests.ok(public.am_platform_admin(), 'NAVA Admin sin código: la app sabe que tiene que pedirle el código');
:as_owner_a
select tests.ok(not public.am_platform_admin(), 'am_platform_admin: un dueño no es NAVA Admin');

-- Reinicio auditado
:as_owner_a
select tests.throws(format('select public.svc_audit_mfa_reset(%L::uuid, %L, %L)', :'uid_owner_a', 'perdió el celular', 'soporte'),
                    'reinicio: un dueño no puede auditar un reinicio', 'permission denied');
:as_service
select public.svc_audit_mfa_reset(:'uid_owner_a'::uuid, 'perdió el celular', 'soporte');
:as_super
select tests.ok((select count(*) = 1 from public.audit_logs where action = 'mfa.reset' and entity_id = :'uid_owner_a' and tenant_id = :A),
                'reinicio: queda en la auditoría de la barbería');
select tests.ok((select new_data ->> 'reason' = 'perdió el celular' from public.audit_logs where action = 'mfa.reset' and entity_id = :'uid_owner_a' limit 1),
                'reinicio: guarda el motivo');

\ir lib/finish.sql
