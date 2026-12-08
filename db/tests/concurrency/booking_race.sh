#!/usr/bin/env bash
# =====================================================================
# Test de concurrencia: muchos clientes intentan el MISMO horario a la vez.
# Lo llama scripts/test-db.sh con una base propia ya migrada y con el seed,
# COMPROMETIDA (no dentro de una transacción que se descarta).
#   Uso: booking_race.sh <base> <comando psql y sus argumentos (-h, -p, -U)…>
#
# Sincronización: una sesión "árbitro" toma un candado exclusivo; cada cliente
# espera el candado compartido y, cuando el árbitro lo suelta, todas reservan a
# la vez. La base (restricción de exclusión) tiene que dejar pasar exactamente una
# por barbero.
# =====================================================================
set -uo pipefail
DB="$1"
shift
PSQL=("$@")
N=20
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
q() { "${PSQL[@]}" -d "$DB" -X -q -t -A -v ON_ERROR_STOP=1 "$@"; }

SOFI=32000000-0000-4000-a000-000000000001
SEMI=31000000-0000-4000-a000-000000000001

# Lunes entre 8 y 14 días adelante, en hora de Buenos Aires
D=$(q -c "select (current_date + 8 + ((8 - extract(isodow from current_date + 8)::int) % 7))::date")
PV=$(q -c "select policy_version from public.tenant_settings where tenant_id = '10000000-0000-4000-a000-000000000001'")

# Clientes de prueba (comprometidas)
q -c "insert into auth.users (email, email_confirmed_at)
      select 'carrera' || case when i < 10 then '0' || i else i::text end || '@gmail.test', now() from generate_series(1, 9 * $N) i" >/dev/null

race() {  # $1 = nombre, $2 = barbero ('null' o uuid), $3 = hora local, $4 = primer cliente, $5 = día (opcional)
  local name="$1" pro="$2" time="$3" first="$4" day="${5:-$D}"
  local pro_sql; [ "$pro" = "null" ] && pro_sql="null" || pro_sql="'$pro'"
  # Árbitro: retiene el candado 3 segundos mientras arrancan todas
  q -c "select pg_advisory_lock(4242); select pg_sleep(3); select pg_advisory_unlock(4242);" >/dev/null &
  local referee=$!
  sleep 0.7
  for i in $(seq "$first" $((first + N - 1))); do
    email="carrera$(printf %02d "$i")@gmail.test"
    (
      "${PSQL[@]}" -d "$DB" -X -q -t -A >"$TMP/$name.$i" 2>&1 <<SQL
begin;
select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated', 'aal', 'aal2', 'amr', json_build_array(json_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint)))::text, true)
  from auth.users where email = '$email';
set local role authenticated;
select pg_advisory_xact_lock_shared(4242);
select 'RESERVO ' || code from public.create_online_booking('lavalle', '$SEMI', $pro_sql,
  ('$day'::date + time '$time') at time zone 'America/Argentina/Buenos_Aires', $PV, '11 5555-0000');
commit;
SQL
    ) &
  done
  wait
  wait "$referee" 2>/dev/null
  local wins; wins=$(cat "$TMP/$name".* | grep -c '^RESERVO ' || true)
  local lost; lost=$(cat "$TMP/$name".* | grep -c 'se acaba de ocupar\|no está disponible' || true)
  local raced; raced=$(cat "$TMP/$name".* | grep -c 'se acaba de ocupar' || true)
  echo "info  $name: $raced perdieron contra la restricción de la base en el mismo instante (el resto, en el chequeo previo)" >&2
  # Diagnóstico: si alguna sesión no terminó con un resultado conocido, mostrar qué devolvió.
  if [ $((wins + lost)) -ne "$N" ]; then
    echo "info  $name: $((N - wins - lost)) sesiones sin resultado conocido; lo que devolvieron:" >&2
    for f in "$TMP/$name".*; do
      grep -q -e '^RESERVO ' -e 'se acaba de ocupar' -e 'no está disponible' "$f" || { echo "----- $(basename "$f") ($(wc -c <"$f") bytes)"; head -c 600 "$f"; echo; } >&2
    done
  fi
  echo "$wins $lost"
}

fails=0
check() { if [ "$1" = "$2" ]; then echo "ok    $3"; else echo "FAIL  $3 (esperado $2, obtenido $1)"; fails=$((fails + 1)); fi; }

read -r w1 l1 <<< "$(race sofi "$SOFI" "14:00" 1)"
check "$w1" 1 "$N clientes a la vez por Mateo el lunes 14:00: exactamente 1 reserva"
check "$l1" $((N - 1)) "las otras $((N - 1)) reciben «se acaba de ocupar» o «no está disponible»"
n1=$(q -c "select count(*) from public.appointments where professional_id = '$SOFI'
           and status in ('pending_payment', 'confirmed')
           and starts_at = ('$D'::date + time '14:00') at time zone 'America/Argentina/Buenos_Aires'")
check "$n1" 1 "en la base queda una sola reserva activa en ese horario"

read -r w2 l2 <<< "$(race cualquiera null "16:00" $((N + 1)))"
check "$w2" 2 "$N clientes a la vez con «cualquiera» el lunes 16:00 (Mateo y Lucas libres): exactamente 2 reservas"
n2=$(q -c "select count(distinct professional_id) || '/' || count(*) from public.appointments
           where status in ('pending_payment', 'confirmed')
             and starts_at = ('$D'::date + time '16:00') at time zone 'America/Argentina/Buenos_Aires'")
check "$n2" "2/2" "una para cada barbero, ninguna superpuesta"

# Seña por servicio: un servicio SIN seña confirma al reservar (sin espera de pago). La restricción de la
# base sigue siendo la única garantía: de N a la vez por Mateo, una sola queda.
q -c "update public.services set requires_deposit = false where id = '$SEMI'" >/dev/null
read -r w3 l3 <<< "$(race sin_sena "$SOFI" "18:00" $((2 * N + 1)))"
check "$w3" 1 "$N clientes a la vez por Mateo el lunes 18:00 en un servicio sin seña: exactamente 1 reserva"
check "$l3" $((N - 1)) "sin seña: las otras $((N - 1)) reciben «se acaba de ocupar» o «no está disponible»"
n3=$(q -c "select count(*) || '/' || count(*) filter (where status = 'confirmed' and deposit_status = 'not_required'
                                                  and not requires_deposit and deposit_minor = 0 and hold_expires_at is null)
           from public.appointments where professional_id = '$SOFI' and status in ('pending_payment', 'confirmed')
             and starts_at = ('$D'::date + time '18:00') at time zone 'America/Argentina/Buenos_Aires'")
check "$n3" "1/1" "sin seña: la única reserva queda confirmada al instante, sin seña y sin bloqueo temporal"
q -c "update public.services set requires_deposit = true where id = '$SEMI'" >/dev/null

# Turnos simultáneos: Mateo atiende 2 a la vez. 20 reservas a la vez el martes a las 14: quedan
# exactamente 2, una en cada lugar (la exclusión por lugar es la garantía).
D2=$(q -c "select ('$D'::date + 1)::date")
q -c "update public.professionals set max_parallel = 2 where id = '$SOFI'" >/dev/null
read -r w4 l4 <<< "$(race capacidad2 "$SOFI" "14:00" $((3 * N + 1)) "$D2")"
check "$w4" 2 "$N clientes a la vez por Mateo (capacidad 2) el martes 14:00: exactamente 2 reservas"
check "$l4" $((N - 2)) "capacidad 2: las otras $((N - 2)) reciben «se acaba de ocupar» o «no está disponible»"
n4=$(q -c "select count(*) || '/' || string_agg(lane::text, ',' order by lane) from public.appointments
           where professional_id = '$SOFI' and status in ('pending_payment', 'confirmed')
             and starts_at = ('$D2'::date + time '14:00') at time zone 'America/Argentina/Buenos_Aires'")
check "$n4" "2/0,1" "capacidad 2: una en el lugar 0 y otra en el lugar 1"

# Horarios fijos (20261201000400): la barbería ofrece solo el miércoles a las 11. Con Mateo en
# capacidad 2, de 20 a la vez quedan exactamente 2; la hora no fija no se puede reservar.
D3=$(q -c "select ('$D'::date + 2)::date")
q -c "insert into public.fixed_start_times (tenant_id, weekday, start_minute)
      values ('10000000-0000-4000-a000-000000000001', 3, 660);
      update public.tenant_settings set slot_mode = 'fixed' where tenant_id = '10000000-0000-4000-a000-000000000001'" >/dev/null
read -r w5 l5 <<< "$(race fijos "$SOFI" "11:00" $((4 * N + 1)) "$D3")"
check "$w5" 2 "horarios fijos: $N clientes a la vez por Mateo (capacidad 2) el miércoles 11:00: exactamente 2 reservas"
check "$l5" $((N - 2)) "horarios fijos: las otras $((N - 2)) reciben «se acaba de ocupar» o «no está disponible»"
read -r w6 l6 <<< "$(race fijos_fuera "$SOFI" "15:00" $((5 * N + 1)) "$D3")"
check "$w6" 0 "horarios fijos: a una hora que no es fija (15:00, dentro del horario de Mateo) no reserva nadie"
q -c "update public.tenant_settings set slot_mode = 'interval' where tenant_id = '10000000-0000-4000-a000-000000000001';
      delete from public.fixed_start_times where tenant_id = '10000000-0000-4000-a000-000000000001'" >/dev/null

# Recargos (20261201000500): jueves desde las 16, 15 %. 20 a la vez por Mateo (capacidad 2) a las 16
# mientras el dueño archiva otro recargo: entran 2 y la foto de cada una es coherente.
D4=$(q -c "select ('$D'::date + 3)::date")
q -c "insert into public.surcharges (tenant_id, percent, weekdays, start_minute, end_minute)
      values ('10000000-0000-4000-a000-000000000001', 15, '{4}', 960, 1440),
             ('10000000-0000-4000-a000-000000000001', 5, '{4}', 900, 1440)" >/dev/null
( sleep 3; q -c "update public.surcharges set archived_at = now() where percent = 5" >/dev/null ) &
read -r w7 l7 <<< "$(race recargo "$SOFI" "16:00" $((6 * N + 1)) "$D4")"
wait
check "$w7" 2 "recargos: $N clientes a la vez por Mateo (capacidad 2) el jueves 16:00: exactamente 2 reservas"
n7=$(q -c "select count(*) filter (where surcharge_percent = 15 and price_minor = base_price_minor + surcharge_minor
                                      and surcharge_minor = round(base_price_minor * 15 / 10000.0) * 100
                                      and deposit_minor = ceil(price_minor * deposit_percent / 10000.0) * 100)
           from public.appointments where professional_id = '$SOFI' and status in ('pending_payment', 'confirmed')
             and starts_at = ('$D4'::date + time '16:00') at time zone 'America/Argentina/Buenos_Aires'")
check "$n7" 2 "recargos: las dos llevan el 15 % (el mayor), total = base + recargo y la seña sobre el total"
bad=$(q -c "select count(*) from public.appointments where requires_deposit
            and deposit_minor <> ceil((price_minor - surcharge_due_in_studio_minor) * deposit_percent / 10000.0) * 100")
check "$bad" 0 "control final: en toda la base, la seña sale del total (con el recargo)"

# Recargo al reprogramar («cobrarlo en la barbería»): 8 clientes con turno confirmado el miércoles pasan a la
# vez al jueves 17:30 (15 %). Mateo atiende 2 a la vez: entran 2, cada una con el recargo que vio a pagar
# en la barbería; las demás no cambian nada.
q -c "update public.tenant_settings set reschedule_surcharge = 'in_studio' where tenant_id = '10000000-0000-4000-a000-000000000001';
      update public.services set requires_deposit = false where id = '$SEMI'" >/dev/null
D5=$(q -c "select ('$D'::date + 2)::date")
for k in $(seq 0 7); do
  email="carrera$((7 * N + 1 + k))@gmail.test"
  t=$(q -c "select to_char(time '14:00' + make_interval(mins => 75 * ($k / 2)), 'HH24:MI')")
  "${PSQL[@]}" -d "$DB" -X -q -t -A >/dev/null 2>&1 <<SQL
begin;
select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated', 'aal', 'aal2', 'amr', json_build_array(json_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint)))::text, true)
  from auth.users where email = '$email';
set local role authenticated;
select code from public.create_online_booking('lavalle', '$SEMI', '$SOFI', ('$D5'::date + time '$t') at time zone 'America/Argentina/Buenos_Aires', $PV, '11 5555-0000');
commit;
SQL
done
ready=$(q -c "select count(*) from public.appointments a join public.client_profiles c on c.id = a.client_profile_id
              join auth.users u on u.id = c.user_id where u.email like 'carrera%' and a.status = 'confirmed'
                and (a.starts_at at time zone 'America/Argentina/Buenos_Aires')::date = '$D5'")
check "$ready" 8 "reprogramar con recargo: 8 turnos confirmados para cambiar"
q -c "select pg_advisory_lock(4343); select pg_sleep(3); select pg_advisory_unlock(4343);" >/dev/null &
referee=$!
sleep 0.7
for k in $(seq 0 7); do
  email="carrera$((7 * N + 1 + k))@gmail.test"
  (
    "${PSQL[@]}" -d "$DB" -X -q -t -A >"$TMP/rs.$k" 2>&1 <<SQL
begin;
select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated', 'aal', 'aal2', 'amr', json_build_array(json_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint)))::text, true)
  from auth.users where email = '$email';
set local role authenticated;
select (select a.code from public.appointments a where a.client_profile_id = (select id from public.client_profiles where user_id = auth.uid()) and a.status = 'confirmed' limit 1) as code \gset
select due_minor as due from public.get_my_reschedule_surcharge('lavalle', :'code', ('$D4'::date + time '17:30') at time zone 'America/Argentina/Buenos_Aires') \gset
select pg_advisory_xact_lock_shared(4343);
select 'CAMBIO ' || code from public.reschedule_my_booking('lavalle', :'code', '$SOFI', ('$D4'::date + time '17:30') at time zone 'America/Argentina/Buenos_Aires', 'none', :due);
commit;
SQL
  ) &
done
wait
wait "$referee" 2>/dev/null
w8=$(cat "$TMP"/rs.* | grep -c '^CAMBIO ' || true)
check "$w8" 2 "reprogramar con recargo: 8 a la vez al jueves 17:30 (capacidad 2): cambian exactamente 2"
n8=$(q -c "select count(*) filter (where surcharge_percent = 15 and surcharge_due_in_studio_minor = surcharge_minor and surcharge_minor > 0
                                      and price_minor = base_price_minor + surcharge_minor and deposit_minor = 0)
           from public.appointments where professional_id = '$SOFI' and status = 'confirmed' and rescheduled_from is not null
             and starts_at = ('$D4'::date + time '17:30') at time zone 'America/Argentina/Buenos_Aires'")
check "$n8" 2 "reprogramar con recargo: las dos llevan el 15 % a pagar en la barbería"
left=$(q -c "select count(*) from public.appointments where status = 'confirmed' and rescheduled_from is null
               and (starts_at at time zone 'America/Argentina/Buenos_Aires')::date = '$D5' and professional_id = '$SOFI'")
check "$left" 6 "reprogramar con recargo: las otras 6 siguen en su turno"
q -c "update public.tenant_settings set reschedule_surcharge = 'none' where tenant_id = '10000000-0000-4000-a000-000000000001';
      update public.services set requires_deposit = true where id = '$SEMI'" >/dev/null
q -c "delete from public.surcharges where tenant_id = '10000000-0000-4000-a000-000000000001'" >/dev/null

# Turnos sin barbero + máximo de turnos por horario (20261201000700): máximo 2 en la barbería. 20 a la
# vez el viernes 15:00, mezclando «cualquiera» (sin barbero), Mateo (atiende 2 a la vez) y Lucas:
# quedan exactamente 2 en total, aunque entre las dos barberos entrarían 3.
q -c "update public.tenant_settings set max_concurrent = 2, unassigned_enabled = true where tenant_id = '10000000-0000-4000-a000-000000000001'" >/dev/null
D6=$(q -c "select ('$D'::date + 4)::date")
CARO=32000000-0000-4000-a000-000000000002
q -c "select pg_advisory_lock(4444); select pg_sleep(3); select pg_advisory_unlock(4444);" >/dev/null &
referee=$!
sleep 0.7
for k in $(seq 0 $((N - 1))); do
  email="carrera$((8 * N + 1 + k))@gmail.test"
  case $((k % 4)) in 0|2) pro_sql="null" ;; 1) pro_sql="'$SOFI'" ;; *) pro_sql="'$CARO'" ;; esac
  (
    "${PSQL[@]}" -d "$DB" -X -q -t -A >"$TMP/cap.$k" 2>&1 <<SQL
begin;
select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated', 'aal', 'aal2', 'amr', json_build_array(json_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint)))::text, true)
  from auth.users where email = '$email';
set local role authenticated;
select pg_advisory_xact_lock_shared(4444);
select 'RESERVO ' || code from public.create_online_booking('lavalle', '$SEMI', $pro_sql,
  ('$D6'::date + time '15:00') at time zone 'America/Argentina/Buenos_Aires', $PV, '11 5555-0000');
commit;
SQL
  ) &
done
wait
wait "$referee" 2>/dev/null
w9=$(cat "$TMP"/cap.* | grep -c '^RESERVO ' || true)
l9=$(cat "$TMP"/cap.* | grep -c 'completo\|se acaba de ocupar\|no está disponible' || true)
check "$w9" 2 "máximo 2 por horario: $N a la vez (cualquiera, Mateo y Lucas) el viernes 15:00: quedan exactamente 2"
check "$l9" $((N - 2)) "máximo 2 por horario: las otras $((N - 2)) reciben «completo», «se acaba de ocupar» o «no está disponible»"
n9=$(q -c "select count(*) from public.appointments where tenant_id = '10000000-0000-4000-a000-000000000001'
             and (status = 'confirmed' or (status = 'pending_payment' and hold_expires_at > now()))
             and occupied && tstzrange(('$D6'::date + time '15:00') at time zone 'America/Argentina/Buenos_Aires',
                                       ('$D6'::date + time '15:01') at time zone 'America/Argentina/Buenos_Aires')")
check "$n9" 2 "máximo 2 por horario: en la base hay exactamente 2 turnos activos a esa hora"
q -c "update public.tenant_settings set max_concurrent = null, unassigned_enabled = false where tenant_id = '10000000-0000-4000-a000-000000000001'" >/dev/null

total=$(q -c "select count(*) from public.appointments a1 join public.appointments a2
              on a1.id < a2.id and a1.professional_id = a2.professional_id and a1.lane = a2.lane and a1.occupied && a2.occupied
              where a1.status in ('pending_payment', 'confirmed') and a2.status in ('pending_payment', 'confirmed')")
check "$total" 0 "control final: ninguna reserva activa superpuesta en el mismo lugar en toda la base"

if [ "$fails" -gt 0 ]; then
  echo "concurrencia: $fails fallidos"
  exit 1
fi
echo "concurrencia: todo ok"
