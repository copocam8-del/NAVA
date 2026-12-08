-- =====================================================================
-- Días cerrados (20261201000600).
--   * set_closed_days guarda los días de un mes (toda la barbería o un barbero) todo o nada, como
--     bloqueos de día completo; solo toca los de UN día de ese alcance y ese mes.
--   * Si los días que se cierran tienen turnos, recibe la cantidad que se mostró: si cambió, no guarda.
--     Nunca cancela turnos.
-- D = un lunes entre 8 y 14 días adelante.
-- =====================================================================
\ir lib/setup.sql
\ir lib/sprint6.sql

:as_super
update public.tenant_settings set payments_connected = true, online_booking_enabled = true where tenant_id = :A;
select (current_date + 8 + ((8 - extract(isodow from current_date + 8)::int) % 7))::date as d \gset
select policy_version as pv from public.tenant_settings where tenant_id = :A \gset
create function tests.at(p_day date, p_time time) returns timestamptz
language sql immutable as $$ select (p_day + p_time) at time zone 'America/Argentina/Buenos_Aires' $$;
-- Bloqueos de un solo día completo de Lavalle para un alcance, como texto ('2026-12-14:holiday 2026-12-15:vacation').
create function tests.closed(p_pro uuid) returns text
language sql stable as $$
  select coalesce(string_agg(to_char(lower(period) at time zone 'America/Argentina/Buenos_Aires', 'YYYY-MM-DD') || ':' || kind, ' '
                             order by lower(period)), '')
  from public.schedule_blocks
  where tenant_id = '10000000-0000-4000-a000-000000000001' and professional_id is not distinct from p_pro and all_day
    and upper(period) - lower(period) = interval '1 day'
    and id <> '34000000-0000-4000-a000-000000000001'  -- el feriado del 8/12 del seed
$$;
grant execute on function tests.closed(uuid) to authenticated;
select format('[{"day": "%s", "kind": "holiday", "note": "Feriado puente"}, {"day": "%s", "kind": "vacation"}]', :'d', :'d'::date + 1) as two \gset

-- ---------------------------------------------------------------------
-- Permisos y aislamiento
-- ---------------------------------------------------------------------
:as_pro_a
select tests.throws(format('select public.set_closed_days(%L, null, %L, %L, 0)', :A, :'d', :'two'), 'un barbero no cierra días', 'permiso');
select tests.throws(format('select public.closed_days_appointments(%L, null, array[%L]::date[])', :A, :'d'), 'ni ve cuántos turnos hay', 'permiso');
:as_owner_b
select tests.throws(format('select public.set_closed_days(%L, null, %L, %L, 0)', :A, :'d', :'two'), 'otra barbería no cierra días de Lavalle', 'permiso');
select tests.throws(format('select public.set_closed_days(%L, %L, %L, %L, 0)', :B, :SOFI, :'d', :'two'),
                    'ni le cierra días a un barbero de Lavalle desde su barbería', 'no es de esta barbería');

-- ---------------------------------------------------------------------
-- Marcar, cambiar el motivo y desmarcar
-- ---------------------------------------------------------------------
:as_owner_a
select public.set_closed_days(:A, null, :'d', :'two', 0);
:as_super
select tests.ok(tests.closed(null) = format('%s:holiday %s:vacation', :'d', :'d'::date + 1), 'marca dos días como cerrados (toda la barbería)');
select tests.ok((select note = 'Feriado puente' and all_day from public.schedule_blocks
                 where tenant_id = :A and professional_id is null and lower(period) = tests.at(:'d', '00:00')),
                'con su motivo y nota, de día completo en la hora de la barbería');
:as_anon
select tests.ok((select count(*) = 0 from public.get_available_slots('lavalle', :SEMI, :SOFI, :'d')), 'un día cerrado no ofrece horarios');
:as_owner_b
select tests.ok((select count(*) = 0 from public.schedule_blocks where tenant_id = :A), 'otra barbería no ve los días cerrados de Lavalle');
:as_owner_a
select public.set_closed_days(:A, null, :'d', :'two', 0);
:as_super
select tests.ok(tests.closed(null) = format('%s:holiday %s:vacation', :'d', :'d'::date + 1), 'guardar lo mismo no duplica nada');
:as_owner_a
select public.set_closed_days(:A, null, :'d', format('[{"day": "%s", "kind": "day_off"}]', :'d')::jsonb, 0);
:as_super
select tests.ok(tests.closed(null) = format('%s:day_off', :'d'), 'desmarca un día y cambia el motivo del otro');

-- Todo o nada
:as_owner_a
select tests.throws(format($$select public.set_closed_days(%L, null, %L, '[{"day": "%s"}, {"day": "%s"}]', 0)$$, :A, :'d', :'d'::date + 1, :'d'::date + 40),
                    'un día de otro mes no', 'del mes elegido');
select tests.throws(format($$select public.set_closed_days(%L, null, %L, '[{"day": "%s"}, {"day": "%s"}]', 0)$$, :A, :'d', :'d', :'d'),
                    'un día repetido no', 'repetido');
select tests.throws(format($$select public.set_closed_days(%L, null, %L, '[{"day": "%s", "kind": "fiesta"}]', 0)$$, :A, :'d', :'d'),
                    'un motivo que no existe no', 'inválido');
select tests.throws(format($$select public.set_closed_days(%L, null, %L, '[{"day": "%s", "kind": "block"}]', 0)$$, :A, :'d', :'d'),
                    'un bloqueo de horas no es un día cerrado', 'inválido');
:as_super
select tests.ok(tests.closed(null) = format('%s:day_off', :'d'), 'si algo falla, no cambia nada');

-- Un bloqueo de varios días (cargado en Bloqueos) no se toca, y un barbero tiene los suyos
:as_owner_a
select public.create_schedule_block(:A, null, 'vacation', (:'d'::date + 2) + time '00:00', (:'d'::date + 3) + time '23:59', true, 'Varios días') as multi \gset
select public.set_closed_days(:A, :CARO, :'d', format('[{"day": "%s", "kind": "day_off"}]', :'d'::date + 1)::jsonb, 0);
select public.set_closed_days(:A, null, :'d', '[]'::jsonb, 0);
:as_super
select tests.ok(exists (select 1 from public.schedule_blocks where id = :'multi'), 'un bloqueo de varios días queda como estaba');
select tests.ok(tests.closed(null) = '' and tests.closed(:CARO) = format('%s:day_off', :'d'::date + 1),
                'vaciar el mes de la barbería no toca el día de Lucas');
:as_anon
select tests.ok((select count(*) > 0 from public.get_available_slots('lavalle', :SEMI, :SOFI, (:'d'::date + 1)::date)),
                'el día libre de Lucas no cierra a Mateo');

-- ---------------------------------------------------------------------
-- Días con turnos: se avisa cuántos y se confirma; nunca se cancelan
-- ---------------------------------------------------------------------
select (:'d'::date + 7) as d7 \gset
:as_cli1
select * from public.create_online_booking('lavalle', :SEMI, :SOFI, tests.at(:'d7', '14:00'), :pv, '11 5555-0001') \gset b_
:as_owner_a
select tests.ok(public.closed_days_appointments(:A, null, array[:'d7']::date[]) = 1, 'cuenta el turno del día que se cierra');
select tests.ok(public.closed_days_appointments(:A, :CARO, array[:'d7']::date[]) = 0, 'para Lucas, ese turno (de Mateo) no cuenta');
select tests.throws(format($$select public.set_closed_days(%L, null, %L, '[{"day": "%s"}]', 0)$$, :A, :'d7', :'d7'),
                    'sin confirmar los turnos no cierra', 'ahora hay 1');
:as_super
select tests.ok(not exists (select 1 from public.schedule_blocks where tenant_id = :A and professional_id is null and lower(period) = tests.at(:'d7', '00:00')),
                'y no guardó nada');
:as_owner_a
select public.set_closed_days(:A, null, :'d7', format('[{"day": "%s", "kind": "holiday"}]', :'d7')::jsonb, 1);
:as_super
select tests.ok((select status = 'pending_payment' from public.appointments where code = :'b_code'), 'confirmado, cierra el día y el turno sigue como estaba');
:as_owner_a
select tests.ok(public.closed_days_appointments(:A, null, array[:'d7']::date[]) = 0, 'un día ya cerrado no vuelve a avisar');
select public.set_closed_days(:A, null, :'d7', format('[{"day": "%s", "kind": "vacation"}]', :'d7')::jsonb, 0);
:as_super
select tests.ok(tests.closed(null) like format('%%%s:vacation%%', :'d7'), 'cambiar el motivo de un día ya cerrado no pide confirmar');

-- La pantalla busca los bloqueos del mes con este rango (como lo arma page.tsx)
:as_super
select tests.ok(exists (select 1 from public.schedule_blocks where tenant_id = :A and all_day
                 and period && format('[%s 00:00:00-12,%s 00:00:00+14)', date_trunc('month', :'d7'::date)::date,
                                      (date_trunc('month', :'d7'::date) + interval '1 month')::date)::tstzrange),
                'el rango del mes que usa la pantalla encuentra los días cerrados');

-- Barbería Prueba con lo suyo
:as_owner_b
select public.set_closed_days(:B, null, :'d', format('[{"day": "%s"}]', :'d')::jsonb, 0);
:as_super
select tests.ok((select count(*) = 1 from public.schedule_blocks where tenant_id = :B and all_day and lower(period) = tests.at(:'d', '00:00')),
                'otra barbería cierra sus días');
select tests.ok(tests.closed(null) like format('%%%s:vacation%%', :'d7'), 'sin tocar los de Lavalle');

\ir lib/finish.sql
