-- =====================================================================
-- Comisiones por profesional (20261201000100). Solo reporte: no toca la caja.
--   * El % lo carga team.manage (auditado); lo ven team.manage, reports.read y la propia profesional.
--   * Foto del % al cerrar el turno como atendido; cambiar el % no altera lo pasado.
--   * Base: precio acordado + adicionales − descuentos de cada turno ATENDIDO.
--   * reports.read ve todo el estudio; la profesional, solo lo suyo; otro estudio, nada.
-- =====================================================================
\ir lib/setup.sql
\ir lib/sprint6.sql
\set as_recep 'reset role; do $x$ begin perform tests.login((select email from auth.users where id = ''00000000-0000-4000-a000-000000000008'')); end $x$; set local role authenticated;'

-- ---------------------------------------------------------------------
-- Cargar el %
-- ---------------------------------------------------------------------
:as_pro_a
select tests.throws(format('select public.set_professional_commission(%L, 50)', :SOFI), 'una profesional no carga su %', 'permiso');
:as_recep
select tests.throws(format('select public.set_professional_commission(%L, 50)', :SOFI), 'recepción (sin team.manage) no carga %', 'permiso');
:as_owner_b
select tests.throws(format('select public.set_professional_commission(%L, 50)', :SOFI), 'otro estudio no carga % en Fresas', 'permiso');
:as_owner_a
select tests.throws(format('select public.set_professional_commission(%L, 120)', :SOFI), 'más de 100 % no', 'de 0 a 100');
select tests.throws(format('select public.set_professional_commission(%L, 10.555)', :SOFI), 'más de dos decimales no', 'de 0 a 100');
select tests.throws(format('insert into public.professional_commissions (tenant_id, professional_id, commission_percent) values (%L, %L, 99)', :A, :SOFI),
                    'nadie escribe la tabla directo', 'permission denied');
select public.set_professional_commission(:SOFI, 40);
select public.set_professional_commission(:CARO, 25.5);
:as_super
select tests.ok((select commission_percent = 40 from public.professional_commissions where professional_id = :SOFI)
                and (select commission_percent = 25.5 from public.professional_commissions where professional_id = :CARO),
                'la dueña carga 40 % (Sofi) y 25,5 % (Caro)');
select tests.ok(exists (select 1 from public.audit_logs where action = 'professional.commission_changed' and entity_id = :SOFI
                        and (new_data ->> 'commission_percent')::numeric = 40), 'el cambio queda en la auditoría');

-- Quién ve los %
:as_pro_a
select tests.ok((select array_agg(professional_id) = array[:SOFI]::uuid[] from public.professional_commissions),
                'la profesional ve solo su %');
:as_recep
select tests.ok((select count(*) = 0 from public.professional_commissions), 'recepción no ve los %');
:as_owner_b
select tests.ok((select count(*) = 0 from public.professional_commissions), 'otro estudio no ve los % de Fresas');

-- ---------------------------------------------------------------------
-- Turnos atendidos: foto del %
-- ---------------------------------------------------------------------
:as_super
select tests.appt6(:'cp1', now() - interval '2 days') as s1 \gset
select tests.appt6(:'cp2', now() - interval '2 days', 'confirmed', 24, :CARO) as c1 \gset
select tests.appt6(:'cp2', now() - interval '3 days') as cancelled \gset
select tests.appt6(:'cp1', now() - interval '4 days') as noshow \gset
insert into public.appointment_price_adjustments (tenant_id, appointment_id, kind, amount_minor, description) values
  (:A, :'s1', 'extra', 200000, 'Diseño'), (:A, :'s1', 'discount', 50000, 'Promo');
:as_owner_a
select public.mark_attendance(:'s1', 'finished');
select public.mark_attendance(:'c1', 'finished');
select * from public.cancel_booking(:'cancelled', 'client', null, null, null, 'forfeited');
select public.mark_no_show(:'noshow');
:as_super
select tests.ok((select commission_percent = 40 from public.appointment_commissions where appointment_id = :'s1'),
                'al atenderse queda la foto del % (40)');
select tests.ok(not exists (select 1 from public.appointment_commissions where appointment_id in (:'cancelled', :'noshow')),
                'cancelados y faltas no tienen comisión');
select tests.throws(format('update public.appointment_commissions set commission_percent = 1 where appointment_id = %L', :'s1'),
                    'la foto no se modifica', 'solo agregado');
select tests.throws(format('delete from public.appointment_commissions where appointment_id = %L', :'s1'),
                    'la foto no se borra', 'solo agregado');

-- Cambiar el % no altera lo pasado; lo próximo usa el nuevo
:as_owner_a
select public.set_professional_commission(:SOFI, 10);
:as_super
select tests.appt6(:'cp1', now() - interval '1 day') as s2 \gset
:as_owner_a
select public.mark_attendance(:'s2', 'finished');
:as_super
select tests.ok((select commission_percent = 40 from public.appointment_commissions where appointment_id = :'s1')
                and (select commission_percent = 10 from public.appointment_commissions where appointment_id = :'s2'),
                'cambiar el % no toca lo pasado (40) y lo nuevo usa el nuevo (10)');

-- Corregir una falta (vino) también la cierra como atendida, con el % de ese momento
:as_owner_a
select public.correct_no_show(:'noshow', 'Vino, se marcó mal');
:as_super
select tests.ok((select commission_percent = 10 from public.appointment_commissions where appointment_id = :'noshow'),
                'falta corregida: queda atendida con la foto del %');

-- ---------------------------------------------------------------------
-- Reporte
-- ---------------------------------------------------------------------
select (now() at time zone 'America/Argentina/Buenos_Aires')::date - 10 as d_from \gset
select (now() at time zone 'America/Argentina/Buenos_Aires')::date as d_to \gset
:as_owner_a
select tests.ok((select base_minor = 1650000 and commission_percent = 40 and commission_minor = 660000
                        and extras_minor = 200000 and discounts_minor = 50000
                 from public.commission_report(:A, :'d_from', :'d_to') where appointment_id = :'s1'),
                'base = 15.000 + 2.000 − 500 = 16.500; 40 % = 6.600');
select tests.ok((select commission_minor = 382500 from public.commission_report(:A, :'d_from', :'d_to') where appointment_id = :'c1'),
                'Caro: 25,5 % de 15.000 = 3.825');
select tests.ok((select count(*) = 4 from public.commission_report(:A, :'d_from', :'d_to')),
                'el reporte trae solo los 4 turnos atendidos');
select tests.ok((select count(*) = 3 from public.commission_report(:A, :'d_from', :'d_to', :SOFI)), 'filtrado por profesional');
select tests.throws(format('select * from public.commission_report(%L, %L, %L)', :A, '2025-01-01', :'d_to'),
                    'período de más de un año no', 'hasta un año');
select tests.ok(not exists (select 1 from public.cash_movements where appointment_id in (:'s1', :'c1', :'s2')),
                'las comisiones no mueven plata (la caja no tiene nada de estos turnos)');

:as_pro_a
select tests.ok((select bool_and(professional_id = :SOFI) and count(*) = 3 from public.commission_report(:A, :'d_from', :'d_to')),
                'la profesional ve solo sus turnos');
select tests.throws(format('select * from public.commission_report(%L, %L, %L, %L)', :A, :'d_from', :'d_to', :CARO),
                    'la profesional no ve las de otra', 'Solo podés ver tus comisiones');
select tests.ok((select count(*) = 3 from public.appointment_commissions), 'la profesional lee solo sus fotos');
:as_recep
select tests.throws(format('select * from public.commission_report(%L, %L, %L)', :A, :'d_from', :'d_to'),
                    'recepción (sin reports.read ni profesional) no ve el reporte', 'permiso');
select tests.ok((select count(*) = 0 from public.appointment_commissions), 'recepción no lee las fotos');
:as_owner_b
select tests.throws(format('select * from public.commission_report(%L, %L, %L)', :A, :'d_from', :'d_to'),
                    'otro estudio no ve el reporte de Fresas', 'permiso');
select tests.ok((select count(*) = 0 from public.appointment_commissions where tenant_id = :A), 'otro estudio no lee las fotos de Fresas');
:as_anon
select tests.throws(format('select * from public.commission_report(%L, %L, %L)', :A, :'d_from', :'d_to'),
                    'anon no ve el reporte', 'permission denied');

\ir lib/finish.sql
