-- =====================================================================
-- NAVA · Migración 2810 · Tienda: pedidos, reserva de stock y entrega
-- Épica 12 (SHOP-03, SHOP-04 sin pago, SHOP-05, SHOP-06) · docs/sprint-7-plan.md T6–T15
--
--   * El carrito vive en el navegador y no reserva nada (T6). quote_cart calcula el
--     total en la base (la pantalla nunca suma). create_order vuelve a calcular con
--     las variantes bloqueadas (en orden de id, sin deadlocks), rechaza si el total
--     que vio el cliente no coincide o si falta stock (T9), crea el pedido "esperando
--     pago" y RESERVA las unidades por 30 min. Si no paga, vuelven solas: el pedido se
--     trata como vencido aunque el cron no haya pasado, y cada compra libera antes los
--     vencidos de las variantes que toca.
--   * Un solo pedido esperando pago por cliente (T8): uno nuevo libera el anterior.
--   * Estado del pedido separado del estado del pago (T14). Lo comprado (ítems,
--     montos, entrega) no cambia: foto de lo acordado.
--   * Retiro en el próximo turno (T13): el pedido sigue al turno si se reprograma; si
--     se cancela o el cliente falta, pasa a retiro en la barbería con "coordinar retiro".
--   * El cliente ve sus pedidos solo por funciones; el equipo con shop.orders.
-- =====================================================================

create type public.order_status as enum (
  'pending_payment', 'paid', 'preparing', 'ready_for_pickup', 'shipped', 'delivered', 'cancelled', 'expired');

create table public.orders (
  id                          uuid primary key default gen_random_uuid(),
  tenant_id                   uuid not null references public.tenants (id) on delete restrict,
  code                        text not null,
  client_profile_id           uuid not null,
  status                      public.order_status not null default 'pending_payment',
  payment_status              text not null default 'pending',
  delivery_method             text not null,
  appointment_id              uuid,
  shipping_address            jsonb,
  contact_phone               text not null,
  subtotal_minor              bigint not null,
  shipping_minor              bigint not null default 0,
  total_minor                 bigint not null,
  currency                    char(3) not null,
  delivery_snapshot           jsonb not null default '{}'::jsonb,
  expires_at                  timestamptz not null,
  paid_at                     timestamptz,
  prepared_at                 timestamptz,
  ready_at                    timestamptz,
  shipped_at                  timestamptz,
  delivered_at                timestamptz,
  cancelled_at                timestamptz,
  carrier                     text,
  tracking_code               text,
  cancelled_by                text,
  cancel_reason               text,
  needs_pickup_coordination   boolean not null default false,
  created_by                  uuid references auth.users (id) on delete set null,
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now(),
  constraint orders_tenant_id_id_key unique (tenant_id, id),
  constraint orders_code_unique unique (tenant_id, code),
  constraint orders_client_fk foreign key (tenant_id, client_profile_id)
    references public.client_profiles (tenant_id, id) on delete restrict,
  constraint orders_appointment_fk foreign key (tenant_id, appointment_id)
    references public.appointments (tenant_id, id) on delete restrict,
  constraint orders_code check (code ~ '^[2-9A-HJKMNP-Z]{6}$'),
  constraint orders_payment_status check (payment_status in ('pending', 'approved', 'refund_pending', 'refunded')),
  constraint orders_delivery check (delivery_method in ('pickup_studio', 'pickup_appointment', 'shipping')),
  constraint orders_delivery_appointment check ((delivery_method = 'pickup_appointment') = (appointment_id is not null)),
  constraint orders_shipping_address check ((delivery_method = 'shipping') = (shipping_address is not null)),
  constraint orders_phone check (char_length(contact_phone) between 6 and 30),
  constraint orders_amounts check (subtotal_minor > 0 and shipping_minor >= 0
    and total_minor = subtotal_minor + shipping_minor and (delivery_method = 'shipping' or shipping_minor = 0)),
  constraint orders_tracking check ((carrier is null or char_length(carrier) between 1 and 40)
    and (tracking_code is null or char_length(tracking_code) between 1 and 40)),
  constraint orders_cancel check ((cancelled_by is null or cancelled_by in ('client', 'studio', 'system'))
    and (cancel_reason is null or char_length(cancel_reason) between 3 and 200))
);
-- T8: un solo pedido esperando pago por cliente y barbería.
create unique index orders_one_pending on public.orders (tenant_id, client_profile_id) where status = 'pending_payment';
create index orders_tenant_status on public.orders (tenant_id, status, created_at desc);
create index orders_pending_expires on public.orders (expires_at) where status = 'pending_payment';
create index orders_appointment on public.orders (appointment_id) where appointment_id is not null;
create index orders_client on public.orders (client_profile_id, created_at desc);

create table public.order_items (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants (id) on delete restrict,
  order_id          uuid not null,
  variant_id        uuid not null,
  quantity          integer not null,
  product_name      text not null,
  variant_label     text,
  unit_price_minor  bigint not null,
  line_total_minor  bigint not null,
  photo_path        text,
  position          smallint not null default 0,
  constraint order_items_order_fk foreign key (tenant_id, order_id)
    references public.orders (tenant_id, id) on delete restrict,
  constraint order_items_variant_fk foreign key (tenant_id, variant_id)
    references public.product_variants (tenant_id, id) on delete restrict,
  constraint order_items_one_per_variant unique (order_id, variant_id),
  constraint order_items_quantity check (quantity between 1 and 10),
  constraint order_items_amounts check (unit_price_minor > 0 and line_total_minor = unit_price_minor * quantity)
);
create index order_items_variant on public.order_items (variant_id);

create table public.order_events (
  id             bigint generated always as identity primary key,
  tenant_id      uuid not null references public.tenants (id) on delete restrict,
  order_id       uuid not null,
  kind           text not null,
  from_status    public.order_status,
  to_status      public.order_status,
  detail         jsonb not null default '{}'::jsonb,
  via            text not null default 'system',
  actor_user_id  uuid,
  created_at     timestamptz not null default now(),
  constraint order_events_order_fk foreign key (tenant_id, order_id)
    references public.orders (tenant_id, id) on delete restrict,
  constraint order_events_kind check (kind in (
    'created', 'paid', 'late_paid', 'preparing', 'ready', 'shipped', 'delivered', 'cancelled', 'expired',
    'released', 'refund_requested', 'refunded', 'appointment_moved', 'pickup_coordination', 'payment_review')),
  constraint order_events_via check (via in ('site', 'panel', 'system'))
);
create index order_events_order on public.order_events (order_id, id);
create trigger order_events_append_only before update or delete on public.order_events
  for each row execute function app.prevent_mutation();
create trigger order_events_no_truncate before truncate on public.order_events
  for each statement execute function app.prevent_mutation();

-- El libro de stock apunta al pedido de cada venta / vuelta (clave compuesta) y no se
-- repite: una venta y una vuelta por pedido y variante.
alter table public.inventory_movements add constraint inventory_movements_order_fk foreign key (tenant_id, order_id)
  references public.orders (tenant_id, id) on delete restrict;
create unique index inventory_movements_one_sale on public.inventory_movements (order_id, variant_id) where kind = 'sale';
create unique index inventory_movements_one_return on public.inventory_movements (order_id, variant_id) where kind = 'order_cancelled';

-- ---------------------------------------------------------------------
-- Lo comprado no cambia; los estados solo avanzan
-- ---------------------------------------------------------------------
create or replace function app.guard_order() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_ok boolean;
begin
  if (new.tenant_id, new.code, new.client_profile_id, new.subtotal_minor, new.shipping_minor, new.total_minor,
      new.currency, new.contact_phone, new.shipping_address, new.delivery_snapshot, new.expires_at,
      new.created_by, new.created_at)
     is distinct from
     (old.tenant_id, old.code, old.client_profile_id, old.subtotal_minor, old.shipping_minor, old.total_minor,
      old.currency, old.contact_phone, old.shipping_address, old.delivery_snapshot, old.expires_at,
      old.created_by, old.created_at) then
    raise exception 'Lo comprado en un pedido no se puede modificar' using errcode = '42501';
  end if;
  -- La forma de entrega solo la cambia el enganche con los turnos (T13).
  if (new.delivery_method, new.appointment_id) is distinct from (old.delivery_method, old.appointment_id)
     and coalesce(current_setting('app.order_delivery', true), '') <> 'on' then
    raise exception 'La forma de entrega de un pedido no se puede modificar' using errcode = '42501';
  end if;

  if new.status is distinct from old.status then
    v_ok := case old.status
      when 'pending_payment' then new.status in ('paid', 'expired')
      when 'expired' then new.status = 'paid' and coalesce(current_setting('app.late_payment', true), '') = 'on'
      when 'paid' then new.status in ('preparing', 'ready_for_pickup', 'shipped', 'delivered', 'cancelled')
      when 'preparing' then new.status in ('ready_for_pickup', 'shipped', 'delivered', 'cancelled')
      when 'ready_for_pickup' then new.status in ('delivered', 'cancelled')
      when 'shipped' then new.status in ('delivered', 'cancelled')
      else false
    end;
    if not v_ok then
      raise exception 'Cambio de estado no permitido: % → %', old.status, new.status using errcode = '22023';
    end if;
    if new.status = 'ready_for_pickup' and new.delivery_method = 'shipping' then
      raise exception 'Un pedido con envío no se retira: marcalo como enviado' using errcode = '22023';
    end if;
    if new.status = 'shipped' and new.delivery_method <> 'shipping' then
      raise exception 'Un pedido que se retira no se envía: marcalo como listo para retirar' using errcode = '22023';
    end if;
    case new.status
      when 'paid' then new.paid_at := coalesce(new.paid_at, now());
      when 'preparing' then new.prepared_at := now();
      when 'ready_for_pickup' then new.ready_at := now();
      when 'shipped' then new.shipped_at := now();
      when 'delivered' then new.delivered_at := now();
      when 'cancelled' then new.cancelled_at := now();
      else null;
    end case;
  end if;
  return new;
end $$;
create trigger orders_guard before update on public.orders
  for each row execute function app.guard_order();
create trigger orders_updated_at before update on public.orders
  for each row execute function app.set_updated_at();

create or replace function app.guard_order_item() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Lo comprado en un pedido no se puede modificar' using errcode = '42501';
end $$;
create trigger order_items_immutable before update or delete on public.order_items
  for each row execute function app.guard_order_item();

-- Historial automático de cada cambio de estado (detalle y origen por configuración local).
create or replace function app.order_status_event() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_detail jsonb := coalesce(nullif(current_setting('app.order_detail', true), '')::jsonb, '{}'::jsonb);
  v_via    text := coalesce(nullif(current_setting('app.order_via', true), ''), 'system');
  v_kind   text;
begin
  if tg_op = 'INSERT' then
    v_kind := 'created';
  else
    v_kind := case new.status
      when 'paid' then case when old.status = 'expired' then 'late_paid' else 'paid' end
      when 'ready_for_pickup' then 'ready'
      else new.status::text end;
    if v_kind = 'expired' and v_detail ->> 'reason' in ('released_by_client', 'new_checkout') then
      v_kind := 'released';
    end if;
  end if;
  insert into public.order_events (tenant_id, order_id, kind, from_status, to_status, detail, via, actor_user_id)
  values (new.tenant_id, new.id, v_kind, case when tg_op = 'UPDATE' then old.status end, new.status, v_detail, v_via, auth.uid());
  return null;
end $$;
create trigger orders_created_event after insert on public.orders
  for each row execute function app.order_status_event();
create trigger orders_status_event after update of status on public.orders
  for each row when (old.status is distinct from new.status) execute function app.order_status_event();

create or replace function app.order_note(p_order uuid, p_kind text, p_detail jsonb, p_via text default 'system')
returns void
language sql security definer set search_path = '' as $$
  insert into public.order_events (tenant_id, order_id, kind, from_status, to_status, detail, via, actor_user_id)
  select o.tenant_id, o.id, p_kind, o.status, o.status, coalesce(p_detail, '{}'::jsonb), p_via, auth.uid()
  from public.orders o where o.id = p_order
$$;
revoke execute on function app.order_note(uuid, text, jsonb, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Privilegios y RLS: el equipo con shop.orders lee; nadie escribe directo.
-- El cliente, solo por funciones. NAVA Admin y anon, nada.
-- ---------------------------------------------------------------------
revoke all on public.orders, public.order_items, public.order_events from anon, authenticated;
grant select on public.orders, public.order_items, public.order_events to authenticated;
grant all on public.orders, public.order_items, public.order_events to service_role;
alter table public.orders       enable row level security;
alter table public.order_items  enable row level security;
alter table public.order_events enable row level security;
alter table public.orders       force row level security;
alter table public.order_items  force row level security;
alter table public.order_events force row level security;
create policy orders_select on public.orders for select to authenticated
  using (app.has_permission(tenant_id, 'shop.orders'));
create policy order_items_select on public.order_items for select to authenticated
  using (app.has_permission(tenant_id, 'shop.orders'));
create policy order_events_select on public.order_events for select to authenticated
  using (app.has_permission(tenant_id, 'shop.orders'));

-- ---------------------------------------------------------------------
-- Reserva de stock
-- ---------------------------------------------------------------------
-- Bloquea las variantes de un pedido (siempre en el mismo orden: por id).
create or replace function app.lock_variants(p_variants uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from (select id from public.product_variants where id = any (p_variants) order by id for update) x;
end $$;
revoke execute on function app.lock_variants(uuid[]) from public, anon, authenticated;

create or replace function app.change_reserved(p_order uuid, p_sign integer) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_item record;
begin
  perform app.lock_variants(array(select variant_id from public.order_items where order_id = p_order));
  perform set_config('app.stock_reserve', 'on', true);
  for v_item in select variant_id, quantity from public.order_items where order_id = p_order order by variant_id loop
    update public.product_variants set stock_reserved = stock_reserved + p_sign * v_item.quantity
     where id = v_item.variant_id;
  end loop;
  perform set_config('app.stock_reserve', '', true);
end $$;
revoke execute on function app.change_reserved(uuid, integer) from public, anon, authenticated;

-- Vence pedidos esperando pago cuyo plazo pasó (todas, o los que tocan esas variantes).
create or replace function app.expire_orders(p_variants uuid[] default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_id    uuid;
  v_count integer := 0;
begin
  for v_id in
    select o.id from public.orders o
    where o.status = 'pending_payment' and o.expires_at <= now()
      and (p_variants is null or exists (select 1 from public.order_items i where i.order_id = o.id and i.variant_id = any (p_variants)))
    order by o.id
  loop
    -- Se vuelve a mirar con el pedido bloqueado (un pago puede haber llegado justo).
    perform 1 from public.orders where id = v_id and status = 'pending_payment' for update skip locked;
    if found then
      perform app.change_reserved(v_id, -1);
      perform set_config('app.order_detail', '{"reason": "hold_expired"}', true);
      update public.orders set status = 'expired' where id = v_id;
      perform set_config('app.order_detail', '', true);
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end $$;
revoke execute on function app.expire_orders(uuid[]) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Cotizar: precios, stock y envío de AHORA. No escribe nada.
--   p_items: [{variant_id, quantity}] (repetidos se suman). p_delivery puede ser null.
-- ---------------------------------------------------------------------
create or replace function app.next_pickup_appointment(p_tenant uuid, p_client uuid)
returns public.appointments
language sql stable security definer set search_path = '' as $$
  select a.* from public.appointments a
  where a.tenant_id = p_tenant and a.client_profile_id = p_client and a.status = 'confirmed' and a.starts_at > now()
  order by a.starts_at limit 1
$$;
revoke execute on function app.next_pickup_appointment(uuid, uuid) from public, anon, authenticated;

create or replace function app.normalize_cart(p_items jsonb) returns table (variant_id uuid, quantity integer)
language plpgsql immutable set search_path = '' as $$
#variable_conflict use_column
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Tu carrito está vacío' using errcode = '22023';
  end if;
  return query
    select (i ->> 'variant_id')::uuid, sum((i ->> 'quantity')::integer)::integer
    from jsonb_array_elements(p_items) i
    group by (i ->> 'variant_id')::uuid;
exception when invalid_text_representation or numeric_value_out_of_range then
  raise exception 'El carrito no es válido' using errcode = '22023';
end $$;

create or replace function app.quote_order(p_tenant uuid, p_items jsonb, p_delivery text, p_client uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_lines     jsonb;
  v_problems  jsonb;
  v_subtotal  bigint;
  v_shipping  bigint := 0;
  v_set       public.shop_settings%rowtype;
  v_appt      public.appointments%rowtype;
  v_options   jsonb := '[]'::jsonb;
  v_count     integer;
begin
  select count(*) into v_count from app.normalize_cart(p_items);
  if v_count > 20 then
    raise exception 'El carrito puede tener hasta 20 productos distintos' using errcode = '22023';
  end if;
  if exists (select 1 from app.normalize_cart(p_items) c where c.variant_id is null or c.quantity is null or c.quantity not between 1 and 10) then
    raise exception 'Cada producto se puede comprar de 1 a 10 unidades' using errcode = '22023';
  end if;
  select * into v_set from public.shop_settings where tenant_id = p_tenant;

  with cart as (select * from app.normalize_cart(p_items)),
  l as (
    select c.variant_id, c.quantity, p.name as product_name, p.slug,
           nullif(concat_ws(' · ', v.option1_value, v.option2_value), '') as variant_label,
           coalesce(v.price_minor, p.price_minor) as unit_price_minor,
           coalesce(v.photo_path, p.photos[1]) as photo_path,
           case when v.id is null or v.archived_at is not null or p.archived_at is not null or not p.is_visible
                     or (cat.id is not null and not cat.is_active) then 0
                else greatest(v.stock_on_hand - v.stock_reserved, 0) end as available,
           (v.id is null or v.archived_at is not null or p.archived_at is not null or not p.is_visible
                     or (cat.id is not null and not cat.is_active)) as gone,
           c.ord
    from (select cart.*, row_number() over () as ord from cart) c
    left join public.product_variants v on v.id = c.variant_id and v.tenant_id = p_tenant
    left join public.products p on p.id = v.product_id
    left join public.product_categories cat on cat.id = p.category_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'variant_id', l.variant_id, 'quantity', l.quantity, 'product_name', l.product_name, 'slug', l.slug,
           'variant_label', l.variant_label, 'unit_price_minor', l.unit_price_minor,
           'line_total_minor', l.unit_price_minor * l.quantity, 'photo_path', l.photo_path,
           'max_quantity', least(l.available, 10),
           'problem', case when l.gone or l.available = 0 then 'unavailable'
                           when l.available < l.quantity then 'insufficient' end
         ) order by l.ord) filter (where not l.gone or l.product_name is not null), '[]'::jsonb),
         coalesce(jsonb_agg(jsonb_build_object(
           'variant_id', l.variant_id,
           'message', case
             when l.product_name is null then 'Un producto de tu carrito ya no está en la tienda'
             when l.gone or l.available = 0 then 'Ya no queda ' || l.product_name || coalesce(' ' || l.variant_label, '')
             else 'Solo quedan ' || l.available || ' de ' || l.product_name || coalesce(' ' || l.variant_label, '') end
         ) order by l.ord) filter (where l.gone or l.available < l.quantity), '[]'::jsonb),
         coalesce(sum(l.unit_price_minor * l.quantity) filter (where not l.gone), 0)
    into v_lines, v_problems, v_subtotal
  from l;

  -- Formas de entrega disponibles
  if v_set.pickup_studio_enabled then
    v_options := v_options || jsonb_build_object('method', 'pickup_studio', 'cost_minor', 0, 'text', v_set.pickup_text);
  end if;
  if v_set.pickup_appointment_enabled and p_client is not null then
    v_appt := app.next_pickup_appointment(p_tenant, p_client);
    if v_appt.id is not null then
      v_options := v_options || jsonb_build_object('method', 'pickup_appointment', 'cost_minor', 0,
        'appointment', jsonb_build_object('starts_at', v_appt.starts_at, 'service_name', v_appt.service_name, 'code', v_appt.code));
    end if;
  end if;
  if v_set.shipping_enabled then
    v_options := v_options || jsonb_build_object('method', 'shipping',
      'cost_minor', case when v_set.free_shipping_from_minor is not null and v_subtotal >= v_set.free_shipping_from_minor
                         then 0 else v_set.shipping_cost_minor end,
      'base_cost_minor', v_set.shipping_cost_minor, 'free_from_minor', v_set.free_shipping_from_minor,
      'text', v_set.shipping_zone_text);
  end if;

  if p_delivery is not null then
    if not exists (select 1 from jsonb_array_elements(v_options) o where o ->> 'method' = p_delivery) then
      v_problems := v_problems || jsonb_build_object('message',
        case p_delivery when 'pickup_appointment' then 'No tenés un turno confirmado para retirar el pedido'
                        else 'Esa forma de entrega no está disponible' end);
    elsif p_delivery = 'shipping' then
      select (o ->> 'cost_minor')::bigint into v_shipping from jsonb_array_elements(v_options) o where o ->> 'method' = 'shipping';
    end if;
  end if;

  return jsonb_build_object(
    'currency', (select currency from public.tenants where id = p_tenant),
    'lines', v_lines, 'problems', v_problems,
    'subtotal_minor', v_subtotal, 'shipping_minor', v_shipping, 'total_minor', v_subtotal + v_shipping,
    'delivery', p_delivery, 'delivery_options', v_options,
    'hold_minutes', v_set.order_hold_minutes);
end $$;
revoke execute on function app.quote_order(uuid, jsonb, text, uuid) from public, anon, authenticated;

-- Pública: el carrito (con o sin sesión). Sin sesión no se ofrece el retiro en el turno.
create or replace function public.quote_cart(p_slug text, p_items jsonb, p_delivery text default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_tenant uuid := app.shop_tenant(p_slug);
  v_client uuid;
begin
  if v_tenant is null then
    raise exception 'La tienda de esta barbería no está disponible' using errcode = 'P0002';
  end if;
  if auth.uid() is not null then
    select id into v_client from public.client_profiles where tenant_id = v_tenant and user_id = auth.uid();
  end if;
  return app.quote_order(v_tenant, p_items, p_delivery, v_client);
end $$;
revoke execute on function public.quote_cart(text, jsonb, text) from public;
grant execute on function public.quote_cart(text, jsonb, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Comprar: crea el pedido "esperando pago" y reserva el stock (T6–T9)
-- ---------------------------------------------------------------------
create or replace function app.clean_address(p jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  v jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Completá la dirección de envío' using errcode = '22023';
  end if;
  v := jsonb_strip_nulls(jsonb_build_object(
    'street', nullif(btrim(p ->> 'street'), ''),
    'floor', nullif(btrim(p ->> 'floor'), ''),
    'city', nullif(btrim(p ->> 'city'), ''),
    'province', nullif(btrim(p ->> 'province'), ''),
    'postal_code', nullif(btrim(p ->> 'postal_code'), ''),
    'notes', nullif(btrim(p ->> 'notes'), '')));
  if char_length(coalesce(v ->> 'street', '')) not between 3 and 100 then
    raise exception 'Completá la calle y el número' using errcode = '22023';
  end if;
  if char_length(coalesce(v ->> 'city', '')) not between 2 and 60 then
    raise exception 'Completá la localidad' using errcode = '22023';
  end if;
  if char_length(coalesce(v ->> 'province', '')) not between 2 and 60 then
    raise exception 'Completá la provincia' using errcode = '22023';
  end if;
  if coalesce(v ->> 'postal_code', '') !~ '^[A-Za-z0-9 ]{4,10}$' then
    raise exception 'Revisá el código postal' using errcode = '22023';
  end if;
  if char_length(coalesce(v ->> 'floor', '')) > 20 or char_length(coalesce(v ->> 'notes', '')) > 200 then
    raise exception 'La dirección es demasiado larga' using errcode = '22023';
  end if;
  return v;
end $$;

create or replace function public.create_order(
  p_slug text, p_items jsonb, p_delivery text, p_address jsonb, p_phone text, p_expected_total bigint
) returns table (code text, expires_at timestamptz, total_minor bigint)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_tenant   uuid;
  v_profile  uuid;
  v_phone    text := nullif(btrim(p_phone), '');
  v_old      uuid;
  v_variants uuid[];
  v_quote    jsonb;
  v_set      public.shop_settings%rowtype;
  v_appt     public.appointments%rowtype;
  v_addr     jsonb;
  v_order    public.orders%rowtype;
  v_tries    integer := 0;
  v_line     jsonb;
  v_pos      integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Iniciá sesión para comprar' using errcode = '42501';
  end if;
  v_tenant := app.shop_tenant(p_slug);
  if v_tenant is null or not (select payments_connected from public.tenant_settings where tenant_id = v_tenant) then
    raise exception 'La tienda de esta barbería no está disponible' using errcode = 'P0002';
  end if;
  if p_delivery is null or p_delivery not in ('pickup_studio', 'pickup_appointment', 'shipping') then
    raise exception 'Elegí cómo querés recibir tu pedido' using errcode = '22023';
  end if;
  if v_phone is null or v_phone !~ '^\+?[0-9 ()-]{6,30}$' then
    raise exception 'Ingresá un teléfono válido para que la barbería pueda avisarte' using errcode = '22023';
  end if;
  if p_delivery = 'shipping' then
    v_addr := app.clean_address(p_address);
  end if;

  perform public.ensure_client_profile(p_slug);
  select id into v_profile from public.client_profiles where tenant_id = v_tenant and user_id = auth.uid();
  perform 1 from public.client_profiles where id = v_profile for update;   -- ordena las compras del mismo cliente
  update public.client_profiles set phone = v_phone where id = v_profile and phone is distinct from v_phone;

  -- T8: el pedido anterior sin pagar se libera (y sus unidades vuelven).
  select o.id into v_old from public.orders o
  where o.tenant_id = v_tenant and o.client_profile_id = v_profile and o.status = 'pending_payment'
  for update;
  if v_old is not null then
    perform app.change_reserved(v_old, -1);
    perform set_config('app.order_detail', '{"reason": "new_checkout"}', true);
    perform set_config('app.order_via', 'site', true);
    update public.orders set status = 'expired' where id = v_old;
    perform set_config('app.order_detail', '', true);
    perform set_config('app.order_via', '', true);
  end if;

  -- Vencer lo vencido de estas variantes y bloquearlas (en orden) antes de decidir.
  select array_agg(c.variant_id order by c.variant_id) into v_variants from app.normalize_cart(p_items) c;
  perform app.expire_orders(v_variants);
  perform app.lock_variants(v_variants);

  v_quote := app.quote_order(v_tenant, p_items, p_delivery, v_profile);
  if jsonb_array_length(v_quote -> 'problems') > 0 then
    raise exception '%', v_quote -> 'problems' -> 0 ->> 'message' using errcode = '22023';
  end if;
  if p_expected_total is distinct from (v_quote ->> 'total_minor')::bigint then
    raise exception 'Cambió el precio de algún producto o del envío. Revisá el total y volvé a tocar Pagar.' using errcode = '22023';
  end if;

  select * into v_set from public.shop_settings where tenant_id = v_tenant;
  if p_delivery = 'pickup_appointment' then
    v_appt := app.next_pickup_appointment(v_tenant, v_profile);
  end if;

  loop
    begin
      insert into public.orders (tenant_id, code, client_profile_id, delivery_method, appointment_id, shipping_address,
                                 contact_phone, subtotal_minor, shipping_minor, total_minor, currency, delivery_snapshot,
                                 expires_at, created_by)
      values (v_tenant, app.generate_booking_code(), v_profile, p_delivery, v_appt.id, v_addr, v_phone,
              (v_quote ->> 'subtotal_minor')::bigint, (v_quote ->> 'shipping_minor')::bigint,
              (v_quote ->> 'total_minor')::bigint, v_quote ->> 'currency',
              jsonb_strip_nulls(jsonb_build_object(
                'shipping_zone_text', case when p_delivery = 'shipping' then v_set.shipping_zone_text end,
                'pickup_text', case when p_delivery <> 'shipping' then v_set.pickup_text end,
                'appointment_starts_at', v_appt.starts_at, 'appointment_service', v_appt.service_name)),
              now() + make_interval(mins => v_set.order_hold_minutes), auth.uid())
      returning * into v_order;
      exit;
    exception when unique_violation then
      v_tries := v_tries + 1;
      if v_tries >= 5 or sqlerrm not like '%orders_code_unique%' then
        raise;
      end if;
    end;
  end loop;

  for v_line in select * from jsonb_array_elements(v_quote -> 'lines') loop
    insert into public.order_items (tenant_id, order_id, variant_id, quantity, product_name, variant_label,
                                    unit_price_minor, line_total_minor, photo_path, position)
    values (v_tenant, v_order.id, (v_line ->> 'variant_id')::uuid, (v_line ->> 'quantity')::integer,
            v_line ->> 'product_name', v_line ->> 'variant_label', (v_line ->> 'unit_price_minor')::bigint,
            (v_line ->> 'line_total_minor')::bigint, v_line ->> 'photo_path', v_pos);
    v_pos := v_pos + 1;
  end loop;
  -- La reserva (la restricción de la base es la garantía final: nunca más de lo que hay).
  perform app.change_reserved(v_order.id, 1);

  return query select v_order.code, v_order.expires_at, v_order.total_minor;
end $$;
revoke execute on function public.create_order(text, jsonb, text, jsonb, text, bigint) from public, anon;
grant execute on function public.create_order(text, jsonb, text, jsonb, text, bigint) to authenticated;

-- Liberar un pedido sin pagar (el cliente)
create or replace function public.release_my_pending_order(p_slug text, p_code text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  select o.id into v_id
  from public.orders o
  join public.tenants t on t.id = o.tenant_id
  join public.client_profiles c on c.id = o.client_profile_id
  where t.slug = lower(btrim(p_slug)) and o.code = upper(btrim(p_code)) and c.user_id = auth.uid()
    and o.status = 'pending_payment'
  for update of o;
  if v_id is null then
    raise exception 'No encontramos un pedido tuyo esperando pago con ese código' using errcode = 'P0002';
  end if;
  perform app.change_reserved(v_id, -1);
  perform set_config('app.order_detail', '{"reason": "released_by_client"}', true);
  perform set_config('app.order_via', 'site', true);
  update public.orders set status = 'expired' where id = v_id;
  perform set_config('app.order_detail', '', true);
  perform set_config('app.order_via', '', true);
end $$;
revoke execute on function public.release_my_pending_order(text, text) from public, anon;
grant execute on function public.release_my_pending_order(text, text) to authenticated;

-- ---------------------------------------------------------------------
-- Mis compras (solo las propias). Un pedido con el plazo vencido se informa como
-- "expired" aunque el cron no lo haya marcado.
-- ---------------------------------------------------------------------
create or replace function app.order_effective_status(o public.orders) returns public.order_status
language sql stable set search_path = '' as $$
  select case when o.status = 'pending_payment' and o.expires_at <= now() then 'expired'::public.order_status else o.status end
$$;

create or replace function app.order_json(o public.orders, p_full boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'code', o.code, 'status', app.order_effective_status(o), 'payment_status', o.payment_status,
    'delivery_method', o.delivery_method, 'total_minor', o.total_minor, 'subtotal_minor', o.subtotal_minor,
    'shipping_minor', o.shipping_minor, 'currency', o.currency, 'created_at', o.created_at,
    'expires_at', o.expires_at, 'paid_at', o.paid_at,
    'item_count', (select sum(i.quantity) from public.order_items i where i.order_id = o.id),
    'first_photo', (select i.photo_path from public.order_items i where i.order_id = o.id order by i.position limit 1),
    'first_item', (select i.product_name from public.order_items i where i.order_id = o.id order by i.position limit 1)
  ) || case when not p_full then '{}'::jsonb else jsonb_build_object(
    'items', (select jsonb_agg(jsonb_build_object('product_name', i.product_name, 'variant_label', i.variant_label,
                'quantity', i.quantity, 'unit_price_minor', i.unit_price_minor, 'line_total_minor', i.line_total_minor,
                'photo_path', i.photo_path) order by i.position)
              from public.order_items i where i.order_id = o.id),
    'shipping_address', o.shipping_address, 'contact_phone', o.contact_phone,
    'delivery_snapshot', o.delivery_snapshot,
    'appointment', (select jsonb_build_object('code', a.code, 'starts_at', a.starts_at, 'service_name', a.service_name, 'status', a.status)
                    from public.appointments a where a.id = o.appointment_id),
    'needs_pickup_coordination', o.needs_pickup_coordination,
    'prepared_at', o.prepared_at, 'ready_at', o.ready_at, 'shipped_at', o.shipped_at,
    'delivered_at', o.delivered_at, 'cancelled_at', o.cancelled_at,
    'carrier', o.carrier, 'tracking_code', o.tracking_code,
    'cancelled_by', o.cancelled_by, 'cancel_reason', o.cancel_reason
  ) end
$$;
revoke execute on function app.order_json(public.orders, boolean) from public, anon, authenticated;

create or replace function public.my_orders(p_slug text)
returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(app.order_json(o, false)
           order by app.order_effective_status(o) in ('delivered', 'cancelled', 'expired'), o.created_at desc), '[]'::jsonb)
  from public.orders o
  join public.tenants t on t.id = o.tenant_id
  join public.client_profiles c on c.id = o.client_profile_id
  where t.slug = lower(btrim(p_slug)) and c.user_id = auth.uid()
$$;
revoke execute on function public.my_orders(text) from public, anon;
grant execute on function public.my_orders(text) to authenticated;

create or replace function public.my_order(p_slug text, p_code text)
returns jsonb
language sql stable security definer set search_path = '' as $$
  select app.order_json(o, true)
  from public.orders o
  join public.tenants t on t.id = o.tenant_id
  join public.client_profiles c on c.id = o.client_profile_id
  where t.slug = lower(btrim(p_slug)) and o.code = upper(btrim(p_code)) and c.user_id = auth.uid()
$$;
revoke execute on function public.my_order(text, text) from public, anon;
grant execute on function public.my_order(text, text) to authenticated;

-- ---------------------------------------------------------------------
-- Panel: avanzar un pedido (shop.orders) — T14
-- ---------------------------------------------------------------------
create or replace function public.advance_order(p_order uuid, p_to public.order_status, p_carrier text default null,
                                                p_tracking text default null)
returns public.order_status
language plpgsql security definer set search_path = '' as $$
declare
  v_o public.orders%rowtype;
begin
  select * into v_o from public.orders where id = p_order for update;
  if v_o.id is null or not app.can(v_o.tenant_id, 'shop.orders') then
    raise exception 'No tenés permiso para mover pedidos' using errcode = '42501';
  end if;
  if p_to not in ('preparing', 'ready_for_pickup', 'shipped', 'delivered') then
    raise exception 'Paso inválido' using errcode = '22023';
  end if;
  if v_o.status = p_to then
    return v_o.status;   -- doble toque: no hace nada
  end if;
  if v_o.status in ('pending_payment', 'expired') then
    raise exception 'Este pedido todavía no está pagado' using errcode = '22023';
  end if;
  if v_o.status in ('delivered', 'cancelled') then
    raise exception 'Este pedido ya está cerrado' using errcode = '22023';
  end if;
  perform set_config('app.order_via', 'panel', true);
  perform set_config('app.order_detail', case when p_to = 'shipped' then jsonb_strip_nulls(jsonb_build_object(
      'carrier', nullif(btrim(p_carrier), ''), 'tracking_code', nullif(btrim(p_tracking), '')))::text else '' end, true);
  update public.orders
     set status = p_to,
         carrier = case when p_to = 'shipped' then nullif(btrim(p_carrier), '') else carrier end,
         tracking_code = case when p_to = 'shipped' then nullif(btrim(p_tracking), '') else tracking_code end
   where id = p_order;
  perform set_config('app.order_via', '', true);
  perform set_config('app.order_detail', '', true);
  return p_to;
end $$;
revoke execute on function public.advance_order(uuid, public.order_status, text, text) from public, anon;
grant execute on function public.advance_order(uuid, public.order_status, text, text) to authenticated;

-- Pedidos de la barbería (shop.orders), con el cliente.
create or replace function public.list_orders(p_tenant uuid)
returns table (
  id uuid, code text, status public.order_status, payment_status text, delivery_method text,
  total_minor bigint, currency text, created_at timestamptz, paid_at timestamptz, client_name text,
  client_profile_id uuid, item_count integer, first_item text, first_photo text, needs_pickup_coordination boolean,
  appointment_starts_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not app.has_permission(p_tenant, 'shop.orders') then
    raise exception 'No tenés permiso para ver los pedidos' using errcode = '42501';
  end if;
  return query
  select o.id, o.code, app.order_effective_status(o), o.payment_status, o.delivery_method, o.total_minor,
         o.currency::text, o.created_at, o.paid_at, c.full_name, c.id,
         (select sum(i.quantity) from public.order_items i where i.order_id = o.id)::integer,
         (select i.product_name from public.order_items i where i.order_id = o.id order by i.position limit 1),
         (select i.photo_path from public.order_items i where i.order_id = o.id order by i.position limit 1),
         o.needs_pickup_coordination and o.status in ('paid', 'preparing', 'ready_for_pickup'),
         (select a.starts_at from public.appointments a where a.id = o.appointment_id)
  from public.orders o join public.client_profiles c on c.id = o.client_profile_id
  where o.tenant_id = p_tenant
  order by o.created_at desc
  limit 500;
end $$;
revoke execute on function public.list_orders(uuid) from public, anon;
grant execute on function public.list_orders(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Enganche con los turnos (T13)
-- ---------------------------------------------------------------------
-- Reprogramado: el pedido sigue al turno nuevo.
create or replace function app.orders_follow_reschedule() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  for v_id in
    select o.id from public.orders o
    where o.appointment_id = new.rescheduled_from and o.status in ('pending_payment', 'paid', 'preparing', 'ready_for_pickup')
  loop
    perform set_config('app.order_delivery', 'on', true);
    update public.orders set appointment_id = new.id where id = v_id;
    perform set_config('app.order_delivery', '', true);
    perform app.order_note(v_id, 'appointment_moved', jsonb_build_object('starts_at', new.starts_at, 'code', new.code));
  end loop;
  return null;
end $$;
create trigger appointments_orders_follow after insert on public.appointments
  for each row when (new.rescheduled_from is not null) execute function app.orders_follow_reschedule();

-- Cancelado o faltó: retiro en la barbería, marcado para coordinar.
create or replace function app.orders_pickup_fallback() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  for v_id in
    select o.id from public.orders o
    where o.appointment_id = new.id and o.status in ('pending_payment', 'paid', 'preparing', 'ready_for_pickup')
  loop
    perform set_config('app.order_delivery', 'on', true);
    update public.orders set delivery_method = 'pickup_studio', appointment_id = null, needs_pickup_coordination = true
     where id = v_id;
    perform set_config('app.order_delivery', '', true);
    perform app.order_note(v_id, 'pickup_coordination', jsonb_build_object('appointment', new.code, 'appointment_status', new.status));
  end loop;
  return null;
end $$;
create trigger appointments_orders_fallback after update of status on public.appointments
  for each row when (new.status in ('cancelled', 'no_show', 'expired') and old.status is distinct from new.status)
  execute function app.orders_pickup_fallback();

-- ---------------------------------------------------------------------
-- Limpieza periódica (pg_cron, junto con la de turnos). La corrección no depende de esto.
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron no está disponible: se omite la tarea de pedidos vencidos';
    return;
  end if;
  execute 'create extension if not exists pg_cron';
  if exists (select 1 from cron.job where jobname = 'cleo-expire-orders') then
    perform cron.unschedule('cleo-expire-orders');
  end if;
  perform cron.schedule('cleo-expire-orders', '* * * * *', 'select app.expire_orders()');
end $$;
