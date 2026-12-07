-- =====================================================================
-- Email «Te extrañamos» (20261130000300/310).
--   * Ajustes: apagado y 60 días por defecto; solo settings.manage de la barbería, por función y auditado.
--   * Le llega UNA vez al cliente con email, sin baja, sin turno desde hace N días y sin turno futuro.
--   * Al mandar se vuelve a mirar (baja, volvió a reservar, barbería lo apagó).
--   * Baja con el token del email y la barbería del host; el token no lo ve nadie del equipo.
-- =====================================================================
\ir lib/setup.sql
\ir lib/sprint6.sql

:as_super
select tests.ok((select bool_and(not winback_enabled and winback_days = 60) from public.tenant_settings),
                'por defecto: apagado y 60 días');

-- ---------------------------------------------------------------------
-- Ajustes: quién puede
-- ---------------------------------------------------------------------
:as_pro_a
select tests.throws(format('select public.set_winback(%L, true, 30)', :A), 'un barbero no lo prende', 'permiso');
:as_owner_b
select tests.throws(format('select public.set_winback(%L, true, 30)', :A), 'otra barbería no lo prende en Lavalle', 'permiso');
:as_owner_a
select tests.throws(format('update public.tenant_settings set winback_enabled = true where tenant_id = %L', :A),
                    'la columna no se escribe directo', 'permission denied');
select tests.throws(format('select public.set_winback(%L, true, 7)', :A), 'menos de 14 días no', 'Elegí entre 14 y 365');
select public.set_winback(:A, true, 30);
:as_super
select tests.ok((select winback_enabled and winback_days = 30 from public.tenant_settings where tenant_id = :A),
                'el dueño lo prende con 30 días');
select tests.ok(exists (select 1 from public.audit_logs where tenant_id = :A and action = 'settings.winback_changed'),
                'el cambio queda en la auditoría');
select tests.ok((select not winback_enabled from public.tenant_settings where tenant_id = :B), 'la otra barbería sigue apagado');

-- ---------------------------------------------------------------------
-- Quién lo recibe
-- ---------------------------------------------------------------------
create function tests.client(p_tenant uuid, p_name text, p_email text) returns uuid language sql as $$
  insert into public.client_profiles (tenant_id, full_name, email, phone, source)
  values (p_tenant, p_name, p_email, '+54 11 5555-0000', 'staff') returning id
$$;
select tests.client(:A, 'Vieja Due', 'due@wb.test') as c_due \gset
select tests.client(:A, 'Con Turno', 'futuro@wb.test') as c_future \gset
select tests.client(:A, 'Sin Email', null) as c_noemail \gset
select tests.client(:A, 'Reciente', 'reciente@wb.test') as c_recent \gset
select tests.client(:A, 'Nunca Vino', 'nunca@wb.test') as c_never \gset
select tests.client(:A, 'Se Dio Baja', 'baja@wb.test') as c_unsub \gset
select tests.client(:A, 'Vuelve', 'vuelve@wb.test') as c_back \gset
select tests.client(:A, 'Cancelo', 'cancelo@wb.test') as c_cancel \gset

select tests.appt6(:'c_due', now() - interval '40 days');
select tests.appt6(:'c_future', now() - interval '40 days' + interval '2 hours');
select tests.appt6(:'c_future', now() + interval '10 days');
select tests.appt6(:'c_noemail', now() - interval '40 days' + interval '4 hours');
select tests.appt6(:'c_recent', now() - interval '10 days');
select tests.appt6(:'c_unsub', now() - interval '40 days' + interval '6 hours');
select tests.appt6(:'c_back', now() - interval '41 days');
select tests.appt6(:'c_cancel', now() - interval '41 days' + interval '2 hours');
-- Un turno futuro cancelado no cuenta como «tiene turno»
select tests.appt6(:'c_cancel', now() + interval '12 days') as cancel_future \gset
update public.appointments set status = 'cancelled', cancelled_by = 'client', deposit_outcome = 'credited', deposit_outcome_minor = 0,
       closed_at = now() where id = :'cancel_future';
insert into public.client_email_prefs (tenant_id, client_profile_id, winback_unsubscribed_at) values (:A, :'c_unsub', now());

select app.queue_winback_emails() as queued \gset
select tests.ok((select array_agg(client_profile_id order by client_profile_id) from public.email_outbox where kind = 'winback')
                = (select array_agg(x order by x) from unnest(array[:'c_due', :'c_back', :'c_cancel']::uuid[]) x),
                'se anota a quien no viene hace 30+ días sin turno futuro (y no a: turno futuro, sin email, reciente, nunca vino, de baja)');
select tests.ok((select bool_and(appointment_id is null and status = 'pending' and tenant_id = :A) from public.email_outbox where kind = 'winback'),
                'el email es de la ficha, no de un turno');
select tests.ok((select count(*) = 3 from public.client_email_prefs where tenant_id = :A and winback_unsubscribed_at is null),
                'cada ficha anotada tiene su token de baja');
select tests.ok(app.queue_winback_emails() = 0, 'una sola vez: al otro día no se vuelve a anotar');

-- ---------------------------------------------------------------------
-- Al mandar: se vuelve a mirar
-- ---------------------------------------------------------------------
select tests.appt6(:'c_back', now() + interval '15 days');   -- volvió a reservar antes del envío
:as_service
select public.svc_email_claim(50) as claimed \gset
:as_super
select tests.ok((select status = 'skipped' and last_error = 'volvió a reservar' from public.email_outbox
                 where client_profile_id = :'c_back' and kind = 'winback'), 'si volvió a reservar, no sale');
select (select j from jsonb_array_elements(:'claimed'::jsonb) j where j ->> 'to' = 'due@wb.test' and j ->> 'kind' = 'winback') as job \gset
select tests.ok((:'job'::jsonb ->> 'kind') = 'winback' and (:'job'::jsonb ->> 'client_name') = 'Vieja Due'
                and (:'job'::jsonb -> 'studio' ->> 'slug') = 'lavalle'
                and (:'job'::jsonb ->> 'unsubscribe_token') = (select unsubscribe_token::text from public.client_email_prefs where client_profile_id = :'c_due'),
                'la app recibe el email con el nombre, la barbería y el token de baja');
:as_service
select public.svc_email_result((:'job'::jsonb ->> 'id')::uuid, true, null, 're_1');
:as_super
select tests.ok(app.queue_winback_emails() = 0 and (select status = 'sent' from public.email_outbox where client_profile_id = :'c_due' and kind = 'winback'),
                'enviado una vez, no se repite');

-- ---------------------------------------------------------------------
-- Baja
-- ---------------------------------------------------------------------
select unsubscribe_token as tok from public.client_email_prefs where client_profile_id = :'c_cancel' \gset
:as_anon
select tests.ok(not public.unsubscribe_winback('estudio-prueba', :'tok'), 'baja: el token de Lavalle no sirve desde otra barbería');
select tests.ok(not public.unsubscribe_winback('lavalle', gen_random_uuid()), 'baja: un token inventado no hace nada');
select tests.ok(public.unsubscribe_winback('lavalle', :'tok'), 'baja: con el link del email, sin iniciar sesión');
select tests.ok(public.unsubscribe_winback('lavalle', :'tok'), 'baja: tocar dos veces no falla');
:as_super
select tests.ok((select winback_unsubscribed_at is not null from public.client_email_prefs where client_profile_id = :'c_cancel'),
                'baja: queda anotada');
select tests.ok((select status = 'skipped' and last_error = 'se dio de baja' from public.email_outbox
                 where client_profile_id = :'c_cancel' and kind = 'winback'), 'baja: lo pendiente ya no sale');
select tests.ok((select count(*) = 1 and bool_and(old_data is null and new_data is null) from public.audit_logs
                 where action = 'client.winback_unsubscribed' and entity_id = :'c_cancel'),
                'baja: auditada una vez y sin datos personales');

-- La barbería lo apaga: no se anota nada más
select tests.client(:A, 'Otra Vieja', 'otra@wb.test') as c_late \gset
select tests.appt6(:'c_late', now() - interval '50 days');
:as_owner_a
select public.set_winback(:A, false, 30);
:as_super
select tests.ok(app.queue_winback_emails() = 0, 'apagado: no se anota a nadie');

-- ---------------------------------------------------------------------
-- Aislamiento y privacidad del token
-- ---------------------------------------------------------------------
:as_owner_a
select tests.ok((select count(*) >= 3 from public.client_email_prefs where tenant_id = :A), 'el dueño ve quién se dio de baja');
select tests.throws('select unsubscribe_token from public.client_email_prefs', 'nadie del equipo ve los tokens', 'permission denied');
select tests.throws(format('insert into public.client_email_prefs (tenant_id, client_profile_id) values (%L, %L)', :A, :'c_late'),
                    'nadie escribe directo', 'permission denied');
:as_owner_b
select tests.ok((select count(*) = 0 from public.client_email_prefs where tenant_id = :A), 'otra barbería no ve las bajas de Lavalle');
select tests.ok((select count(*) = 0 from public.email_outbox where tenant_id = :A), 'otra barbería no ve los envíos de Lavalle');
:as_cli1
select tests.ok((select count(*) = 0 from public.client_email_prefs), 'un cliente no lee la tabla');
:as_anon
select tests.throws('select count(*) from public.client_email_prefs', 'anon no lee la tabla', 'permission denied');
:as_owner_a
select tests.throws('select app.queue_winback_emails()', 'el equipo no dispara los envíos', 'permission denied');
select tests.throws('select public.svc_email_claim(5)', 'el equipo no toma emails', 'permission denied');

\ir lib/finish.sql
