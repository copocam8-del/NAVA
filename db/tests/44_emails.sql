-- =====================================================================
-- Sprint 10 · paso 11: bandeja de emails (confirmación y recordatorio 24 h antes).
-- =====================================================================
\ir lib/setup.sql
\ir lib/sprint6.sql

:as_super
update public.client_profiles set email = 'cli1@s6.test' where id = :'cp1';
update public.client_profiles set email = null where id = :'cp2';

-- Confirmado con 3 días: confirmación ya y recordatorio 24 h antes
select tests.appt6(:'cp1', now() + interval '3 days') as a1 \gset
select tests.ok((select count(*) = 2 from public.email_outbox where appointment_id = :'a1'), 'confirmado: anota confirmación y recordatorio');
select tests.ok((select scheduled_for <= now() from public.email_outbox where appointment_id = :'a1' and kind = 'booking_confirmed'),
                'la confirmación sale ya');
select tests.ok((select abs(extract(epoch from scheduled_for - (now() + interval '2 days'))) < 5 from public.email_outbox
                 where appointment_id = :'a1' and kind = 'booking_reminder'), 'el recordatorio, 24 h antes del turno');

-- Con menos de 24 h: solo la confirmación
select tests.appt6(:'cp1', now() + interval '10 hours', 'confirmed', 24, :CARO) as a2 \gset
select tests.ok((select array_agg(kind::text) = array['booking_confirmed'] from public.email_outbox where appointment_id = :'a2'),
                'reserva con menos de 24 h: sin recordatorio');

-- Esperando pago: nada; al confirmarse, sí
select tests.appt6(:'cp1', now() + interval '5 days', 'pending_payment') as a3 \gset
select tests.ok((select count(*) = 0 from public.email_outbox where appointment_id = :'a3'), 'esperando pago: todavía no hay emails');
update public.appointments set status = 'confirmed', deposit_status = 'paid', hold_expires_at = null where id = :'a3';
select tests.ok((select count(*) = 2 from public.email_outbox where appointment_id = :'a3'), 'al confirmarse: confirmación y recordatorio');
update public.appointments set status = 'confirmed' where id = :'a3';
select tests.ok((select count(*) = 2 from public.email_outbox where appointment_id = :'a3'), 'repetir la confirmación no duplica');

-- Cancelar descarta el recordatorio
update public.appointments set status = 'cancelled', cancelled_by = 'client' where id = :'a3';
select tests.ok((select status = 'skipped' from public.email_outbox where appointment_id = :'a3' and kind = 'booking_reminder'),
                'cancelado: el recordatorio se descarta');

-- La app toma lo que hay que mandar
:as_owner_a
select tests.throws($$select public.svc_email_claim(10)$$, 'un dueño no puede tomar emails', 'permission denied');
:as_service
select public.svc_email_claim(50) as batch \gset
:as_super
select tests.ok((select count(*) from jsonb_array_elements(:'batch'::jsonb) e where e ->> 'kind' = 'booking_confirmed' and e ->> 'to' = 'cli1@s6.test') >= 2,
                'toma las confirmaciones con el email de la ficha');
select tests.ok(not exists (select 1 from jsonb_array_elements(:'batch'::jsonb) e where e ->> 'kind' = 'booking_reminder'),
                'los recordatorios no salen antes de tiempo');
select tests.ok((select bool_and(e -> 'studio' ->> 'slug' = 'lavalle' and e ->> 'service' is not null and e ->> 'starts_at' is not null)
                 from jsonb_array_elements(:'batch'::jsonb) e), 'trae los datos del turno y de la barbería');
select (e ->> 'id') as e1 from jsonb_array_elements(:'batch'::jsonb) e where e ->> 'code' = (select code from public.appointments where id = :'a1') \gset
:as_service
select public.svc_email_claim(50) as again \gset
:as_super
select tests.ok(jsonb_array_length(:'again'::jsonb) = 0, 'lo que se está mandando no se toma dos veces');

:as_service
select public.svc_email_result(:'e1', true, null, 'resend-123');
:as_super
select tests.ok((select status = 'sent' and sent_at is not null and provider_id = 'resend-123' from public.email_outbox where id = :'e1'), 'enviado: queda registrado');

-- Falla: se reintenta y a los 5 intentos queda fallido
select (select id from public.email_outbox where appointment_id = :'a2' and kind = 'booking_confirmed') as e2 \gset
update public.email_outbox set attempts = 5 where id = :'e2';
:as_service
select public.svc_email_result(:'e2', false, 'Resend respondió 500', null);
:as_super
select tests.ok((select status = 'failed' from public.email_outbox where id = :'e2'), 'después de 5 intentos: fallido');

-- Sin email en la ficha, o con los emails apagados: se descarta
select tests.appt6(:'cp2', now() + interval '6 days', 'confirmed', 24, :CARO) as a4 \gset
:as_service
select public.svc_email_claim(50);
:as_super
select tests.ok((select status = 'skipped' and last_error = 'la ficha no tiene email' from public.email_outbox where appointment_id = :'a4' and kind = 'booking_confirmed'),
                'sin email en la ficha: se descarta');
:as_owner_a
select public.set_emails_enabled(:A, false);
:as_super
select tests.appt6(:'cp1', now() + interval '7 days', 'confirmed', 24, :CARO) as a5 \gset
:as_service
select public.svc_email_claim(50);
:as_super
select tests.ok((select status = 'skipped' and last_error = 'la barbería apagó los emails' from public.email_outbox where appointment_id = :'a5' and kind = 'booking_confirmed'),
                'barbería con los emails apagados: se descarta');
:as_owner_a
select public.set_emails_enabled(:A, true);
:as_pro_a
select tests.throws(format('select public.set_emails_enabled(%L, false)', :A), 'interruptor: solo con settings.manage', 'permiso');

-- Vencidos (más de 6 h sin poder salir, por ejemplo sin Resend)
:as_super
select tests.appt6(:'cp1', now() + interval '8 days', 'confirmed', 24, :CARO) as a6 \gset
update public.email_outbox set scheduled_for = now() - interval '7 hours' where appointment_id = :'a6' and kind = 'booking_confirmed';
:as_service
select public.svc_email_claim(50);
:as_super
select tests.ok((select status = 'expired' from public.email_outbox where appointment_id = :'a6' and kind = 'booking_confirmed'),
                'más de 6 h esperando: vence y no sale');

-- Quién ve la bandeja
:as_owner_a
select tests.ok((select count(*) > 0 from public.email_outbox where tenant_id = :A), 'el dueño ve los envíos de su barbería');
:as_owner_b
select tests.ok((select count(*) = 0 from public.email_outbox where tenant_id = :A), 'otra barbería no ve los envíos');
:as_cli1
select tests.ok((select count(*) = 0 from public.email_outbox), 'el cliente no ve la bandeja');
select tests.throws(format($$update public.email_outbox set status = 'sent' where appointment_id = %L$$, :'a1'), 'nadie la escribe a mano', 'permission denied');

\ir lib/finish.sql
