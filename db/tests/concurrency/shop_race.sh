#!/usr/bin/env bash
# =====================================================================
# Test de concurrencia de la tienda: muchos clientes compran a la vez.
# Lo llama scripts/test-db.sh con una base propia ya migrada y con el seed,
# COMPROMETIDA (no dentro de una transacción que se descarta).
#   Uso: shop_race.sh <base> <comando psql y sus argumentos (-h, -p, -U)…>
#
# Mismo árbitro que booking_race.sh: todas esperan un candado y arrancan juntas.
# La base tiene que vender exactamente las unidades que hay, ni una más.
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

# Clientes (comprometidas) y dos productos: uno con 1 unidad y otro con 5.
q -c "insert into auth.users (email, email_confirmed_at)
      select 'compradora' || lpad(i::text, 2, '0') || '@gmail.test', now() from generate_series(1, 2 * $N) i" >/dev/null
q >/dev/null <<SQL
begin;
select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated', 'aal', 'aal2', 'amr', json_build_array(json_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint)))::text, true)
  from auth.users where email = 'dueno@barberialavalle.test';
set local role authenticated;
select public.save_product('$A', null, '{"name": "Última unidad", "price_minor": 100000, "variants": [{"stock": 1}]}');
select public.save_product('$A', null, '{"name": "Cinco unidades", "price_minor": 200000, "variants": [{"stock": 5}]}');
commit;
update public.tenant_settings set payments_connected = true where tenant_id = '$A';
update public.shop_settings set shop_enabled = true, pickup_studio_enabled = true where tenant_id = '$A';
SQL
V1=$(q -c "select v.id from public.product_variants v join public.products p on p.id = v.product_id where p.slug = 'ultima-unidad'")
V5=$(q -c "select v.id from public.product_variants v join public.products p on p.id = v.product_id where p.slug = 'cinco-unidades'")

race() {  # $1 = nombre, $2 = variante, $3 = precio, $4 = primer cliente
  local name="$1" variant="$2" price="$3" first="$4"
  q -c "select pg_advisory_lock(4343); select pg_sleep(3); select pg_advisory_unlock(4343);" >/dev/null &
  local referee=$!
  sleep 0.7
  for i in $(seq "$first" $((first + N - 1))); do
    email="compradora$(printf %02d "$i")@gmail.test"
    (
      "${PSQL[@]}" -d "$DB" -X -q -t -A >"$TMP/$name.$i" 2>&1 <<SQL
begin;
select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated', 'aal', 'aal2', 'amr', json_build_array(json_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint)))::text, true)
  from auth.users where email = '$email';
set local role authenticated;
select pg_advisory_xact_lock_shared(4343);
select 'COMPRO ' || code from public.create_order('lavalle',
  jsonb_build_array(jsonb_build_object('variant_id', '$variant', 'quantity', 1)), 'pickup_studio', null, '11 5555-0000', $price);
commit;
SQL
    ) &
  done
  wait
  wait "$referee" 2>/dev/null
  local wins; wins=$(cat "$TMP/$name".* | grep -c '^COMPRO ' || true)
  local lost; lost=$(cat "$TMP/$name".* | grep -c 'Ya no queda' || true)
  echo "$wins $lost"
}

fails=0
check() { if [ "$1" = "$2" ]; then echo "ok    $3"; else echo "FAIL  $3 (esperado $2, obtenido $1)"; fails=$((fails + 1)); fi; }

read -r w1 l1 <<< "$(race ultima "$V1" 100000 1)"
check "$w1" 1 "$N clientes a la vez por la última unidad: exactamente 1 pedido"
check "$l1" $((N - 1)) "las otras $((N - 1)) reciben «Ya no queda…»"

read -r w2 l2 <<< "$(race cinco "$V5" 200000 $((N + 1)))"
check "$w2" 5 "$N clientes a la vez por 5 unidades: exactamente 5 pedidos"

r=$(q -c "select string_agg(v.stock_on_hand || '/' || v.stock_reserved, ' ' order by v.stock_on_hand)
          from public.product_variants v where v.id in ('$V1', '$V5')")
check "$r" "1/1 5/5" "stock físico intacto y reservado exactamente lo vendido"

bad=$(q -c "select count(*) from public.product_variants v where v.stock_reserved <> coalesce((
              select sum(i.quantity) from public.order_items i join public.orders o on o.id = i.order_id
              where i.variant_id = v.id and o.status = 'pending_payment'), 0)")
check "$bad" 0 "control final: lo reservado coincide con los pedidos esperando pago"

# ---------------------------------------------------------------------
# Pagos de pedidos a la vez: 20 avisos del MISMO pago → una sola venta;
# 20 pagos DISTINTOS del mismo pedido → uno lo paga, 19 se devuelven.
# ---------------------------------------------------------------------
ACC=$(q -c "select id from public.payment_accounts where tenant_id = '$A' and status = 'connected' limit 1")
if [ -z "$ACC" ]; then
  ACC=40000000-0000-4000-a000-0000000000bb
  q -c "insert into public.payment_accounts (id, tenant_id, mp_user_id, site_id, live_mode, token_expires_at)
        values ('$ACC', '$A', 4343, 'MLA', false, now() + interval '180 days')" >/dev/null
fi
MPU=$(q -c "select mp_user_id from public.payment_accounts where id = '$ACC'")
q >/dev/null <<SQL
begin;
select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated', 'aal', 'aal2', 'amr', json_build_array(json_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint)))::text, true)
  from auth.users where email = 'dueno@barberialavalle.test';
set local role authenticated;
select public.save_product('$A', null, '{"name": "Pago concurrente", "price_minor": 300000, "variants": [{"stock": 5}]}');
commit;
SQL
VP=$(q -c "select v.id from public.product_variants v join public.products p on p.id = v.product_id where p.slug = 'pago-concurrente'")

mkorder() {  # $1 = email del cliente → id del link de pago
  "${PSQL[@]}" -d "$DB" -X -q -t -A -v ON_ERROR_STOP=1 <<SQL | tail -1
begin;
select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated', 'aal', 'aal2', 'amr', json_build_array(json_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint)))::text, true)
  from auth.users where email = '$1';
set local role authenticated;
select code as c from public.create_order('lavalle', jsonb_build_array(jsonb_build_object('variant_id', '$VP', 'quantity', 2)),
  'pickup_studio', null, '11 5555-0000', 600000) \gset
select intent_id from public.start_order_checkout('lavalle', :'c');
commit;
SQL
}
IP1=$(mkorder compradora39@gmail.test)
IP2=$(mkorder compradora40@gmail.test)

payrace() {  # $1 = nombre, $2 = link, $3 = same | distinct
  local name="$1" intent="$2" mode="$3"
  q -c "select pg_advisory_lock(4444); select pg_sleep(3); select pg_advisory_unlock(4444);" >/dev/null &
  local referee=$!
  sleep 0.7
  for i in $(seq 1 "$N"); do
    local pid; [ "$mode" = "same" ] && pid="800001" || pid="81$(printf %04d "$i")"
    (
      "${PSQL[@]}" -d "$DB" -X -q -t -A >"$TMP/$name.$i" 2>&1 <<SQL
begin;
set local role service_role;
select pg_advisory_xact_lock_shared(4444);
select 'RESULTADO ' || coalesce(outcome, ignored_reason) from public.svc_mp_sync_payment('$ACC',
  jsonb_build_object('provider_payment_id', '$pid', 'status', 'approved', 'amount_minor', 600000, 'refunded_minor', 0,
    'currency', 'ARS', 'external_reference', '$intent', 'collector_id', $MPU, 'live_mode', false), 'webhook');
commit;
SQL
    ) &
  done
  wait
  wait "$referee" 2>/dev/null
}

payrace mismo "$IP1" same
check "$(cat "$TMP"/mismo.* | grep -c 'ERROR' || true)" 0 "$N avisos del mismo pago de un pedido a la vez: ninguno falla"
check "$(cat "$TMP"/mismo.* | grep -c 'RESULTADO applied' || true)" "$N" "los $N responden «aplicado» (idempotente)"
payrace distintos "$IP2" distinct
check "$(cat "$TMP"/distintos.* | grep -c 'RESULTADO applied' || true)" 1 "$N pagos distintos del mismo pedido a la vez: uno lo paga"
check "$(cat "$TMP"/distintos.* | grep -c 'RESULTADO refund_pending' || true)" $((N - 1)) "los otros $((N - 1)) quedan para devolución"
check "$(q -c "select count(*) from public.inventory_movements m join public.payment_intents i on i.order_id = m.order_id
                where i.id in ('$IP1', '$IP2') and m.kind = 'sale'")" 2 "una sola venta por pedido en el libro de stock"
check "$(q -c "select stock_on_hand || '/' || stock_reserved from public.product_variants where id = '$VP'")" "1/0" \
  "stock final: 5 − 2 − 2 = 1, nada reservado"

if [ "$fails" -gt 0 ]; then
  echo "concurrencia: $fails fallidos"
  exit 1
fi
echo "concurrencia: todo ok"
