-- =====================================================================
-- Sprint 10 · paso 10: consentimiento para datos de salud y aceptación de términos.
-- =====================================================================
\ir lib/setup.sql
\ir lib/sprint6.sql

-- Sin consentimiento, no se guardan alergias
:as_owner_a
select tests.throws(format($$select public.set_client_preferences(%L, 'Alergia al látex', null, null)$$, :'cp1'),
                    'sin consentimiento: la barbería no puede guardar alergias', 'consentimiento');
select public.set_client_preferences(:'cp1', null, 'Música baja', null);
select tests.ok((select preferences = 'Música baja' and allergies is null from public.client_preferences where client_profile_id = :'cp1'),
                'sin consentimiento: el resto de las preferencias sí se guarda');
:as_pro_a
select tests.throws(format($$select public.record_paper_consent(%L, %L, 'salud-v1')$$, :A, :'cp1'),
                    'consentimiento en papel: el barbero no lo puede marcar', 'permiso');

-- El cliente lo da desde «Mi ficha»
:as_cli1
select tests.ok((public.my_health_consent('lavalle') ->> 'active')::boolean = false, 'cliente: todavía no lo dio');
select public.give_health_consent('lavalle', 'salud-2026-11-18');
select public.give_health_consent('lavalle', 'salud-2026-11-18');
select tests.ok((public.my_health_consent('lavalle') ->> 'via') = 'client_online', 'cliente: lo dio online');
select tests.ok((select count(*) = 1 from public.client_consents where client_profile_id = :'cp1' and revoked_at is null),
                'cliente: darlo dos veces deja uno solo vigente');
:as_owner_a
select public.set_client_preferences(:'cp1', 'Alergia al látex', 'Música baja', null);
select tests.ok((select allergies = 'Alergia al látex' from public.client_preferences where client_profile_id = :'cp1'),
                'con consentimiento: la barbería guarda las alergias');
select tests.ok((select count(*) = 1 from public.client_consents where client_profile_id = :'cp1'),
                'la barbería ve el consentimiento de su cliente');
:as_cli1
select tests.ok((public.my_health_consent('lavalle') ->> 'allergies') = 'Alergia al látex', 'cliente: ve qué alergias tiene guardadas');

-- Aislamiento
:as_owner_b
select tests.ok((select count(*) = 0 from public.client_consents where client_profile_id = :'cp1'), 'otra barbería no ve el consentimiento');
select tests.throws(format($$select public.record_paper_consent(%L, %L, 'salud-v1')$$, :A, :'cp2'),
                    'otra barbería no puede marcar un consentimiento de Lavalle', 'permiso');
:as_cli2
select tests.ok((select count(*) = 0 from public.client_consents where client_profile_id = :'cp1'), 'otro cliente no ve el consentimiento ajeno');
select tests.ok(public.my_health_consent('estudio-prueba') is null, 'cliente sin ficha en esa barbería: nada');

-- Solo agregado
:as_super
select tests.throws(format($$delete from public.client_consents where client_profile_id = %L$$, :'cp1'),
                    'consentimientos: no se borran', 'solo agregado');
select tests.throws(format($$update public.client_consents set via = 'staff_paper' where client_profile_id = %L$$, :'cp1'),
                    'consentimientos: no se modifican', 'solo agregado');
:as_owner_a
select tests.throws(format($$update public.client_consents set revoked_at = now() where client_profile_id = %L$$, :'cp1'),
                    'consentimientos: la barbería no puede retirarlo por su cuenta (sin grants)', 'permission denied');

-- Retirarlo borra las alergias
:as_cli1
select public.revoke_health_consent('lavalle');
select tests.ok((public.my_health_consent('lavalle') ->> 'active')::boolean = false, 'retirado: ya no está vigente');
:as_super
select tests.ok((select allergies is null and preferences = 'Música baja' from public.client_preferences where client_profile_id = :'cp1'),
                'retirado: las alergias se borran y el resto queda');
select tests.ok((select count(*) = 1 from public.client_consents where client_profile_id = :'cp1' and revoked_at is not null),
                'retirado: queda el historial (con fecha de retiro)');
select tests.ok(exists (select 1 from public.audit_logs where action = 'consent.revoked' and entity_id = :'cp1'), 'retirado: queda en la auditoría');
select tests.throws(format($$update public.client_consents set revoked_at = now() where client_profile_id = %L$$, :'cp1'),
                    'retirado: no se puede volver a tocar', 'solo agregado');
:as_owner_a
select tests.throws(format($$select public.set_client_preferences(%L, 'Látex', null, null)$$, :'cp1'),
                    'retirado: la barbería ya no puede guardar alergias', 'consentimiento');

-- En papel
:as_owner_a
select public.record_paper_consent(:A, :'cp2', 'salud-2026-11-18');
select public.set_client_preferences(:'cp2', 'Nueces', null, null);
:as_cli2
select tests.ok((public.my_health_consent('lavalle') ->> 'via') = 'staff_paper', 'en papel: el cliente lo ve si después entra');

-- Términos y privacidad
:as_cli1
select public.accept_legal('2026-11-18');
select public.accept_legal('2026-11-18');
select tests.ok((select count(*) = 2 from public.legal_acceptances where version = '2026-11-18'), 'términos: se anotan términos y privacidad una vez');
select tests.throws($$select public.accept_legal('2026-11-18', array['otra'])$$, 'términos: documento inválido', 'no válido');
:as_cli2
select tests.ok((select count(*) = 0 from public.legal_acceptances), 'términos: cada cuenta ve solo las suyas');
:as_anon
select tests.throws($$select public.accept_legal('2026-11-18')$$, 'términos: sin sesión no', 'permission denied');
:as_super
select tests.throws($$delete from public.legal_acceptances$$, 'términos: no se borran', 'solo agregado');
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-4000-d000-000000000099', 'nueva-legal@s10.test', now(), '{"full_name": "Nueva", "legal_version": "2026-11-18"}');
select tests.ok((select count(*) = 2 from public.legal_acceptances where user_id = '00000000-0000-4000-d000-000000000099'),
                'términos: el registro con la casilla los anota al crear la cuenta');

\ir lib/finish.sql
