-- =====================================================================
-- Tarjeta de fidelidad (20261202000200).
--   * Un sello por turno ATENDIDO (nunca faltas ni cancelados), solo con la tarjeta prendida.
--   * Con N sellos válidos la base arma un premio (texto de la dueña) y la tarjeta vuelve a empezar.
--   * Al sacar un turno con un premio disponible, el turno va sin seña y el premio queda reservado
--     (app.create_appointment). Atendido: el premio se usa. Cancelado o falta: vuelve. Reprogramado: pasa.
--   * Libros de solo agregado; permisos y aislamiento entre estudios.
-- D = un lunes entre 8 y 14 días adelante (Sofi atiende de 14 a 19).
-- =====================================================================
\ir lib/setup.sql
\ir lib/sprint6.sql

:as_super
select (current_date + 8 + ((8 - extract(isodow from current_date + 8)::int) % 7))::date as d \gset
select policy_version as pv from public.tenant_settings where tenant_id = :A \gset
create function tests.at(p_day date, p_time time) returns timestamptz
language sql immutable as $$ select (p_day + p_time) at time zone 'America/Argentina/Buenos_Aires' $$;
update public.services set requires_deposit = false where id = :SEMI;
-- Turnos cargados desde el panel (semipermanente con Sofi, fuera de horario permitido).
create function tests.turno(p_client uuid, p_day date, p_time time, p_paid text default null) returns uuid
language plpgsql as $$
declare v_id uuid;
begin
  select appointment_id into v_id from public.create_manual_booking('10000000-0000-4000-a000-000000000001', p_client, null, null,
    '31000000-0000-4000-a000-000000000001', '32000000-0000-4000-a000-000000000001', tests.at(p_day, p_time), true, p_paid);
  return v_id;
end $$;
grant execute on function tests.turno(uuid, date, time, text) to authenticated;
create function tests.atender(p_id uuid) returns void
language sql as $$ update public.appointments set status = 'completed', checked_in_at = now(), started_at = now(), finished_at = now(),
                   deposit_outcome = coalesce(deposit_outcome, (case when requires_deposit then 'applied' else 'none' end)::public.deposit_outcome),
                   closed_at = now() where id = p_id $$;
create function tests.premio(p_appt uuid) returns text
language sql stable as $$ select status from public.loyalty_rewards where appointment_id = p_appt $$;
create function tests.tarjeta(p_client uuid) returns text
language sql stable as $$ select rewards_available || '/' || stamps from app.loyalty_card('10000000-0000-4000-a000-000000000001', p_client) $$;

:as_owner_a
select tests.turno(:'cp1', :'d', '10:00') as a1 \gset
:as_super
select tests.atender(:'a1');
select tests.ok(not exists (select 1 from public.loyalty_stamps where appointment_id = :'a1'), 'sin tarjeta prendida, atender no suma sellos');

-- ---------------------------------------------------------------------
-- Cargar la tarjeta: permisos y valores
-- ---------------------------------------------------------------------
:as_pro_a
select tests.throws(format($$select public.set_loyalty_program(%L, true, 3, 'Un esmaltado de regalo', null)$$, :A), 'una profesional no la cambia', 'permiso');
:as_owner_b
select tests.throws(format($$select public.set_loyalty_program(%L, true, 3, 'Un esmaltado de regalo', null)$$, :A), 'otro estudio no cambia la de Fresas', 'permiso');
:as_owner_a
select tests.throws(format($$select public.set_loyalty_program(%L, true, 1, 'Un esmaltado de regalo', null)$$, :A), 'de 2 a 50 turnos', '2 a 50');
select tests.throws(format($$select public.set_loyalty_program(%L, true, 3, '  ', null)$$, :A), 'el premio se escribe', 'Escribí el premio');
select tests.throws(format($$select public.set_loyalty_program(%L, true, 3, 'Un premio', 40)$$, :A), 'los sellos vencen de 1 a 36 meses', '36 meses');
select public.set_loyalty_program(:A, true, 3, '  Un esmaltado de regalo ', null);
:as_super
select tests.ok((select reward_text = 'Un esmaltado de regalo' from public.loyalty_programs where tenant_id = :A), 'el premio queda con el texto de la dueña');
select tests.ok(exists (select 1 from public.audit_logs where entity_type = 'loyalty_programs' and tenant_id = :A), 'queda en la auditoría');

-- ---------------------------------------------------------------------
-- Sellos: solo turnos atendidos; con N, un premio y la tarjeta vuelve a empezar
-- ---------------------------------------------------------------------
:as_owner_a
select tests.turno(:'cp1', :'d', '12:00') as a2 \gset
select tests.turno(:'cp1', :'d', '14:00') as a3 \gset
select tests.turno(:'cp1', :'d', '16:00') as nos \gset
select tests.turno(:'cp1', :'d', '18:00') as can \gset
select tests.turno(:'cp1', :'d', '20:00') as a4 \gset
:as_super
select tests.atender(:'a2');
select tests.atender(:'a3');
select tests.ok(tests.tarjeta(:'cp1') = '0/2', 'dos turnos atendidos: dos sellos, sin premio todavía');
update public.appointments set status = 'no_show', deposit_outcome = 'none', closed_at = now() where id = :'nos';
update public.appointments set status = 'cancelled', cancelled_by = 'client', deposit_outcome = 'none', closed_at = now() where id = :'can';
select tests.ok(not exists (select 1 from public.loyalty_stamps where appointment_id in (:'nos', :'can')), 'faltas y cancelados no suman');
select tests.atender(:'a4');
select tests.ok(tests.tarjeta(:'cp1') = '1/0', 'el tercer turno atendido completa la tarjeta: un premio y vuelve a empezar');
select tests.ok((select count(*) = 3 from public.loyalty_stamp_uses u join public.loyalty_rewards r on r.id = u.reward_id
                 where r.client_profile_id = :'cp1'), 'el premio usa los 3 sellos');
select tests.ok((select reward_text = 'Un esmaltado de regalo' and status = 'available' from public.loyalty_rewards where client_profile_id = :'cp1'),
                'el premio guarda el texto que ve la clienta');

-- Solo agregado
select tests.throws($$update public.loyalty_stamps set created_at = now()$$, 'los sellos no se modifican', 'solo agregado');
select tests.throws($$delete from public.loyalty_stamps$$, 'los sellos no se borran', 'solo agregado');
select tests.throws($$delete from public.loyalty_stamp_uses$$, 'los sellos usados no se borran', 'solo agregado');
select tests.throws($$delete from public.loyalty_rewards$$, 'los premios no se borran', 'solo agregado');
select tests.throws($$update public.loyalty_rewards set reward_text = 'Otra cosa'$$, 'lo ganado no se reescribe', 'no se puede modificar');
select tests.throws($$update public.loyalty_rewards set status = 'used'$$, 'un premio disponible no pasa a usado sin un turno', 'no permitido');

-- Quién la ve
:as_cli1
select tests.ok((select rewards_available = 1 and reward_text = 'Un esmaltado de regalo' and stamps_required = 3 from public.my_loyalty('fresas')),
                'la clienta ve su tarjeta con el premio');
:as_cli2
select tests.ok((select rewards_available = 0 and stamps = 0 from public.my_loyalty('fresas')), 'otra clienta ve la suya (vacía)');
select tests.ok((select count(*) = 0 from public.loyalty_rewards), 'una clienta no lee la tabla de premios');
:as_owner_a
select tests.ok((select rewards_available = 1 from public.loyalty_card(:A, :'cp1')), 'la dueña ve la tarjeta de la clienta');
:as_pro_a
select tests.throws(format('select * from public.loyalty_card(%L, %L)', :A, :'cp1'), 'una profesional no ve la tarjeta', 'permiso');
select tests.ok((select count(*) = 0 from public.loyalty_rewards), 'una profesional no lee los premios');
:as_owner_b
select tests.throws(format('select * from public.loyalty_card(%L, %L)', :A, :'cp1'), 'otro estudio no ve la tarjeta', 'permiso');
select tests.ok((select count(*) = 0 from public.loyalty_rewards) and (select count(*) = 0 from public.loyalty_stamps), 'otro estudio no lee nada de Fresas');

-- ---------------------------------------------------------------------
-- El premio al reservar: sin seña y reservado para ese turno
-- ---------------------------------------------------------------------
:as_super
update public.services set requires_deposit = true where id = :SEMI;
:as_cli1
select * from public.create_online_booking('fresas', :SEMI, :SOFI, tests.at(:'d'::date + 7, '15:00'), :pv, '11 5555-0001') \gset r1_
:as_super
select id as r1 from public.appointments where code = :'r1_code' \gset
select tests.ok((select status = 'confirmed' and not requires_deposit and deposit_minor = 0 and deposit_percent = 0
                        and deposit_status = 'not_required' and credit_applied_minor = 0
                 from public.appointments where id = :'r1'),
                'con el premio, el turno online queda confirmado y sin seña (en la foto)');
select tests.ok(tests.premio(:'r1') = 'reserved' and tests.tarjeta(:'cp1') = '0/0', 'el premio queda reservado para ese turno');
:as_cli1
select tests.ok((select reserved_starts_at = tests.at(:'d'::date + 7, '15:00') from public.my_loyalty('fresas')),
                'la clienta ve para qué turno está reservado');
select * from public.create_online_booking('fresas', :SEMI, :SOFI, tests.at(:'d'::date + 7, '17:00'), :pv, '11 5555-0001') \gset r2_
:as_super
select tests.ok((select status = 'pending_payment' and requires_deposit and deposit_minor > 0 from public.appointments where code = :'r2_code')
                and not exists (select 1 from public.loyalty_rewards r join public.appointments a on a.id = r.appointment_id where a.code = :'r2_code'),
                'el premio se usa en un solo turno: el siguiente pide seña');
update public.appointments set status = 'expired', closed_at = now() where code = :'r2_code';

-- Cancelado (por la clienta): el premio vuelve
:as_cli1
select * from public.cancel_my_booking('fresas', :'r1_code', 'none');
:as_super
select tests.ok(tests.premio(:'r1') is null and tests.tarjeta(:'cp1') = '1/0', 'si la clienta cancela, el premio vuelve a estar disponible');

-- Desde el panel con la seña cobrada en el estudio, el premio no se toca
:as_owner_a
select public.open_cash_session(:A, 0, null);
select tests.turno(:'cp1', :'d'::date + 1, '10:00', 'cash') as paid1 \gset
:as_super
select tests.ok((select requires_deposit and deposit_status = 'paid_offline' from public.appointments where id = :'paid1')
                and tests.premio(:'paid1') is null and tests.tarjeta(:'cp1') = '1/0',
                'si el estudio cobró la seña al cargar el turno, el premio queda para otro');

-- Desde el panel sin cobrar: también se usa el premio
:as_owner_a
select tests.turno(:'cp1', :'d'::date + 1, '12:00') as p2 \gset
:as_super
select tests.ok(tests.premio(:'p2') = 'reserved' and (select not requires_deposit from public.appointments where id = :'p2'),
                'un turno cargado en el panel también usa el premio');

-- Cancelado por el estudio: vuelve
:as_owner_a
select * from public.cancel_booking(:'p2', 'studio', 'Se enfermó la profesional', null, null, 'none');
:as_super
select tests.ok(tests.premio(:'p2') is null and tests.tarjeta(:'cp1') = '1/0', 'si cancela el estudio, el premio vuelve');

-- Falta: vuelve
:as_owner_a
select tests.turno(:'cp1', :'d'::date + 1, '14:00') as p3 \gset
:as_super
update public.appointments set status = 'no_show', deposit_outcome = 'none', closed_at = now() where id = :'p3';
select tests.ok(tests.premio(:'p3') is null and tests.tarjeta(:'cp1') = '1/0', 'si la clienta falta, el premio vuelve');

-- Reprogramado: el premio pasa al turno nuevo
:as_owner_a
select tests.turno(:'cp1', :'d'::date + 1, '16:00') as p4 \gset
select * from public.reschedule_booking(:'p4', null, tests.at(:'d'::date + 2, '15:00'), true, null, 'none', null, 'studio') \gset p4n_
:as_super
select tests.ok(tests.premio(:'p4') is null and tests.premio(:'p4n_appointment_id') = 'reserved'
                and (select not requires_deposit from public.appointments where id = :'p4n_appointment_id'),
                'al reprogramar, el premio pasa al turno nuevo (sin seña)');

-- Atendido: el premio queda usado, ese turno no suma sello y la tarjeta sigue vacía
select tests.atender(:'p4n_appointment_id');
select tests.ok(tests.premio(:'p4n_appointment_id') = 'used' and tests.tarjeta(:'cp1') = '0/0'
                and not exists (select 1 from public.loyalty_stamps where appointment_id = :'p4n_appointment_id'),
                'atendido: el premio queda usado y la tarjeta vuelve a empezar');
select tests.throws(format($$update public.loyalty_rewards set status = 'available', appointment_id = null where appointment_id = %L$$, :'p4n_appointment_id'),
                    'un premio usado no vuelve', 'no permitido');
select tests.ok(exists (select 1 from public.audit_logs where entity_type = 'loyalty_rewards' and tenant_id = :A), 'los premios quedan en la auditoría');

-- La agenda y la caja ven el premio del turno
:as_owner_a
select tests.ok((select reward_text = 'Un esmaltado de regalo' from public.loyalty_rewards where appointment_id = :'p4n_appointment_id'),
                'la dueña ve «Premio: <texto>» del turno');

-- ---------------------------------------------------------------------
-- Vencimiento de los sellos (opcional) y tarjeta apagada
-- ---------------------------------------------------------------------
:as_super
select appointment_id as old1 from public.create_manual_booking(:A, :'cp2', null, null, :SEMI, :SOFI, tests.at(:'d'::date + 3, '10:00'), true, 'cash') \gset
update public.loyalty_programs set enabled = false where tenant_id = :A;
select tests.atender(:'old1');
select tests.ok(not exists (select 1 from public.loyalty_stamps where appointment_id = :'old1'), 'con la tarjeta apagada no suma');
insert into public.loyalty_stamps (tenant_id, client_profile_id, appointment_id, created_at) values (:A, :'cp2', :'old1', now() - interval '40 days');
:as_owner_a
select public.set_loyalty_program(:A, true, 3, 'Un esmaltado de regalo', 1);
:as_super
select tests.ok(tests.tarjeta(:'cp2') = '0/0', 'con vencimiento de 1 mes, un sello de hace 40 días ya no vale');
:as_owner_a
select public.set_loyalty_program(:A, true, 3, 'Un esmaltado de regalo', null);
:as_super
select tests.ok(tests.tarjeta(:'cp2') = '0/1', 'sin vencimiento, vale');

-- Apagada: aunque haya premio, no se usa y la clienta no la ve
insert into public.loyalty_stamps (tenant_id, client_profile_id, appointment_id)
select :A, :'cp1', a.id from public.appointments a where a.id in (:'paid1') ;
:as_owner_a
select public.set_loyalty_program(:A, false, 3, 'Un esmaltado de regalo', null);
select tests.turno(:'cp1', :'d'::date + 3, '12:00') as off1 \gset
:as_super
select tests.ok(tests.premio(:'off1') is null and (select requires_deposit from public.appointments where id = :'off1'),
                'con la tarjeta apagada, el turno pide seña como siempre');
:as_cli1
select tests.ok((select count(*) = 0 from public.my_loyalty('fresas')), 'apagada, la clienta no ve la tarjeta');
:as_super
update public.services set requires_deposit = true where id = :SEMI;

\ir lib/finish.sql
