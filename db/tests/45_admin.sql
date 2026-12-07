-- =====================================================================
-- Sprint 11: NAVA Admin (lista, detalle, alta, suspender, plan, abonos, buscador, auditoría).
-- =====================================================================
\ir lib/setup.sql

\set as_admin_aal1 'reset role; do $x$ begin perform tests.login_mfa(''admin@cleo.test'', ''aal1''); end $x$; set local role authenticated;'

-- Solo NAVA Admin con el código
:as_owner_a
select tests.throws($$select public.admin_overview()$$, 'un dueño no ve la lista de barberías', 'Solo NAVA Admin');
select tests.throws(format('select public.admin_studio_detail(%L)', :A), 'un dueño no ve el detalle (ni el de su barbería)', 'Solo NAVA Admin');
:as_admin_aal1
select tests.throws($$select public.admin_overview()$$, 'NAVA Admin sin el código: no', 'Solo NAVA Admin');
:as_anon
select tests.throws($$select public.admin_overview()$$, 'anon: no', 'permission denied');

-- Lista: solo números agregados
:as_admin
select public.admin_overview() as ov \gset
:as_super
select tests.ok(jsonb_array_length(:'ov'::jsonb) >= 2, 'lista: ve todas las barberías');
select tests.ok((select bool_and(e ? 'month' and e -> 'month' ? 'appointments' and e -> 'month' ? 'deposits_minor' and e ? 'plan_name' and e ? 'billing')
                 from jsonb_array_elements(:'ov'::jsonb) e), 'lista: estado, plan, abono y números del mes');
select tests.ok(:'ov' not like '%@e2e.test%' and :'ov' not like '%"full_name"%' and :'ov' not like '%client_profile%',
                'lista: sin datos de clientes');

-- Detalle: equipo, uso, medios de pago, alertas; queda registrado que se miró
:as_admin
select public.admin_studio_detail(:A) as det \gset
:as_super
select tests.ok(jsonb_array_length(:'det'::jsonb -> 'team') >= 4 and (:'det'::jsonb -> 'team' -> 0 ->> 'role_key') = 'owner',
                'detalle: el equipo, con el dueño primero');
select tests.ok((:'det'::jsonb -> 'usage') ? 'storage_bytes' and (:'det'::jsonb -> 'limits') ? 'storage_mb', 'detalle: uso contra límites');
select tests.ok((:'det'::jsonb -> 'payments') ? 'transfer_enabled' and :'det'::jsonb ? 'alerts', 'detalle: medios de pago y alertas');
select tests.ok(:'det' not like '%@e2e.test%' and :'det' not like '%allergies%', 'detalle: sin datos de clientes');
select tests.ok(exists (select 1 from public.audit_logs where action = 'admin.studio_viewed' and tenant_id = :A), 'detalle: queda registrado que se miró');

-- Alta con invitación para el dueño
:as_admin
select tests.throws($$select public.admin_create_studio_v2('Mal Slug!', 'X', 'a@b.co')$$, 'alta: dirección inválida', 'no es válida');
select tests.throws($$select public.admin_create_studio_v2('lavalle', 'Otra', 'a@b.co')$$, 'alta: dirección ocupada', 'Ya existe');
select public.admin_create_studio_v2('nuevo-estudio', 'Nueva Barbería', 'duena@nuevo.test', 'inicial', 14) as alta \gset
:as_super
select (:'alta'::jsonb ->> 'tenant_id') as nt \gset
select tests.ok(length(:'alta'::jsonb ->> 'token') = 64, 'alta: devuelve el link de invitación (una sola vez)');
select tests.ok((select status = 'trial' from public.tenants where id = :'nt'), 'alta: queda en prueba');
select tests.ok((select plan_key = 'inicial' and trial_until = current_date + 14 from public.tenant_plans where tenant_id = :'nt'), 'alta: plan y días de prueba');
select tests.ok(exists (select 1 from public.invitations where tenant_id = :'nt' and email = 'duena@nuevo.test' and role_id = app.owner_role_id()),
                'alta: invitación de dueño');
select tests.ok(exists (select 1 from public.audit_logs where action = 'admin.studio_created' and tenant_id = :'nt'), 'alta: auditada');

-- Suspender y reactivar
:as_admin
select tests.throws(format('select public.admin_suspend_studio(%L, %L)', :'nt', ''), 'suspender: pide motivo', 'motivo');
select public.admin_suspend_studio(:'nt', 'Falta de pago de noviembre');
:as_super
select tests.ok((select status = 'suspended' and status_reason = 'Falta de pago de noviembre' from public.tenants where id = :'nt'), 'suspendido con motivo');
select tests.ok(not app.tenant_is_writable(:'nt'), 'suspendido: no puede operar (solo lectura)');
:as_admin
select tests.ok(public.admin_reactivate_studio(:'nt', 'Pagó') = 'trial', 'reactivar sin abono: vuelve a prueba');
:as_super
select tests.ok((select status_reason is null from public.tenants where id = :'nt'), 'reactivado: sin motivo');
select tests.ok((select count(*) = 2 from public.audit_logs where tenant_id = :'nt' and action in ('admin.studio_suspended', 'admin.studio_reactivated')),
                'suspender y reactivar quedan en la auditoría');

-- Plan y módulos
:as_admin
select tests.throws(format('select public.admin_set_plan(%L, %L, array[''tienda''], array[''tienda''], null)', :'nt', 'inicial'),
                    'plan: un módulo no puede estar prendido y apagado', 'a la vez');
select public.admin_set_plan(:'nt', 'inicial', array['tienda'], array['caja', 'mercadopago'], current_date + 30);
:as_super
select tests.ok(app.module_enabled(:'nt', 'tienda') and not app.module_enabled(:'nt', 'caja') and app.module_enabled(:'nt', 'reservas')
                and not app.module_enabled(:'nt', 'mercadopago'), 'plan: módulos del plan más los prendidos menos los apagados');

-- Abonos
:as_admin
select public.admin_record_payment(:'nt', current_date, 2500000, 'transferencia', current_date + 3, 'Noviembre');
:as_super
select tests.ok((app.billing_state(:'nt') ->> 'state') = 'por_vencer', 'abono: por vencer (3 días)');
select tests.ok((select status = 'active' from public.tenants where id = :'nt'), 'abono: pagar saca de la prueba');
select tests.throws(format('delete from public.tenant_payments where tenant_id = %L', :'nt'), 'abonos: no se borran', 'solo agregado');
:as_admin
select public.admin_record_payment(:'nt', current_date - 40, 2500000, 'efectivo', current_date - 10, null);
:as_super
select tests.ok((app.billing_state(:'nt') ->> 'paid_until')::date = current_date + 3, 'abono: vale el «cubre hasta» más alto');
:as_owner_a
select tests.ok((select count(*) = 0 from public.tenant_payments where tenant_id = :'nt'), 'abonos: otra barbería no los ve');
select tests.throws(format('select public.admin_record_payment(%L, current_date, 1, %L, current_date, null)', :A, 'efectivo'),
                    'abonos: un dueño no puede cargarlos', 'Solo NAVA Admin');

-- Buscador: solo equipo
:as_admin
select public.admin_search_staff('barberialavalle') as found \gset
select public.admin_search_staff('e2e.test') as clients \gset
:as_super
select tests.ok(jsonb_array_length(:'found'::jsonb) >= 4 and (:'found'::jsonb -> 0) ? 'studios', 'buscador: encuentra al equipo con sus barberías y roles');
select tests.ok(jsonb_array_length(:'clients'::jsonb) = 0, 'buscador: nunca devuelve clientes');
select tests.ok(exists (select 1 from public.audit_logs where action = 'admin.staff_searched'), 'buscador: queda registrado');
:as_admin
select tests.throws($$select public.admin_search_staff('ab')$$, 'buscador: al menos 3 letras', '3 letras');

-- Reinicio de dos pasos
:as_admin
select tests.throws($$select public.admin_mfa_reset_check('00000000-0000-4000-a000-000000000001')$$,
                    'dos pasos: no se reinicia a NAVA Admin desde acá', 'Supabase');
select tests.ok((public.admin_mfa_reset_check(:'uid_owner_a') ->> 'email') = 'dueno@barberialavalle.test', 'dos pasos: chequea al dueño');
select public.admin_log_mfa_reset(:'uid_owner_a', 'Perdió el celular (verificado por videollamada)');
:as_super
select tests.ok(exists (select 1 from public.audit_logs where action = 'admin.mfa_reset' and entity_id = :'uid_owner_a' and tenant_id = :A),
                'dos pasos: el reinicio queda en la auditoría de la barbería');

-- Registro
:as_admin
select public.admin_audit_log(50) as audit \gset
:as_super
select tests.ok((select bool_and(e ->> 'action' like 'admin.%' or e ->> 'action' in ('studio.created', 'mfa.reset'))
                 from jsonb_array_elements(:'audit'::jsonb) e) and jsonb_array_length(:'audit'::jsonb) >= 5,
                'registro: solo lo que hizo NAVA Admin');
:as_owner_a
select tests.throws($$select public.admin_audit_log(10)$$, 'registro: un dueño no lo ve', 'Solo NAVA Admin');

-- Barbería suspendida: el sitio público no se ve; el equipo entra al panel y ve el motivo
:as_admin
select public.admin_suspend_studio(:A, 'Abono vencido: escribinos por WhatsApp');
:as_anon
select tests.ok((select count(*) = 0 from public.get_public_studio('lavalle')), 'suspendido: el sitio público no se muestra');
select tests.ok((select status = 'suspended' and status_reason is null from public.get_studio_shell('lavalle')),
                'suspendido: el login sabe que existe, sin mostrar el motivo a cualquiera');
:as_owner_a
select tests.ok((select status_reason = 'Abono vencido: escribinos por WhatsApp' from public.get_studio_shell('lavalle')),
                'suspendido: el dueño ve el motivo');
select tests.ok((select count(*) > 0 from public.services where tenant_id = :A), 'suspendido: el equipo sigue viendo sus datos');
select tests.ok(tests.affected(format($q$update public.services set name = 'X' where tenant_id = %L$q$, :A)) = 0,
                'suspendido: no puede modificar nada (la RLS no deja tocar ninguna fila)');
:as_admin
select public.admin_reactivate_studio(:A, 'Pagó');

\ir lib/finish.sql
