#!/usr/bin/env bash
# =====================================================================
# Test de concurrencia de la caja (Sprint 8): aperturas, salidas de efectivo, cobros
# del mismo turno y cobros mientras se cierra, todo a la vez.
# Lo llama scripts/test-db.sh con una base propia, migrada, con el seed y comprometida.
#   Uso: cash_race.sh <base> <comando psql y sus argumentos (-h, -p, -U)…>
#
# Sincronización igual que booking_race.sh: un árbitro retiene un candado y todas
# las sesiones arrancan a la vez cuando lo suelta.
# =====================================================================
set -uo pipefail
DB="$1"
shift
PSQL=("$@")
N=20
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
q() { "${PSQL[@]}" -d "$DB" -X -q -t -A -v ON_ERROR_STOP=1 "$@"; }

A=10000000-0000-4000-a000-000000000001
OWNER=$(q -c "select id from auth.users where email = 'dueno@barberialavalle.test'")
CAT_RETIRO=$(q -c "select id from public.cash_categories where tenant_id = '$A' and kind = 'withdrawal' and name like 'Retiro de la due%'")

session() {  # $1 = archivo de salida, $2 = SQL a correr como el dueño
  "${PSQL[@]}" -d "$DB" -X -q -t -A >"$1" 2>&1 <<SQL
begin;
select set_config('request.jwt.claims', json_build_object('sub', '$OWNER', 'role', 'authenticated', 'aal', 'aal2', 'amr', json_build_array(json_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint)))::text, true);
set local role authenticated;
select pg_advisory_xact_lock_shared(4848);
$2
commit;
SQL
}
go() {  # arranca el árbitro
  q -c "select pg_advisory_lock(4848); select pg_sleep(3); select pg_advisory_unlock(4848);" >/dev/null &
  referee=$!
  sleep 0.7
}

fails=0
check() { if [ "$1" = "$2" ]; then echo "ok    $3"; else echo "FAIL  $3 (esperado $2, obtenido $1)"; fails=$((fails + 1)); fi; }

# --- 1) 20 aperturas a la vez ------------------------------------------------------
go
for i in $(seq 1 $N); do
  session "$TMP/o.$i" "select 'ABIERTA ' || public.open_cash_session('$A', 1000000, null);" &
done
wait
wait "$referee" 2>/dev/null
opened=$(cat "$TMP"/o.* | grep -c '^ABIERTA ' || true)
check "$opened" 1 "$N aperturas a la vez: una sola caja"
sessions=$(q -c "select count(*) from public.cash_sessions where tenant_id = '$A' and status = 'open'")
check "$sessions" 1 "una sola caja abierta en la base"
bad=$(grep -L -e '^ABIERTA ' -e 'ya está abierta' "$TMP"/o.* | wc -l)
check "$bad" 0 "las demás reciben «La caja ya está abierta»"

# --- 2) 20 retiros de $ 1.000 a la vez con $ 10.000 en la caja ------------------------
go
for i in $(seq 1 $N); do
  session "$TMP/w.$i" "select 'RETIRO ' || public.record_cash_movement('$A', 'withdrawal', '$CAT_RETIRO', 'cash', 100000, null, null);" &
done
wait
wait "$referee" 2>/dev/null
done_w=$(cat "$TMP"/w.* | grep -c '^RETIRO ' || true)
check "$done_w" 10 "$N retiros de \$ 1.000 a la vez con \$ 10.000: pasan 10"
cash=$(q -c "select app.session_cash_expected(id) from public.cash_sessions where tenant_id = '$A' and status = 'open'")
check "$cash" 0 "el efectivo esperado nunca queda negativo"

# Turnos de prueba: confirmados, precio $ 15.000, seña $ 7.500 cobrada → saldo $ 7.500
SOFI=32000000-0000-4000-a000-000000000001
SEMI=31000000-0000-4000-a000-000000000001
PV=$(q -c "select policy_version from public.tenant_settings where tenant_id = '$A'")
CP=$(q -c "insert into public.client_profiles (tenant_id, full_name, phone, source)
           values ('$A', 'Cliente Carrera Caja', '11 5555-0000', 'staff') returning id" | head -1)
appt() {  # $1 = días adelante → id del turno
  q -c "insert into public.appointments (tenant_id, code, client_profile_id, professional_id, service_id, starts_at,
      ends_at, occupied_until, service_name, professional_name, duration_minutes, buffer_minutes, price_minor,
      price_is_from, currency, deposit_percent, deposit_minor, policy_version, cancellation_window_hours, status,
      deposit_status, source)
    values ('$A', app.generate_booking_code(), '$CP', '$SOFI', '$SEMI', date_trunc('hour', now()) + make_interval(days => $1),
      date_trunc('hour', now()) + make_interval(days => $1, mins => 60), date_trunc('hour', now()) + make_interval(days => $1, mins => 60),
      'Esmaltado semipermanente', 'Sofi', 60, 0, 1500000, false, 'ARS', 50, 750000, $PV, 24,
      'confirmed', 'paid_offline', 'staff') returning id" | head -1
}

# --- 3) 20 cobros a la vez del mismo saldo -------------------------------------------
T=$(appt 30)
go
for i in $(seq 1 $N); do
  session "$TMP/c.$i" "select 'COBRO ' || public.charge_appointment('$A', '$T', '[{\"method\": \"cash\", \"amount_minor\": 750000}]', null, 750000)::text;" &
done
wait
wait "$referee" 2>/dev/null
charged=$(cat "$TMP"/c.* | grep -c '^COBRO ' || true)
check "$charged" 1 "$N cobros a la vez del mismo turno: uno solo"
total=$(q -c "select coalesce(sum(amount_minor), 0) from public.cash_movements where appointment_id = '$T'")
check "$total" 750000 "el libro tiene un solo cobro de \$ 7.500"
bad=$(grep -L -e '^COBRO ' -e 'Alguien cobró' -e 'supera el saldo' "$TMP"/c.* | wc -l)
check "$bad" 0 "los demás reciben «Alguien cobró este turno recién»"

# --- 4) El mismo saldo a favor en 20 cobros a la vez (turnos distintos) ---------------
q -c "insert into public.client_credit_entries (tenant_id, client_profile_id, kind, amount_minor, currency, expires_at, reason)
      values ('$A', '$CP', 'manual_credit', 750000, 'ARS', now() + interval '90 days', 'Saldo para la carrera')" >/dev/null
for i in $(seq 1 $N); do echo "$(appt $((40 + i)))" > "$TMP/t.$i"; done
go
for i in $(seq 1 $N); do
  session "$TMP/k.$i" "select 'COBRO ' || public.charge_appointment('$A', '$(cat "$TMP/t.$i")', '[{\"method\": \"client_credit\", \"amount_minor\": 750000}]', null, 750000)::text;" &
done
wait
wait "$referee" 2>/dev/null
charged=$(cat "$TMP"/k.* | grep -c '^COBRO ' || true)
check "$charged" 1 "$N cobros a la vez con el mismo saldo a favor: uno solo"
used=$(q -c "select -coalesce(sum(amount_minor), 0) from public.client_credit_entries where client_profile_id = '$CP' and kind = 'used_in_payment'")
check "$used" 750000 "el saldo se usa una sola vez"

# --- 5) Cobros mientras se cierra la caja ----------------------------------------------
for i in $(seq 1 10); do echo "$(appt $((70 + i)))" > "$TMP/u.$i"; done
SID=$(q -c "select id from public.cash_sessions where tenant_id = '$A' and status = 'open'")
go
for i in $(seq 1 10); do
  session "$TMP/p.$i" "select 'COBRO ' || public.charge_appointment('$A', '$(cat "$TMP/u.$i")', '[{\"method\": \"cash\", \"amount_minor\": 750000}]', null, 750000)::text;" &
done
session "$TMP/close" "select 'CERRADA ' || public.close_cash_session('$A', '{\"cash\": 0}', 0, 'carrera de cierre');" &
wait
wait "$referee" 2>/dev/null
closed=$(grep -c '^CERRADA ' "$TMP/close" || true)
check "$closed" 1 "la caja se cierra"
late=$(q -c "select count(*) from public.cash_movements m join public.cash_sessions s on s.id = m.session_id
             where s.id = '$SID' and m.kind = 'appointment_payment' and m.created_at > s.closed_at")
check "$late" 0 "ningún cobro entra en la caja después del cierre"
snap=$(q -c "select (select expected_minor from public.cash_session_counts where session_id = '$SID' and method = 'cash')
              = s.opening_cash_minor + coalesce((select sum(m.amount_minor) from public.cash_movements m
                  where m.session_id = s.id and m.method = 'cash' and m.kind <> 'cash_difference'
                    and m.created_at <= s.closed_at
                    and not exists (select 1 from public.cash_categories c where c.id = m.category_id and c.system_key is not null)), 0)
             from public.cash_sessions s where s.id = '$SID'")
check "$snap" t "la foto del cierre incluye exactamente los cobros que entraron antes"
rejected=$(grep -l -e 'Abrí la caja' "$TMP"/p.* 2>/dev/null | wc -l)
paid=$(cat "$TMP"/p.* | grep -c '^COBRO ' || true)
check "$((paid + rejected))" 10 "cada cobro entró antes del cierre o se rechazó con «Abrí la caja»"

if [ "$fails" -gt 0 ]; then
  echo "concurrencia de la caja: $fails fallidos"
  exit 1
fi
