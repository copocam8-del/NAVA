#!/usr/bin/env bash
# =====================================================================
# Concurrencia de la tarjeta de fidelidad (20261202000200): una clienta con UN premio disponible.
#   1) 20 sesiones de la dueña le cargan un turno a la vez (cada una en otro horario): un solo turno queda
#      sin seña con el premio reservado; los demás piden seña.
#   2) Mientras la dueña cancela ese turno (el premio vuelve), 10 sesiones más le cargan turnos: el premio
#      queda, a lo sumo, en un solo turno activo, y cada turno sin seña es el del premio.
# Lo llama scripts/test-db.sh con una base propia, migrada, con el seed y comprometida.
#   Uso: loyalty_race.sh <base> <comando psql y sus argumentos (-h, -p, -U)…>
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
SOFI=32000000-0000-4000-a000-000000000001
SEMI=31000000-0000-4000-a000-000000000001
OWNER=$(q -c "select id from auth.users where email = 'duena@fresasstudio.test'")
D=$(q -c "select (current_date + 15 + ((8 - extract(isodow from current_date + 15)::int) % 7))::date")
at() { echo "(('$D'::date + $1) + time '$2') at time zone 'America/Argentina/Buenos_Aires'"; }
hh() { printf '%02d:00' "$1"; }

fails=0
check() { if [ "$1" = "$2" ]; then echo "ok    $3"; else echo "FAIL  $3 (esperado $2, obtenido $1)"; fails=$((fails + 1)); fi; }

# Una clienta nueva, la tarjeta prendida (3 sellos) y 3 turnos atendidos (sin seña): un premio.
CP=$(q -c "insert into public.client_profiles (tenant_id, full_name, phone, source) values ('$A', 'Clienta Fidelidad', '11 5555-7777', 'staff') returning id")
q -c "update public.services set requires_deposit = false where id = '$SEMI';
      insert into public.loyalty_programs (tenant_id, enabled, stamps_required, reward_text) values ('$A', true, 3, 'Un esmaltado de regalo')
        on conflict (tenant_id) do update set enabled = true, stamps_required = 3, reward_text = 'Un esmaltado de regalo', stamp_months = null" >/dev/null
for i in 0 1 2; do
  id=$(q -c "select (app.create_appointment('$A', '$CP', '$SEMI', '$SOFI', $(at $i '08:00'), 'staff', true, null, null)).id")
  q -c "update public.appointments set status = 'completed', checked_in_at = now(), started_at = now(), finished_at = now(),
          deposit_outcome = 'none', closed_at = now() where id = '$id'" >/dev/null
done
q -c "update public.services set requires_deposit = true where id = '$SEMI'" >/dev/null
check "$(q -c "select rewards_available from app.loyalty_card('$A', '$CP')")" 1 "la clienta tiene un premio disponible"

session() { # $1 = archivo de salida, stdin = SQL de la dueña
  "${PSQL[@]}" -d "$DB" -X -q -t -A >"$1" 2>&1 <<SQL
begin;
select set_config('request.jwt.claims', json_build_object('sub', '$OWNER', 'role', 'authenticated', 'aal', 'aal2', 'amr', json_build_array(json_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint)))::text, true);
set local role authenticated;
select pg_advisory_xact_lock_shared(4949);
$(cat)
commit;
SQL
}
book() { echo "select 'TURNO ' || appointment_id from public.create_manual_booking('$A', '$CP', null, null, '$SEMI', '$SOFI', $(at "$1" "$2"), true, null);"; }

# 1) 20 turnos a la vez (días 3 y 4, de 0 a 9 h... cada uno en su hora)
q -c "select pg_advisory_lock(4949); select pg_sleep(3); select pg_advisory_unlock(4949);" >/dev/null &
referee=$!
sleep 0.7
for i in $(seq 1 $N); do
  day=$((3 + i % 2)); hour=$((i / 2 * 2 % 24))
  book "$day" "$(hh $hour)" | session "$TMP/b.$i" &
done
wait
wait "$referee" 2>/dev/null
booked=$(cat "$TMP"/b.* | grep -c '^TURNO ' || true)
check "$booked" "$N" "$N turnos cargados a la vez"
if [ "$booked" -ne "$N" ]; then for f in $(grep -L '^TURNO ' "$TMP"/b.*); do head -c 400 "$f" >&2; echo >&2; done; fi
check "$(q -c "select count(*) from public.appointments where client_profile_id = '$CP' and status = 'confirmed' and not requires_deposit")" 1 "un solo turno quedó sin seña"
check "$(q -c "select count(*) from public.loyalty_rewards where client_profile_id = '$CP' and status = 'reserved'")" 1 "el premio quedó reservado una sola vez"
check "$(q -c "select count(*) from public.loyalty_rewards r join public.appointments a on a.id = r.appointment_id
                where r.client_profile_id = '$CP' and not a.requires_deposit and a.status = 'confirmed'")" 1 "y es el del turno sin seña"
check "$(q -c "select count(*) from public.appointments where client_profile_id = '$CP' and status = 'pending_payment'")" $((N - 1)) "los demás piden seña"

# 2) Cancelar el turno del premio mientras se cargan 10 turnos más
R=$(q -c "select appointment_id from public.loyalty_rewards where client_profile_id = '$CP' and status = 'reserved'")
q -c "select pg_advisory_lock(4949); select pg_sleep(3); select pg_advisory_unlock(4949);" >/dev/null &
referee=$!
sleep 0.7
echo "select 'CANCELADO ' || outcome from public.cancel_booking('$R', 'studio', 'Prueba', null, null, 'none');" | session "$TMP/c.0" &
for i in $(seq 1 10); do
  book 5 "$(hh $((i * 2)))" | session "$TMP/m.$i" &
done
wait
wait "$referee" 2>/dev/null
check "$(grep -c '^CANCELADO ' "$TMP/c.0" || true)" 1 "el turno del premio se canceló"
[ "$(grep -c '^CANCELADO ' "$TMP/c.0" || true)" = 1 ] || head -c 400 "$TMP/c.0" >&2
check "$(cat "$TMP"/m.* | grep -c '^TURNO ' || true)" 10 "los 10 turnos se cargaron"
check "$(q -c "select count(*) from public.loyalty_rewards where client_profile_id = '$CP'")" 1 "sigue habiendo un solo premio"
check "$(q -c "select count(*) from public.loyalty_rewards where client_profile_id = '$CP' and status = 'reserved'")" 1 "el premio volvió y lo tomó un solo turno nuevo"
check "$(q -c "select count(*) from public.appointments where client_profile_id = '$CP' and status = 'confirmed' and not requires_deposit")" 1 "un solo turno activo sin seña"
check "$(q -c "select count(*) from public.loyalty_rewards r join public.appointments a on a.id = r.appointment_id
                where r.client_profile_id = '$CP' and r.status = 'reserved' and a.status = 'confirmed' and not a.requires_deposit")" 1 "y es el del premio"

q -c "update public.loyalty_programs set enabled = false where tenant_id = '$A'" >/dev/null

if [ "$fails" -gt 0 ]; then
  echo "concurrencia de la tarjeta: $fails fallidos"
  exit 1
fi
echo "concurrencia de la tarjeta: todo ok"
