-- =====================================================================
-- Cleo · Migración 2800 · Tienda: catálogo, variantes y stock
-- Épica 12 (SHOP-01, SHOP-02, SHOP-07) · docs/sprint-7-plan.md T1–T5, T16–T19
--
--   * Categorías propias de la tienda (T5), productos con hasta dos características
--     de nombre libre (T1) y precio por producto con precio opcional por variante (T2).
--     Hasta 8 fotos por producto; una variante puede elegir una de esas fotos (T3).
--   * Todo producto tiene al menos una variante activa: un producto "sin variantes"
--     tiene una sola, invisible (opciones nulas). Stock, carrito y pedidos funcionan
--     siempre igual.
--   * Stock por variante: stock_on_hand (físico) y stock_reserved (en pedidos
--     esperando pago). La base garantiza 0 ≤ reserved ≤ on_hand (check): nunca
--     queda negativo. Cada cambio de on_hand es un movimiento del libro
--     inventory_movements (solo agregado) y solo lo escribe app.stock_move.
--   * Inventario de VENTA: los insumos internos tendrán sus propias tablas (T19).
--     Una unidad de la tienda usada en el estudio sale con un movimiento internal_use.
--   * Permisos (T16): shop.manage (catálogo, precios, stock, ajustes) solo dueña y
--     encargada; shop.orders (pedidos) también recepción.
--   * Productos y variantes NO se borran: se archivan (los pedidos los referencian).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Permisos (T16)
-- ---------------------------------------------------------------------
insert into public.permissions (code, module, description) values
  ('shop.orders', 'shop', 'Ver y preparar pedidos de la tienda')
on conflict (code) do nothing;
update public.permissions set description = 'Administrar productos, precios, stock y la tienda'
 where code = 'shop.manage';

insert into public.role_permissions (role_id, permission_code)
select r.id, 'shop.orders' from public.roles r
where r.tenant_id is null and r.key in ('owner', 'manager', 'receptionist')
on conflict do nothing;
delete from public.role_permissions rp
using public.roles r
where rp.role_id = r.id and r.tenant_id is null and r.key = 'receptionist' and rp.permission_code = 'shop.manage';

-- ¿Puede ver productos y stock? (para el panel)
create or replace function app.can_read_shop(p_tenant uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.has_permission(p_tenant, 'shop.manage') or app.has_permission(p_tenant, 'shop.orders')
$$;
revoke execute on function app.can_read_shop(uuid) from public, anon;
grant execute on function app.can_read_shop(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Categorías de la tienda (T5)
-- ---------------------------------------------------------------------
create table public.product_categories (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id) on delete restrict,
  name        text not null,
  position    integer not null default 0,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint product_categories_tenant_id_id_key unique (tenant_id, id),
  constraint product_categories_name check (char_length(name) between 2 and 60),
  constraint product_categories_position check (position between 0 and 100000)
);
create unique index product_categories_tenant_name
  on public.product_categories (tenant_id, lower(name collate "und-x-icu"));

-- ---------------------------------------------------------------------
-- Productos
-- ---------------------------------------------------------------------
create or replace function app.valid_product_photo(p_tenant uuid, p_path text) returns boolean
language sql immutable set search_path = '' as $$
  select p_path ~ ('^' || p_tenant::text
    || '/products/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$')
$$;

create or replace function app.valid_product_photos(p_tenant uuid, p_paths text[]) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(array_length(p_paths, 1), 0) <= 8
     and not exists (select 1 from unnest(p_paths) p where not app.valid_product_photo(p_tenant, p))
     and (select count(distinct p) from unnest(p_paths) p) = coalesce(array_length(p_paths, 1), 0)
$$;

create table public.products (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references public.tenants (id) on delete restrict,
  category_id          uuid,
  name                 text not null,
  slug                 text not null,
  description          text,
  price_minor          bigint not null,
  option1_name         text,
  option2_name         text,
  photos               text[] not null default '{}',
  low_stock_threshold  smallint not null default 2,
  is_visible           boolean not null default true,
  position             integer not null default 0,
  archived_at          timestamptz,
  created_by           uuid references auth.users (id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint products_tenant_id_id_key unique (tenant_id, id),
  constraint products_slug_unique unique (tenant_id, slug),
  constraint products_category_fk foreign key (tenant_id, category_id)
    references public.product_categories (tenant_id, id) on delete restrict,
  constraint products_name check (char_length(name) between 2 and 80),
  constraint products_slug check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 70),
  constraint products_description check (description is null or char_length(description) <= 2000),
  constraint products_price check (price_minor between 1 and 10000000000),
  constraint products_options check (
    (option1_name is null or char_length(option1_name) between 1 and 20)
    and (option2_name is null or (option1_name is not null and char_length(option2_name) between 1 and 20))
    and (option2_name is null or lower(option1_name collate "und-x-icu") <> lower(option2_name collate "und-x-icu"))),
  constraint products_photos check (app.valid_product_photos(tenant_id, photos)),
  constraint products_low_stock check (low_stock_threshold between 0 and 999),
  constraint products_position check (position between 0 and 100000)
);
create index products_tenant_category on public.products (tenant_id, category_id, position);

-- ---------------------------------------------------------------------
-- Variantes (con su stock)
-- ---------------------------------------------------------------------
create table public.product_variants (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants (id) on delete restrict,
  product_id      uuid not null,
  option1_value   text,
  option2_value   text,
  price_minor     bigint,
  photo_path      text,
  sku             text,
  stock_on_hand   integer not null default 0,
  stock_reserved  integer not null default 0,
  position        integer not null default 0,
  archived_at     timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint product_variants_tenant_id_id_key unique (tenant_id, id),
  constraint product_variants_product_fk foreign key (tenant_id, product_id)
    references public.products (tenant_id, id) on delete restrict,
  constraint product_variants_values check (
    (option1_value is null or char_length(option1_value) between 1 and 30)
    and (option2_value is null or (option1_value is not null and char_length(option2_value) between 1 and 30))),
  constraint product_variants_price check (price_minor is null or price_minor between 1 and 10000000000),
  constraint product_variants_sku check (sku is null or char_length(sku) between 1 and 40),
  constraint product_variants_photo check (photo_path is null or app.valid_product_photo(tenant_id, photo_path)),
  -- La garantía: el stock nunca queda negativo ni se reserva más de lo que hay.
  constraint product_variants_stock check (stock_reserved >= 0 and stock_on_hand >= stock_reserved),
  constraint product_variants_position check (position between 0 and 100000)
);
create unique index product_variants_unique_options on public.product_variants (
  product_id, lower(coalesce(option1_value, '') collate "und-x-icu"), lower(coalesce(option2_value, '') collate "und-x-icu"))
  where archived_at is null;
create unique index product_variants_sku_unique on public.product_variants (tenant_id, lower(sku collate "und-x-icu"))
  where sku is not null and archived_at is null;
create index product_variants_product on public.product_variants (product_id, position);

-- ---------------------------------------------------------------------
-- Libro de stock (solo agregado)
-- ---------------------------------------------------------------------
create table public.inventory_movements (
  id             bigint generated always as identity primary key,
  tenant_id      uuid not null references public.tenants (id) on delete restrict,
  variant_id     uuid not null,
  quantity       integer not null,
  kind           text not null,
  order_id       uuid,          -- clave compuesta hacia orders (migración 2810)
  reason         text,
  on_hand_after  integer not null,
  created_by     uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  constraint inventory_movements_variant_fk foreign key (tenant_id, variant_id)
    references public.product_variants (tenant_id, id) on delete restrict,
  constraint inventory_movements_quantity check (quantity <> 0 and abs(quantity) <= 100000),
  constraint inventory_movements_kind check (kind in (
    'initial', 'restock', 'adjustment', 'sale', 'order_cancelled', 'internal_use', 'loss')),
  constraint inventory_movements_sign check (
    (kind in ('initial', 'restock', 'order_cancelled') and quantity > 0)
    or (kind in ('sale', 'internal_use', 'loss') and quantity < 0)
    or kind = 'adjustment'),
  constraint inventory_movements_reason check (
    (reason is null or char_length(reason) between 3 and 200)
    and (kind not in ('adjustment', 'internal_use', 'loss') or reason is not null)),
  constraint inventory_movements_order check ((kind in ('sale', 'order_cancelled')) = (order_id is not null)),
  constraint inventory_movements_after check (on_hand_after >= 0)
);
create index inventory_movements_variant on public.inventory_movements (variant_id, id);
create index inventory_movements_tenant_created on public.inventory_movements (tenant_id, created_at);
create trigger inventory_movements_append_only before update or delete on public.inventory_movements
  for each row execute function app.prevent_mutation();
create trigger inventory_movements_no_truncate before truncate on public.inventory_movements
  for each statement execute function app.prevent_mutation();

-- ---------------------------------------------------------------------
-- Ajustes de la tienda (una fila por estudio) — T12, T17
-- ---------------------------------------------------------------------
create table public.shop_settings (
  tenant_id                   uuid primary key references public.tenants (id) on delete restrict,
  shop_enabled                boolean not null default false,
  pickup_studio_enabled       boolean not null default true,
  pickup_appointment_enabled  boolean not null default true,
  shipping_enabled            boolean not null default false,
  shipping_cost_minor         bigint not null default 0,
  free_shipping_from_minor    bigint,
  shipping_zone_text          text,
  pickup_text                 text,
  order_hold_minutes          smallint not null default 30,
  updated_at                  timestamptz not null default now(),
  constraint shop_settings_shipping_cost check (shipping_cost_minor between 0 and 1000000000),
  constraint shop_settings_free_from check (free_shipping_from_minor is null or free_shipping_from_minor between 1 and 10000000000),
  constraint shop_settings_texts check ((shipping_zone_text is null or char_length(shipping_zone_text) <= 200)
    and (pickup_text is null or char_length(pickup_text) <= 200)),
  constraint shop_settings_hold check (order_hold_minutes between 5 and 120),
  constraint shop_settings_delivery check (not shop_enabled
    or pickup_studio_enabled or pickup_appointment_enabled or shipping_enabled)
);
insert into public.shop_settings (tenant_id) select id from public.tenants on conflict do nothing;

create or replace function app.create_shop_settings() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.shop_settings (tenant_id) values (new.id) on conflict do nothing;
  return null;
end $$;
create trigger tenants_create_shop_settings after insert on public.tenants
  for each row execute function app.create_shop_settings();

-- T17: la tienda se prende solo con Mercado Pago conectado; si se desconecta, se apaga sola.
create or replace function app.check_shop_settings() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.shipping_zone_text := nullif(btrim(new.shipping_zone_text), '');
  new.pickup_text := nullif(btrim(new.pickup_text), '');
  if new.shop_enabled and (tg_op = 'INSERT' or not old.shop_enabled)
     and not coalesce((select s.payments_connected from public.tenant_settings s where s.tenant_id = new.tenant_id), false) then
    raise exception 'Para prender la tienda online primero conectá Mercado Pago' using errcode = '22023';
  end if;
  if new.shop_enabled and not (new.pickup_studio_enabled or new.pickup_appointment_enabled or new.shipping_enabled) then
    raise exception 'Activá al menos una forma de entrega' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger shop_settings_check before insert or update on public.shop_settings
  for each row execute function app.check_shop_settings();
create trigger shop_settings_updated_at before update on public.shop_settings
  for each row execute function app.set_updated_at();

create or replace function app.shop_follow_payments() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.payments_connected and not new.payments_connected then
    update public.shop_settings set shop_enabled = false where tenant_id = new.tenant_id and shop_enabled;
  end if;
  return null;
end $$;
create trigger tenant_settings_shop_follow_payments after update of payments_connected on public.tenant_settings
  for each row execute function app.shop_follow_payments();

-- ---------------------------------------------------------------------
-- Normalización, coherencia y protección del stock
-- ---------------------------------------------------------------------
create or replace function app.slugify(p_text text) returns text
language sql immutable set search_path = '' as $$
  select left(btrim(regexp_replace(
           translate(lower(p_text collate "und-x-icu"), 'áàäâãéèëêíìïîóòöôõúùüûñç', 'aaaaaeeeeiiiiooooouuuunc'),
           '[^a-z0-9]+', '-', 'g'), '-'), 60)
$$;

create or replace function app.normalize_shop_row() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_base text;
  v_slug text;
  v_n    integer := 1;
begin
  if tg_op = 'UPDATE' and new.tenant_id <> old.tenant_id then
    raise exception 'No se puede mover un registro a otro estudio' using errcode = '42501';
  end if;
  case tg_table_name
    when 'product_categories' then
      new.name := btrim(new.name);
    when 'products' then
      new.name := btrim(new.name);
      new.description := nullif(btrim(new.description), '');
      new.option1_name := nullif(btrim(new.option1_name), '');
      new.option2_name := nullif(btrim(new.option2_name), '');
      -- El slug se fija al crear (los links no cambian si se renombra).
      if tg_op = 'INSERT' then
        v_base := coalesce(nullif(app.slugify(new.name), ''), 'producto');
        v_slug := v_base;
        while exists (select 1 from public.products p where p.tenant_id = new.tenant_id and p.slug = v_slug) loop
          v_n := v_n + 1;
          v_slug := left(v_base, 60) || '-' || v_n;
        end loop;
        new.slug := v_slug;
      elsif new.slug is distinct from old.slug then
        raise exception 'La dirección de un producto no cambia' using errcode = '42501';
      end if;
    when 'product_variants' then
      new.option1_value := nullif(btrim(new.option1_value), '');
      new.option2_value := nullif(btrim(new.option2_value), '');
      new.sku := nullif(btrim(new.sku), '');
      if tg_op = 'INSERT' and (new.stock_on_hand <> 0 or new.stock_reserved <> 0) then
        raise exception 'El stock inicial se carga con un movimiento' using errcode = '42501';
      end if;
      if tg_op = 'UPDATE' and new.product_id <> old.product_id then
        raise exception 'Una variante no cambia de producto' using errcode = '42501';
      end if;
      -- Solo app.stock_move cambia lo físico y solo app.*_stock_reservation lo reservado.
      if tg_op = 'UPDATE' and new.stock_on_hand <> old.stock_on_hand
         and coalesce(current_setting('app.stock_move', true), '') <> 'on' then
        raise exception 'El stock se cambia solo con un movimiento' using errcode = '42501';
      end if;
      if tg_op = 'UPDATE' and new.stock_reserved <> old.stock_reserved
         and coalesce(current_setting('app.stock_reserve', true), '') <> 'on' then
        raise exception 'Lo reservado lo cambian solo los pedidos' using errcode = '42501';
      end if;
    else
      null;
  end case;
  return new;
end $$;

create trigger product_categories_normalize before insert or update on public.product_categories
  for each row execute function app.normalize_shop_row();
create trigger products_normalize before insert or update on public.products
  for each row execute function app.normalize_shop_row();
create trigger product_variants_normalize before insert or update on public.product_variants
  for each row execute function app.normalize_shop_row();

create trigger product_categories_updated_at before update on public.product_categories
  for each row execute function app.set_updated_at();
create trigger products_updated_at before update on public.products
  for each row execute function app.set_updated_at();
create trigger product_variants_updated_at before update on public.product_variants
  for each row execute function app.set_updated_at();

-- Coherencia producto ↔ variantes, verificada al final de la transacción (así se puede
-- cambiar el producto y sus variantes juntos): las variantes activas tienen exactamente
-- las características del producto, y un producto activo tiene al menos una variante.
create or replace function app.check_product_variants() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_product uuid;
  v_p       public.products%rowtype;
begin
  if tg_table_name = 'products' then
    v_product := new.id;
  else
    v_product := new.product_id;
  end if;
  select * into v_p from public.products where id = v_product;
  if v_p.id is null then
    return null;
  end if;
  if exists (
    select 1 from public.product_variants v
    where v.product_id = v_p.id and v.archived_at is null
      and ((v_p.option1_name is null) <> (v.option1_value is null)
        or (v_p.option2_name is null) <> (v.option2_value is null))) then
    raise exception 'Cada variante tiene que tener un valor para cada característica del producto' using errcode = '23514';
  end if;
  if v_p.archived_at is null and not exists (
    select 1 from public.product_variants v where v.product_id = v_p.id and v.archived_at is null) then
    raise exception 'El producto tiene que tener al menos una variante' using errcode = '23514';
  end if;
  if v_p.option1_name is null and (
    select count(*) from public.product_variants v where v.product_id = v_p.id and v.archived_at is null) > 1 then
    raise exception 'Un producto sin características tiene una sola variante' using errcode = '23514';
  end if;
  if exists (
    select 1 from public.product_variants v
    where v.product_id = v_p.id and v.archived_at is null and v.photo_path is not null
      and not (v.photo_path = any (v_p.photos))) then
    raise exception 'La foto de una variante tiene que ser una de las fotos del producto' using errcode = '23514';
  end if;
  return null;
end $$;
create constraint trigger products_check_variants after insert or update on public.products
  deferrable initially deferred for each row execute function app.check_product_variants();
create constraint trigger product_variants_check after insert or update on public.product_variants
  deferrable initially deferred for each row execute function app.check_product_variants();

-- Auditoría: categorías y productos completos; de las variantes, lo que no es stock
-- (el stock tiene su propio libro).
create trigger audit_product_categories after insert or update or delete on public.product_categories
  for each row execute function app.audit_row();
create trigger audit_products after insert or update or delete on public.products
  for each row execute function app.audit_row();
create trigger audit_product_variants after insert or update of option1_value, option2_value, price_minor, sku, archived_at
  on public.product_variants for each row execute function app.audit_row();
create trigger audit_shop_settings after insert or update on public.shop_settings
  for each row execute function app.audit_row();

-- ---------------------------------------------------------------------
-- Privilegios y RLS
-- Ver: shop.manage o shop.orders. Categorías: escritura directa con shop.manage.
-- Productos y variantes: solo por funciones (todo o nada); el panel puede cambiar
-- visibilidad, orden, categoría y archivar con shop.manage. Stock: solo funciones.
-- Profesionales, clientas, Cleo Admin y anon: nada.
-- ---------------------------------------------------------------------
revoke all on public.product_categories, public.products, public.product_variants,
              public.inventory_movements, public.shop_settings from anon, authenticated;
grant select on public.product_categories, public.products, public.product_variants,
                public.inventory_movements, public.shop_settings to authenticated;
grant insert (tenant_id, name, position, is_active) on public.product_categories to authenticated;
grant update (name, position, is_active)            on public.product_categories to authenticated;
grant update (category_id, is_visible, position, archived_at) on public.products to authenticated;
grant update (shop_enabled, pickup_studio_enabled, pickup_appointment_enabled, shipping_enabled,
              shipping_cost_minor, free_shipping_from_minor, shipping_zone_text, pickup_text)
  on public.shop_settings to authenticated;
grant all on public.product_categories, public.products, public.product_variants,
             public.inventory_movements, public.shop_settings to service_role;

alter table public.product_categories  enable row level security;
alter table public.products            enable row level security;
alter table public.product_variants    enable row level security;
alter table public.inventory_movements enable row level security;
alter table public.shop_settings       enable row level security;
alter table public.product_categories  force row level security;
alter table public.products            force row level security;
alter table public.product_variants    force row level security;
alter table public.inventory_movements force row level security;
alter table public.shop_settings       force row level security;

create policy product_categories_select on public.product_categories for select to authenticated
  using (app.can_read_shop(tenant_id));
create policy product_categories_insert on public.product_categories for insert to authenticated
  with check (app.can(tenant_id, 'shop.manage'));
create policy product_categories_update on public.product_categories for update to authenticated
  using (app.can(tenant_id, 'shop.manage')) with check (app.can(tenant_id, 'shop.manage'));

create policy products_select on public.products for select to authenticated
  using (app.can_read_shop(tenant_id));
create policy products_update on public.products for update to authenticated
  using (app.can(tenant_id, 'shop.manage')) with check (app.can(tenant_id, 'shop.manage'));

create policy product_variants_select on public.product_variants for select to authenticated
  using (app.can_read_shop(tenant_id));

create policy inventory_movements_select on public.inventory_movements for select to authenticated
  using (app.has_permission(tenant_id, 'shop.manage'));

create policy shop_settings_select on public.shop_settings for select to authenticated
  using (app.can_read_shop(tenant_id));
create policy shop_settings_update on public.shop_settings for update to authenticated
  using (app.can(tenant_id, 'shop.manage')) with check (app.can(tenant_id, 'shop.manage'));

-- ---------------------------------------------------------------------
-- Fotos: la carpeta "products" del bucket "catalog", con shop.manage
-- ---------------------------------------------------------------------
create or replace function app.can_write_catalog_object(p_name text) returns boolean
language sql stable set search_path = '' as $$
  select case
    when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(services|professionals)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$'
      then app.can(split_part(p_name, '/', 1)::uuid, 'services.manage')
    when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/products/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$'
      then app.can(split_part(p_name, '/', 1)::uuid, 'shop.manage')
    else false
  end
$$;

-- ---------------------------------------------------------------------
-- Stock: el único camino para cambiar lo físico
-- ---------------------------------------------------------------------
create or replace function app.stock_move(
  p_variant uuid, p_quantity integer, p_kind text, p_reason text, p_order uuid
) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_var public.product_variants%rowtype;
begin
  select * into v_var from public.product_variants where id = p_variant for update;
  if v_var.id is null then
    raise exception 'Variante inexistente' using errcode = 'P0002';
  end if;
  if v_var.stock_on_hand + p_quantity < v_var.stock_reserved then
    if v_var.stock_on_hand + p_quantity < 0 then
      raise exception 'No hay tantas unidades: quedan %', v_var.stock_on_hand using errcode = '22023';
    end if;
    raise exception 'Hay % unidades reservadas en pedidos esperando pago', v_var.stock_reserved using errcode = '22023';
  end if;
  perform set_config('app.stock_move', 'on', true);
  update public.product_variants set stock_on_hand = stock_on_hand + p_quantity where id = p_variant;
  perform set_config('app.stock_move', '', true);
  insert into public.inventory_movements (tenant_id, variant_id, quantity, kind, order_id, reason, on_hand_after, created_by)
  values (v_var.tenant_id, p_variant, p_quantity, p_kind, p_order, nullif(btrim(p_reason), ''),
          v_var.stock_on_hand + p_quantity, auth.uid());
  return v_var.stock_on_hand + p_quantity;
end $$;
revoke execute on function app.stock_move(uuid, integer, text, text, uuid) from public, anon, authenticated;

-- Panel: sumar mercadería, conteo, uso interno y pérdida (shop.manage).
--   restock: p_quantity > 0 entra · count: p_quantity = lo contado (la base calcula
--   la diferencia) · internal_use / loss: p_quantity > 0 sale.
create or replace function public.adjust_stock(p_variant uuid, p_kind text, p_quantity integer, p_reason text)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_var  public.product_variants%rowtype;
  v_qty  integer;
  v_kind text;
begin
  select * into v_var from public.product_variants where id = p_variant for update;
  if v_var.id is null or not app.can(v_var.tenant_id, 'shop.manage') then
    raise exception 'No tenés permiso para cambiar el stock' using errcode = '42501';
  end if;
  if v_var.archived_at is not null then
    raise exception 'Esa variante está archivada' using errcode = '22023';
  end if;
  if p_quantity is null or p_quantity < 0 or p_quantity > 100000 then
    raise exception 'La cantidad no es válida' using errcode = '22023';
  end if;
  if p_kind = 'restock' then
    v_qty := p_quantity; v_kind := 'restock';
  elsif p_kind = 'count' then
    v_qty := p_quantity - v_var.stock_on_hand; v_kind := 'adjustment';
    if v_qty = 0 then
      return v_var.stock_on_hand;  -- el conteo coincide: nada que registrar
    end if;
  elsif p_kind in ('internal_use', 'loss') then
    v_qty := -p_quantity; v_kind := p_kind;
  else
    raise exception 'Movimiento inválido' using errcode = '22023';
  end if;
  if v_qty = 0 then
    raise exception 'La cantidad tiene que ser mayor que cero' using errcode = '22023';
  end if;
  if v_kind <> 'restock' and (p_reason is null or char_length(btrim(p_reason)) not between 3 and 200) then
    raise exception 'Contanos el motivo (de 3 a 200 caracteres)' using errcode = '22023';
  end if;
  return app.stock_move(p_variant, v_qty, v_kind, case when v_kind = 'restock' then nullif(btrim(p_reason), '') else p_reason end, null);
end $$;
revoke execute on function public.adjust_stock(uuid, text, integer, text) from public, anon;
grant execute on function public.adjust_stock(uuid, text, integer, text) to authenticated;

-- ---------------------------------------------------------------------
-- Guardar un producto con sus variantes: todo o nada (shop.manage)
--   p_data: { category_id, name, description, price_minor, low_stock_threshold,
--             is_visible, option1_name, option2_name, photos: [path…],
--             variants: [{ id?, option1_value, option2_value, price_minor, sku,
--                          photo_path, stock? (solo variantes nuevas) }] }
--   Las variantes activas que no vienen se archivan (nunca se borran). No se puede
--   archivar una variante con unidades reservadas en pedidos esperando pago.
-- ---------------------------------------------------------------------
create or replace function public.save_product(p_tenant uuid, p_product uuid, p_data jsonb)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id      uuid := p_product;
  v_old     public.products%rowtype;
  v_v       jsonb;
  v_vid     uuid;
  v_keep    uuid[] := '{}';
  v_pos     integer := 0;
  v_stock   integer;
  v_photos  text[];
begin
  if not app.can(p_tenant, 'shop.manage') then
    raise exception 'No tenés permiso para editar productos' using errcode = '42501';
  end if;
  if jsonb_typeof(p_data -> 'variants') <> 'array' or jsonb_array_length(p_data -> 'variants') not between 1 and 100 then
    raise exception 'El producto tiene que tener de 1 a 100 variantes' using errcode = '22023';
  end if;
  select coalesce(array_agg(x), '{}') into v_photos from jsonb_array_elements_text(coalesce(p_data -> 'photos', '[]'::jsonb)) x;

  if v_id is null then
    insert into public.products (tenant_id, category_id, name, slug, description, price_minor, option1_name, option2_name,
                                 photos, low_stock_threshold, is_visible, position, created_by)
    values (p_tenant, (p_data ->> 'category_id')::uuid, p_data ->> 'name', 'x', p_data ->> 'description',
            (p_data ->> 'price_minor')::bigint, p_data ->> 'option1_name', p_data ->> 'option2_name', v_photos,
            coalesce((p_data ->> 'low_stock_threshold')::smallint, 2), coalesce((p_data ->> 'is_visible')::boolean, true),
            1000, auth.uid())
    returning id into v_id;
  else
    select * into v_old from public.products where id = v_id and tenant_id = p_tenant for update;
    if v_old.id is null then
      raise exception 'No encontramos el producto' using errcode = 'P0002';
    end if;
    if v_old.archived_at is not null then
      raise exception 'El producto está archivado: restauralo para editarlo' using errcode = '22023';
    end if;
    update public.products
       set category_id = (p_data ->> 'category_id')::uuid, name = p_data ->> 'name',
           description = p_data ->> 'description', price_minor = (p_data ->> 'price_minor')::bigint,
           option1_name = p_data ->> 'option1_name', option2_name = p_data ->> 'option2_name',
           photos = v_photos,
           low_stock_threshold = coalesce((p_data ->> 'low_stock_threshold')::smallint, low_stock_threshold),
           is_visible = coalesce((p_data ->> 'is_visible')::boolean, is_visible)
     where id = v_id;
  end if;

  -- Variantes: primero se archivan las que no vienen (libera sus valores para reusarlos).
  select coalesce(array_agg((v ->> 'id')::uuid), '{}') into v_keep
  from jsonb_array_elements(p_data -> 'variants') v where v ->> 'id' is not null;
  if exists (select 1 from public.product_variants
             where product_id = v_id and archived_at is null and not (id = any (v_keep)) and stock_reserved > 0) then
    raise exception 'Una variante que querés quitar tiene unidades reservadas en pedidos esperando pago' using errcode = '22023';
  end if;
  update public.product_variants set archived_at = now()
   where product_id = v_id and archived_at is null and not (id = any (v_keep));

  for v_v in select * from jsonb_array_elements(p_data -> 'variants') loop
    if v_v ->> 'id' is not null then
      update public.product_variants
         set option1_value = v_v ->> 'option1_value', option2_value = v_v ->> 'option2_value',
             price_minor = (v_v ->> 'price_minor')::bigint, sku = v_v ->> 'sku',
             photo_path = nullif(v_v ->> 'photo_path', ''), position = v_pos, archived_at = null
       where id = (v_v ->> 'id')::uuid and product_id = v_id and tenant_id = p_tenant
      returning id into v_vid;
      if v_vid is null then
        raise exception 'Variante inválida' using errcode = '22023';
      end if;
    else
      insert into public.product_variants (tenant_id, product_id, option1_value, option2_value, price_minor, sku, photo_path, position)
      values (p_tenant, v_id, v_v ->> 'option1_value', v_v ->> 'option2_value', (v_v ->> 'price_minor')::bigint,
              v_v ->> 'sku', nullif(v_v ->> 'photo_path', ''), v_pos)
      returning id into v_vid;
      v_stock := coalesce((v_v ->> 'stock')::integer, 0);
      if v_stock < 0 or v_stock > 100000 then
        raise exception 'El stock inicial no es válido' using errcode = '22023';
      end if;
      if v_stock > 0 then
        perform app.stock_move(v_vid, v_stock, 'initial', null, null);
      end if;
    end if;
    v_pos := v_pos + 1;
  end loop;

  -- Las fotos de variantes que ya no están en el producto se quitan.
  update public.product_variants v set photo_path = null
   where v.product_id = v_id and v.photo_path is not null and not (v.photo_path = any (v_photos));

  -- La coherencia producto ↔ variantes se verifica acá mismo (no al confirmar), así el
  -- error llega con el guardado.
  set constraints public.products_check_variants, public.product_variants_check immediate;
  set constraints public.products_check_variants, public.product_variants_check deferred;
  return v_id;
end $$;
revoke execute on function public.save_product(uuid, uuid, jsonb) from public, anon;
grant execute on function public.save_product(uuid, uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- Tienda pública (por slug, sin ids de estudio). Vacía si la tienda está apagada.
-- Nunca el stock exacto (T4): "in_stock", "low" con las unidades (si quedan pocas)
-- o "out".
-- ---------------------------------------------------------------------
create or replace function app.shop_tenant(p_slug text) returns uuid
language sql stable security definer set search_path = '' as $$
  select t.id from public.tenants t join public.shop_settings s on s.tenant_id = t.id
  where t.slug = lower(btrim(p_slug)) and t.status in ('trial', 'active', 'past_due') and s.shop_enabled
$$;
revoke execute on function app.shop_tenant(text) from public, anon, authenticated;

create or replace function app.variant_availability(p_available integer, p_threshold smallint) returns jsonb
language sql immutable set search_path = '' as $$
  select case
    when p_available <= 0 then jsonb_build_object('state', 'out')
    when p_available <= p_threshold then jsonb_build_object('state', 'low', 'left', p_available)
    else jsonb_build_object('state', 'in_stock')
  end
$$;

create or replace function app.public_product_json(p public.products, p_full boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  with vars as (
    select v.*, coalesce(v.price_minor, p.price_minor) as eff_price,
           greatest(v.stock_on_hand - v.stock_reserved, 0) as available
    from public.product_variants v
    where v.product_id = p.id and v.archived_at is null
  )
  select jsonb_build_object(
    'id', p.id,
    'slug', p.slug,
    'name', p.name,
    'category_id', p.category_id,
    'price_minor', (select min(eff_price) from vars),
    'price_is_from', (select count(distinct eff_price) > 1 from vars),
    'photo_path', p.photos[1],
    'availability', app.variant_availability((select coalesce(max(available), 0) from vars)::integer, p.low_stock_threshold),
    'has_options', p.option1_name is not null,
    'single_variant_id', case when p.option1_name is null then (select id from vars limit 1) end
  ) || case when not p_full then '{}'::jsonb else jsonb_build_object(
    'description', p.description,
    'photos', to_jsonb(p.photos),
    'option1_name', p.option1_name,
    'option2_name', p.option2_name,
    'variants', coalesce((select jsonb_agg(jsonb_build_object(
        'id', v.id,
        'option1_value', v.option1_value,
        'option2_value', v.option2_value,
        'price_minor', v.eff_price,
        'photo_path', v.photo_path,
        'availability', app.variant_availability(v.available, p.low_stock_threshold),
        'max_quantity', least(v.available, 10)
      ) order by v.position, v.created_at) from vars v), '[]'::jsonb)
  ) end
$$;
revoke execute on function app.public_product_json(public.products, boolean) from public, anon, authenticated;

create or replace function public.get_public_shop(p_slug text)
returns jsonb
language sql stable security definer set search_path = '' as $$
  with t as (
    select t.id, t.currency from public.tenants t where t.id = app.shop_tenant(p_slug)
  ),
  cats as (
    select c.* from public.product_categories c join t on t.id = c.tenant_id where c.is_active
  ),
  prods as (
    select p.*, app.public_product_json(p, false) as j
    from public.products p join t on t.id = p.tenant_id
    where p.is_visible and p.archived_at is null
      and (p.category_id is null or p.category_id in (select id from cats))
  )
  select case when not exists (select 1 from t) then null else jsonb_build_object(
    'currency', (select currency from t),
    'categories', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.position, c.name)
      from cats c where exists (select 1 from prods p where p.category_id = c.id)), '[]'::jsonb),
    -- Los agotados van al final (T4)
    'products', coalesce((
      select jsonb_agg(p.j order by (p.j -> 'availability' ->> 'state') = 'out', p.position, p.name)
      from prods p), '[]'::jsonb)
  ) end
$$;
revoke execute on function public.get_public_shop(text) from public;
grant execute on function public.get_public_shop(text) to anon, authenticated;

create or replace function public.get_public_product(p_slug text, p_product_slug text)
returns jsonb
language sql stable security definer set search_path = '' as $$
  select app.public_product_json(p, true) || jsonb_build_object('category_name', c.name)
  from public.products p
  left join public.product_categories c on c.id = p.category_id
  where p.tenant_id = app.shop_tenant(p_slug) and p.slug = lower(btrim(p_product_slug))
    and p.is_visible and p.archived_at is null and (c.id is null or c.is_active)
$$;
revoke execute on function public.get_public_product(text, text) from public;
grant execute on function public.get_public_product(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Panel: productos con su stock (shop.manage o shop.orders, solo lectura)
-- ---------------------------------------------------------------------
create or replace function public.list_products(p_tenant uuid)
returns table (
  id uuid, name text, slug text, category_id uuid, category_name text, price_minor bigint,
  price_is_from boolean, photo_path text, is_visible boolean, archived_at timestamptz, sort_position integer,
  low_stock_threshold smallint, variant_count integer, on_hand integer, reserved integer, available integer,
  low_variants integer, out_variants integer
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not app.can_read_shop(p_tenant) then
    raise exception 'No tenés permiso para ver los productos' using errcode = '42501';
  end if;
  return query
  select p.id, p.name, p.slug, p.category_id, c.name, min(coalesce(v.price_minor, p.price_minor)),
         count(distinct coalesce(v.price_minor, p.price_minor)) > 1, p.photos[1], p.is_visible, p.archived_at, p.position,
         p.low_stock_threshold, count(v.id)::integer,
         coalesce(sum(v.stock_on_hand), 0)::integer, coalesce(sum(v.stock_reserved), 0)::integer,
         coalesce(sum(v.stock_on_hand - v.stock_reserved), 0)::integer,
         count(*) filter (where v.stock_on_hand - v.stock_reserved between 1 and p.low_stock_threshold)::integer,
         count(*) filter (where v.stock_on_hand - v.stock_reserved <= 0)::integer
  from public.products p
  left join public.product_categories c on c.id = p.category_id
  left join public.product_variants v on v.product_id = p.id and v.archived_at is null
  where p.tenant_id = p_tenant
  group by p.id, c.name, c.position
  order by p.archived_at nulls first, c.position nulls last, p.position, p.name;
end $$;
revoke execute on function public.list_products(uuid) from public, anon;
grant execute on function public.list_products(uuid) to authenticated;

-- Variantes con stock bajo (T18): disponible entre 1 y el umbral, o sin stock.
create or replace function public.low_stock_variants(p_tenant uuid)
returns table (variant_id uuid, product_id uuid, product_name text, option1_value text, option2_value text,
               available integer, threshold smallint)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not app.can_read_shop(p_tenant) then
    raise exception 'No tenés permiso para ver el stock' using errcode = '42501';
  end if;
  return query
  select v.id, p.id, p.name, v.option1_value, v.option2_value, (v.stock_on_hand - v.stock_reserved), p.low_stock_threshold
  from public.product_variants v join public.products p on p.id = v.product_id
  where p.tenant_id = p_tenant and p.archived_at is null and v.archived_at is null
    and v.stock_on_hand - v.stock_reserved <= p.low_stock_threshold
  order by (v.stock_on_hand - v.stock_reserved), p.name;
end $$;
revoke execute on function public.low_stock_variants(uuid) from public, anon;
grant execute on function public.low_stock_variants(uuid) to authenticated;
