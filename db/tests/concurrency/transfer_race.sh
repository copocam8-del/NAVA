#!/usr/bin/env bash
# =====================================================================
# Test de concurrencia de las transferencias (Sprint 9): confirmaciones a la vez,
# confirmar contra rechazar y confirmar mientras llegan pagos de Mercado Pago.
# Lo llama scripts/test-db.sh con una base propia, migrada, con el seed y comprometida.
#   Uso: transfer_race.sh <base> <comando psql y sus argumentos (-h, -p, -U)…>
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
MANAGER=$(q -c "select id from auth.users where email = 'encargado@barberialavalle.test'")
SOFI=32000000-0000-4000-a000-000000000001
SEMI=31000000-0000-4000-a000-000000000001
PV=$(q -c "select policy_version from public.tenant_settings where tenant_id = '$A'")

# Lavalle recibe transferencias; una cuenta de Mercado Pago conectada para los pagos
q <<SQL >/dev/null
insert into public.transfer_accounts (tenant_id, holder_name, alias) values ('$A', 'Barbería Lavalle SRL', 'lavalle.carrera')
on conflict (tenant_id) do nothing;
update public.tenant_settings set transfer_enabled = true where tenant_id = '$A';
insert into public.payment_accounts (tenant_id, mp_user_id, site_id, live_mode, token_expires_at)
select '$A', 5151, 'MLA', false, now() + interval '180 days'
where not exists (select 1 from public.payment_accounts where tenant_id = '$A' and status = 'connected');
SQL
ACC=$(q -c "select id from public.payment_accounts where tenant_id = '$A' and status = 'connected'")
MPUSER=$(q -c "select mp_user_id from public.payment_accounts where id = '$ACC'")
CP=$(q -c "insert into public.client_profiles (tenant_id, full_name, phone, source)
           values ('$A', 'Cliente Carrera Transferencia', '11 5555-0000', 'staff') returning id" | head -1)

# Reserva esperando pago con una transferencia en verificación → "id_reserva id_pago"
mk() {  # $1 = días adelante
  local appt tp
  appt=$(q -c "insert into public.appointments (tenant_id, code, client_profile_id, professional_id, service_id, starts_at,
      ends_at, occupied_until, service_name, professional_name, duration_minutes, buffer_minutes, price_minor,
      price_is_from, currency, deposit_percent, deposit_minor, policy_version, cancellation_window_hours, status,
      deposit_status, hold_expires_at, source)
    values ('$A', app.generate_booking_code(), '$CP', '$SOFI', '$SEMI', date_trunc('hour', now()) + make_interval(days => $1),
      date_trunc('hour', now()) + make_interval(days => $1, mins => 60), date_trunc('hour', now()) + make_interval(days => $1, mins => 60),
      'Esmaltado semipermanente', 'Sofi', 60, 0, 1500000, false, 'ARS', 50, 750000, $PV, 24,
      'pending_payment', 'pending', date_trunc('hour', now()) + make_interval(days => $1), 'staff') returning id" | head -1)
  tp=$(q -c "insert into public.transfer_payments (tenant_id, appointment_id, client_profile_id, amount_minor, currency,
      account_snapshot, status, submitted_at)
    values ('$A', '$appt', '$CP', 750000, 'ARS', '{\"holder_name\": \"Barbería Lavalle SRL\", \"alias\": \"lavalle.carrera\"}',
      'verifying', now()) returning id" | head -1)
  echo "$appt $tp"
}

session() {  # $1 = archivo, $2 = usuaria, $3 = SQL
  "${PSQL[@]}" -d "$DB" -X -q -t -A >"$1" 2>&1 <<SQL
begin;
select set_config('request.jwt.claims', json_build_object('sub', '$2', 'role', 'authenticated', 'aal', 'aal2', 'amr', json_build_array(json_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint)))::text, true);
set local role authenticated;
select pg_advisory_xact_lock_shared(4949);
$3
commit;
SQL
}
mp_session() {  # $1 = archivo, $2 = link, $3 = id del pago
  "${PSQL[@]}" -d "$DB" -X -q -t -A >"$1" 2>&1 <<SQL
begin;
set local role service_role;
select pg_advisory_xact_lock_shared(4949);
select 'MP ' || coalesce(outcome, ignored_reason) from public.svc_mp_sync_payment('$ACC',
  jsonb_build_object('provider_payment_id', '$3', 'status', 'approved', 'amount_minor', 750000, 'refunded_minor', 0,
    'currency', 'ARS', 'external_reference', '$2', 'collector_id', $MPUSER, 'live_mode', false), 'webhook');
commit;
SQL
}
go() {
  q -c "select pg_advisory_lock(4949); select pg_sleep(3); select pg_advisory_unlock(4949);" >/dev/null &
  referee=$!
  sleep 0.7
}

fails=0
check() { if [ "$1" = "$2" ]; then echo "ok    $3"; else echo "FAIL  $3 (esperado $2, obtenido $1)"; fails=$((fails + 1)); fi; }

# --- 1) 20 confirmaciones a la vez de la misma transferencia ----------------------------
read -r T1 P1 <<<"$(mk 130)"
go
for i in $(seq 1 $N); do
  who=$OWNER; [ $((i % 2)) = 0 ] && who=$MANAGER
  session "$TMP/c.$i" "$who" "select 'OK ' || public.confirm_transfer('$A', '$P1', 750000);" &
done
wait
wait "$referee" 2>/dev/null
check "$(cat "$TMP"/c.* | grep -c '^OK confirmed' || true)" 1 "$N confirmaciones a la vez: una sola"
check "$(grep -L -e '^OK confirmed' -e 'ya la confirmó' "$TMP"/c.* | wc -l)" 0 "las demás reciben «ya la confirmó otra persona»"
check "$(q -c "select count(*) from public.cash_movements where transfer_payment_id = '$P1'")" 1 "la seña entra una sola vez al libro"
check "$(q -c "select status || '/' || deposit_status from public.appointments where id = '$T1'")" "confirmed/paid" "la reserva queda confirmada"

# --- 2) 10 confirmar y 10 rechazar a la vez ----------------------------------------------
read -r T2 P2 <<<"$(mk 131)"
go
for i in $(seq 1 $N); do
  if [ $((i % 2)) = 0 ]; then
    session "$TMP/d.$i" "$OWNER" "select 'OK ' || public.confirm_transfer('$A', '$P2', 750000);" &
  else
    session "$TMP/d.$i" "$MANAGER" "select public.reject_transfer('$A', '$P2', 'not_received', null); select 'OK rejected';" &
  fi
done
wait
wait "$referee" 2>/dev/null
decided=$(cat "$TMP"/d.* | grep -c '^OK ' || true)
check "$decided" 1 "confirmar contra rechazar: gana una sola decisión"
state=$(q -c "select t.status || '/' || a.status || '/' || (select count(*) from public.cash_movements m where m.transfer_payment_id = t.id)
              from public.transfer_payments t join public.appointments a on a.id = t.appointment_id where t.id = '$P2'")
case "$state" in
  "confirmed/confirmed/1"|"rejected/cancelled/0") echo "ok    estado coherente ($state)" ;;
  *) echo "FAIL  estado incoherente ($state)"; fails=$((fails + 1)) ;;
esac

# --- 3) Confirmar mientras llegan 10 pagos de Mercado Pago de la misma reserva -----------
read -r T3 P3 <<<"$(mk 132)"
I3=$(q -c "insert into public.payment_intents (tenant_id, appointment_id, account_id, amount_minor, currency, expires_at)
           values ('$A', '$T3', '$ACC', 750000, 'ARS', now() + interval '2 hours') returning id" | head -1)
go
session "$TMP/m.confirm" "$OWNER" "select 'OK ' || public.confirm_transfer('$A', '$P3', 750000);" &
for i in $(seq 1 10); do
  mp_session "$TMP/m.$i" "$I3" "95$(printf %04d "$i")" &
done
wait
wait "$referee" 2>/dev/null
check "$(grep -c '^OK confirmed' "$TMP/m.confirm" || true)" 1 "la transferencia se confirma"
check "$(cat "$TMP"/m.[0-9]* | grep -c '^MP refund_pending' || true)" 10 "los 10 pagos de Mercado Pago quedan para devolver (duplicados)"
check "$(q -c "select count(*) from public.payments where appointment_id = '$T3' and outcome in ('applied', 'late_confirmed')")" 0 \
  "ningún pago de Mercado Pago confirma la reserva"
check "$(q -c "select count(*) from public.cash_movements where appointment_id = '$T3' and kind = 'deposit_transfer'")" 1 \
  "una sola seña por transferencia en el libro"

if [ "$fails" -gt 0 ]; then
  echo "concurrencia de transferencias: $fails fallidos"
  exit 1
fi
