-- =====================================================================
-- NAVA · Migración 2900 · Caja: libro de movimientos, cajas del día y categorías
-- Épica 11 (FIN-01 a FIN-04, FIN-06) · docs/sprint-8-plan.md K1–K23
--
--   * cash_movements: UN libro de solo agregado con toda la plata de la barbería (K1):
--     lo cobrado en la barbería y lo de Mercado Pago online. Signo: + entra, − sale.
--     Nunca se edita ni se borra: se anula con otro movimiento al revés (reversal).
--     El saldo a favor usado se anota con el medio client_credit y no suma a la caja.
--   * cash_sessions: la caja del día (K8). Una sola abierta por barbería; si se cerró y hay
--     que cobrar algo más ese día, se vuelve a abrir (otra caja del mismo día). Lo
--     cobrado en la barbería siempre pertenece a la caja abierta; lo online, a ninguna.
--   * cash_session_counts: la foto del cierre por medio (K10–K12). No cambia nunca.
--   * cash_categories: gastos, retiros y otros ingresos, editables (K16).
--   * cash_receipts: comprobantes en un bucket PRIVADO (K18).
--   * appointment_price_adjustments: adicionales y descuentos al cobrar (K4), sin tocar
--     lo acordado de la reserva.
--   * Permisos (K22): cash.manage (cobrar), cash.expenses, cash.close y cash.discount.
--   * Sin escrituras directas: todo por funciones (migraciones 2910–2940).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Permisos (K22) y descuentos solo dueño y encargado
-- ---------------------------------------------------------------------
insert into public.permissions (code, module, description) values
  ('cash.expenses', 'cash', 'Registrar gastos, ingresos y retiros de la caja'),
  ('cash.close',    'cash', 'Cerrar la caja, anular movimientos y ajustar'),
  ('cash.discount', 'cash', 'Hacer descuentos al cobrar un turno')
on conflict (code) do nothing;
update public.permissions set description = 'Cobrar en la barbería, abrir la caja y devolver'
 where code = 'cash.manage';
update public.permissions set description = 'Ver la caja y sus movimientos'
 where code = 'cash.read';

insert into public.role_permissions (role_id, permission_code)
select r.id, p.code from public.roles r
cross join (values ('cash.expenses'), ('cash.close'), ('cash.discount')) as p(code)
where r.tenant_id is null and r.key in ('owner', 'manager')
on conflict do nothing;

-- ---------------------------------------------------------------------
-- Medios de pago
-- ---------------------------------------------------------------------
-- En la barbería (se registran a mano y se cuentan al cerrar)
create or replace function app.is_studio_method(p_method text) returns boolean
language sql immutable set search_path = '' as $$
  select p_method in ('cash', 'transfer', 'debit_card', 'credit_card', 'mercadopago_studio')
$$;

-- ---------------------------------------------------------------------
-- Categorías (K16)
-- ---------------------------------------------------------------------
create table public.cash_categories (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants (id) on delete restrict,
  kind         text not null,
  name         text not null,
  system_key   text,
  position     integer not null default 0,
  archived_at  timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint cash_categories_tenant_id_id_key unique (tenant_id, id),
  constraint cash_categories_kind check (kind in ('expense', 'withdrawal', 'income')),
  constraint cash_categories_name check (char_length(btrim(name)) between 2 and 40 and name = btrim(name)),
  constraint cash_categories_system_key check (system_key is null or system_key in ('close_withdrawal')),
  constraint cash_categories_system_not_archived check (system_key is null or archived_at is null),
  constraint cash_categories_position check (position between 0 and 100000)
);
create unique index cash_categories_tenant_name
  on public.cash_categories (tenant_id, kind, lower(name collate "und-x-icu"));
create unique index cash_categories_tenant_system
  on public.cash_categories (tenant_id, system_key) where system_key is not null;

create trigger cash_categories_updated_at before update on public.cash_categories
  for each row execute function app.set_updated_at();

-- Las de NAVA no se renombran, no cambian de tipo y no se archivan.
create or replace function app.guard_cash_category() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Las categorías de la caja no se borran: se archivan' using errcode = '42501';
  end if;
  if new.tenant_id <> old.tenant_id or new.kind <> old.kind
     or new.system_key is distinct from old.system_key
     or (old.system_key is not null and (new.name <> old.name or new.archived_at is not null)) then
    raise exception 'Esta categoría no se puede cambiar' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger cash_categories_guard before update or delete on public.cash_categories
  for each row execute function app.guard_cash_category();

-- Categorías por defecto de una barbería (idempotente)
create or replace function app.seed_cash_categories(p_tenant uuid) returns void
language sql security definer set search_path = '' as $$
  insert into public.cash_categories (tenant_id, kind, name, system_key, position)
  select p_tenant, c.kind, c.name, c.system_key, c.position
  from (values
    ('expense', 'Insumos', null, 1), ('expense', 'Alquiler', null, 2),
    ('expense', 'Luz, agua e internet', null, 3), ('expense', 'Sueldos', null, 4),
    ('expense', 'Impuestos', null, 5), ('expense', 'Mantenimiento', null, 6),
    ('expense', 'Publicidad', null, 7), ('expense', 'Comisiones bancarias', null, 8),
    ('expense', 'Otros gastos', null, 9),
    ('withdrawal', 'Retiro al cerrar', 'close_withdrawal', 0),
    ('withdrawal', 'Retiro de efectivo', null, 1), ('withdrawal', 'Retiro del dueño', null, 2),
    ('withdrawal', 'Depósito en el banco', null, 3), ('withdrawal', 'Cambio', null, 4),
    ('income', 'Aporte del dueño', null, 1), ('income', 'Otros ingresos', null, 2)
  ) as c(kind, name, system_key, position)
  on conflict do nothing
$$;
revoke execute on function app.seed_cash_categories(uuid) from public, anon, authenticated;

select app.seed_cash_categories(id) from public.tenants;

create or replace function app.tenant_cash_categories() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform app.seed_cash_categories(new.id);
  return null;
end $$;
create trigger tenants_create_cash_categories after insert on public.tenants
  for each row execute function app.tenant_cash_categories();

-- ---------------------------------------------------------------------
-- La caja del día (K8, K9, K13)
-- ---------------------------------------------------------------------
create table public.cash_sessions (
  id                      uuid primary key default gen_random_uuid(),
  tenant_id               uuid not null references public.tenants (id) on delete restrict,
  business_date           date not null,
  status                  text not null default 'open',
  currency                char(3) not null,
  opened_at               timestamptz not null default now(),
  opened_by               uuid references auth.users (id) on delete set null,
  opening_cash_minor      bigint not null,
  expected_opening_minor  bigint,             -- lo que quedó en el cierre anterior (null = primera caja)
  opening_note            text,
  closed_at               timestamptz,
  closed_by               uuid references auth.users (id) on delete set null,
  closing_note            text,
  cash_counted_minor      bigint,
  cash_withdrawn_minor    bigint,
  cash_left_minor         bigint,
  constraint cash_sessions_tenant_id_id_key unique (tenant_id, id),
  constraint cash_sessions_status check (status in ('open', 'closed')),
  constraint cash_sessions_amounts check (
    opening_cash_minor between 0 and 10000000000
    and (expected_opening_minor is null or expected_opening_minor >= 0)),
  constraint cash_sessions_notes check (
    (opening_note is null or char_length(opening_note) between 1 and 200)
    and (closing_note is null or char_length(closing_note) between 1 and 200)),
  constraint cash_sessions_closed_shape check (
    (status = 'open' and closed_at is null and closed_by is null and cash_counted_minor is null
       and cash_withdrawn_minor is null and cash_left_minor is null and closing_note is null)
    or (status = 'closed' and closed_at is not null and cash_counted_minor >= 0
       and cash_withdrawn_minor >= 0 and cash_left_minor >= 0
       and cash_counted_minor = cash_withdrawn_minor + cash_left_minor))
);
-- Una sola caja abierta por barbería
create unique index cash_sessions_one_open on public.cash_sessions (tenant_id) where status = 'open';
create index cash_sessions_tenant_date on public.cash_sessions (tenant_id, business_date desc);

-- Una caja cerrada no cambia nunca; abierta → cerrada es el único cambio posible.
create or replace function app.guard_cash_session() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Las cajas no se borran' using errcode = '42501';
  end if;
  if old.status = 'closed' then
    raise exception 'Una caja cerrada no se puede modificar: las correcciones van como ajuste' using errcode = '42501';
  end if;
  if new.status <> 'closed'
     or (new.id, new.tenant_id, new.business_date, new.currency, new.opened_at, new.opened_by,
         new.opening_cash_minor, new.expected_opening_minor, new.opening_note)
        is distinct from
        (old.id, old.tenant_id, old.business_date, old.currency, old.opened_at, old.opened_by,
         old.opening_cash_minor, old.expected_opening_minor, old.opening_note) then
    raise exception 'Una caja abierta solo se puede cerrar' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger cash_sessions_guard before update or delete on public.cash_sessions
  for each row execute function app.guard_cash_session();
create trigger cash_sessions_no_truncate before truncate on public.cash_sessions
  for each statement execute function app.prevent_mutation();

-- ---------------------------------------------------------------------
-- Foto del cierre por medio (K10–K12)
-- ---------------------------------------------------------------------
create table public.cash_session_counts (
  tenant_id         uuid not null references public.tenants (id) on delete restrict,
  session_id        uuid not null,
  method            text not null,
  expected_minor    bigint not null,
  counted_minor     bigint not null,
  difference_minor  bigint not null,
  blind             boolean not null default false,
  created_at        timestamptz not null default now(),
  primary key (session_id, method),
  constraint cash_session_counts_session_fk foreign key (tenant_id, session_id)
    references public.cash_sessions (tenant_id, id) on delete restrict,
  constraint cash_session_counts_method check (app.is_studio_method(method)),
  constraint cash_session_counts_amounts check (
    counted_minor between 0 and 10000000000 and abs(expected_minor) <= 10000000000
    and difference_minor = counted_minor - expected_minor),
  constraint cash_session_counts_blind check (not blind or method = 'cash')
);
create trigger cash_session_counts_append_only before update or delete on public.cash_session_counts
  for each row execute function app.prevent_mutation();
create trigger cash_session_counts_no_truncate before truncate on public.cash_session_counts
  for each statement execute function app.prevent_mutation();

-- ---------------------------------------------------------------------
-- Libro de movimientos (K1, K14, K19)
-- ---------------------------------------------------------------------
create table public.cash_movements (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references public.tenants (id) on delete restrict,
  session_id           uuid,
  kind                 text not null,
  method               text not null,
  amount_minor         bigint not null,
  currency             char(3) not null,
  fee_minor            bigint,
  occurred_at          timestamptz not null default now(),
  local_date           date not null,
  appointment_id       uuid,
  order_id             uuid,
  payment_id           uuid,
  refund_id            uuid references public.payment_refunds (id) on delete restrict,
  client_profile_id    uuid,
  professional_id      uuid,
  category_id          uuid,
  description          text,
  receipt_date         date,
  reversal_of          uuid,
  corrects_session_id  uuid,
  reason               text,
  before_cash          boolean not null default false,
  created_by           uuid references auth.users (id) on delete set null,
  created_at           timestamptz not null default now(),

  constraint cash_movements_tenant_id_id_key unique (tenant_id, id),
  constraint cash_movements_session_fk foreign key (tenant_id, session_id)
    references public.cash_sessions (tenant_id, id) on delete restrict,
  constraint cash_movements_corrects_fk foreign key (tenant_id, corrects_session_id)
    references public.cash_sessions (tenant_id, id) on delete restrict,
  constraint cash_movements_appointment_fk foreign key (tenant_id, appointment_id)
    references public.appointments (tenant_id, id) on delete restrict,
  constraint cash_movements_order_fk foreign key (tenant_id, order_id)
    references public.orders (tenant_id, id) on delete restrict,
  constraint cash_movements_payment_fk foreign key (tenant_id, payment_id)
    references public.payments (tenant_id, id) on delete restrict,
  constraint cash_movements_client_fk foreign key (tenant_id, client_profile_id)
    references public.client_profiles (tenant_id, id) on delete restrict,
  constraint cash_movements_professional_fk foreign key (tenant_id, professional_id)
    references public.professionals (tenant_id, id) on delete restrict,
  constraint cash_movements_category_fk foreign key (tenant_id, category_id)
    references public.cash_categories (tenant_id, id) on delete restrict,
  constraint cash_movements_reversal_fk foreign key (tenant_id, reversal_of)
    references public.cash_movements (tenant_id, id) on delete restrict,
  constraint cash_movements_reversal_once unique (reversal_of),

  constraint cash_movements_kind check (kind in (
    'deposit_online', 'shop_sale_online', 'refund_online', 'chargeback',
    'deposit_in_studio', 'refund_in_studio', 'appointment_payment', 'credit_used',
    'income', 'expense', 'withdrawal', 'cash_difference', 'adjustment', 'reversal')),
  constraint cash_movements_method check (
    app.is_studio_method(method) or method in ('mercadopago_online', 'client_credit')),
  constraint cash_movements_amount check (amount_minor <> 0 and abs(amount_minor) <= 10000000000),
  constraint cash_movements_fee check (fee_minor is null or (fee_minor >= 0 and kind in ('deposit_online', 'shop_sale_online'))),
  constraint cash_movements_texts check (
    (description is null or char_length(description) between 1 and 200)
    and (reason is null or char_length(reason) between 3 and 200)),

  -- Lo online: Mercado Pago, sin caja, con el pago.
  constraint cash_movements_online_shape check (
    (kind in ('deposit_online', 'shop_sale_online', 'refund_online', 'chargeback'))
      = (method = 'mercadopago_online')
    and (method <> 'mercadopago_online' or (session_id is null and payment_id is not null))),
  constraint cash_movements_online_kinds check (
    (kind <> 'deposit_online' or (amount_minor > 0 and appointment_id is not null))
    and (kind <> 'shop_sale_online' or (amount_minor > 0 and order_id is not null))
    and (kind <> 'refund_online' or amount_minor < 0)),
  -- Lo de la barbería: siempre en una caja (salvo lo importado de antes de la caja, K20).
  constraint cash_movements_studio_session check (
    not app.is_studio_method(method) or session_id is not null or before_cash),
  constraint cash_movements_before_cash check (
    not before_cash or (session_id is null and kind in ('deposit_in_studio', 'refund_in_studio'))),
  constraint cash_movements_studio_kinds check (
    (kind <> 'deposit_in_studio' or (amount_minor > 0 and appointment_id is not null and app.is_studio_method(method)))
    and (kind <> 'refund_in_studio' or (amount_minor < 0 and appointment_id is not null and app.is_studio_method(method)))
    and (kind <> 'appointment_payment' or (amount_minor > 0 and appointment_id is not null and session_id is not null
                                           and (app.is_studio_method(method) or method = 'client_credit')))
    and (kind <> 'income' or (amount_minor > 0 and category_id is not null and description is not null and app.is_studio_method(method)))
    and (kind <> 'expense' or (amount_minor < 0 and category_id is not null and description is not null and app.is_studio_method(method)))
    and (kind <> 'withdrawal' or (amount_minor < 0 and category_id is not null and app.is_studio_method(method)))
    and (kind <> 'cash_difference' or (reason is not null and app.is_studio_method(method)))
    and (kind <> 'adjustment' or (reason is not null and corrects_session_id is not null and app.is_studio_method(method)))),
  -- Saldo a favor (K5): usado en la seña de una reserva (credit_used, informativo) o como
  -- medio de pago al cobrar el turno (appointment_payment con client_credit). Nunca suma a la caja.
  constraint cash_movements_credit_shape check (
    (method <> 'client_credit' or kind in ('credit_used', 'appointment_payment', 'reversal'))
    and (kind <> 'credit_used' or (method = 'client_credit' and appointment_id is not null))),
  constraint cash_movements_reversal_shape check (
    (kind = 'reversal') = (reversal_of is not null)
    and (kind <> 'reversal' or (reason is not null and session_id is not null))),
  constraint cash_movements_receipt_date check (receipt_date is null or kind in ('income', 'expense', 'withdrawal'))
);
create index cash_movements_tenant_date on public.cash_movements (tenant_id, local_date, occurred_at);
create index cash_movements_session on public.cash_movements (session_id) where session_id is not null;
create index cash_movements_appointment on public.cash_movements (appointment_id) where appointment_id is not null;
create index cash_movements_order on public.cash_movements (order_id) where order_id is not null;
create index cash_movements_payment on public.cash_movements (payment_id) where payment_id is not null;
create index cash_movements_corrects on public.cash_movements (corrects_session_id) where corrects_session_id is not null;
-- Idempotencia (K19): un aviso repetido de Mercado Pago no duplica nada.
create unique index cash_movements_one_online_income on public.cash_movements (payment_id)
  where kind in ('deposit_online', 'shop_sale_online');
create unique index cash_movements_one_deposit_in_studio on public.cash_movements (appointment_id)
  where kind = 'deposit_in_studio';

comment on table public.cash_movements is
  'Libro de caja de la barbería. Solo agregado: se corrige con una anulación (reversal) o un ajuste.';

-- Completa la fecha de la barbería y la moneda; lo de la barbería solo entra en la caja
-- ABIERTA de la misma barbería (también protege contra una función con un error).
create or replace function app.prepare_cash_movement() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_tz  text;
  v_cur char(3);
  v_status text;
begin
  select t.timezone, t.currency into v_tz, v_cur from public.tenants t where t.id = new.tenant_id;
  new.currency := coalesce(new.currency, v_cur);
  if new.currency <> v_cur then
    raise exception 'La moneda no es la de la barbería' using errcode = '22023';
  end if;
  new.local_date := (new.occurred_at at time zone v_tz)::date;
  new.created_at := clock_timestamp();
  if new.session_id is not null then
    select s.status into v_status from public.cash_sessions s where s.id = new.session_id for share;
    if v_status is distinct from 'open' then
      raise exception 'La caja está cerrada' using errcode = '22023';
    end if;
  end if;
  return new;
end $$;
create trigger cash_movements_prepare before insert on public.cash_movements
  for each row execute function app.prepare_cash_movement();
create trigger cash_movements_append_only before update or delete on public.cash_movements
  for each row execute function app.prevent_mutation();
create trigger cash_movements_no_truncate before truncate on public.cash_movements
  for each statement execute function app.prevent_mutation();

-- ---------------------------------------------------------------------
-- Comprobantes (K18): bucket privado, uno por movimiento, no se cambian
-- ---------------------------------------------------------------------
create or replace function app.valid_receipt_path(p_tenant uuid, p_path text) returns boolean
language sql immutable set search_path = '' as $$
  select p_path ~ ('^' || p_tenant::text
    || '/receipts/[0-9]{4}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp|pdf)$')
$$;

create table public.cash_receipts (
  tenant_id    uuid not null references public.tenants (id) on delete restrict,
  movement_id  uuid not null,
  path         text not null,
  mime         text not null,
  size_bytes   integer not null,
  created_by   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  primary key (movement_id),
  constraint cash_receipts_movement_fk foreign key (tenant_id, movement_id)
    references public.cash_movements (tenant_id, id) on delete restrict,
  constraint cash_receipts_path check (app.valid_receipt_path(tenant_id, path)),
  constraint cash_receipts_mime check (mime in ('image/png', 'image/jpeg', 'image/webp', 'application/pdf')),
  constraint cash_receipts_size check (size_bytes between 1 and 2097152)
);
create unique index cash_receipts_path on public.cash_receipts (path);
create trigger cash_receipts_append_only before update or delete on public.cash_receipts
  for each row execute function app.prevent_mutation();
create trigger cash_receipts_no_truncate before truncate on public.cash_receipts
  for each statement execute function app.prevent_mutation();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 2097152, array['image/png', 'image/jpeg', 'image/webp', 'application/pdf'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- "<tenant>/receipts/<año>/<uuid>.<ext>": se sube con cash.expenses o cash.manage y se
-- lee con cash.read. Nadie lo cambia ni lo borra (no hay políticas de update/delete).
create or replace function app.receipt_tenant(p_name text) returns uuid
language sql immutable set search_path = '' as $$
  select case when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/receipts/'
              then split_part(p_name, '/', 1)::uuid end
$$;

create policy receipts_select on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and app.receipt_tenant(name) is not null
         and app.has_permission(app.receipt_tenant(name), 'cash.read'));
create policy receipts_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts' and app.receipt_tenant(name) is not null
              and app.valid_receipt_path(app.receipt_tenant(name), name)
              and (app.can(app.receipt_tenant(name), 'cash.expenses') or app.can(app.receipt_tenant(name), 'cash.manage')));

-- ---------------------------------------------------------------------
-- Adicionales y descuentos al cobrar (K4)
-- ---------------------------------------------------------------------
create table public.appointment_price_adjustments (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants (id) on delete restrict,
  appointment_id  uuid not null,
  kind            text not null,
  amount_minor    bigint not null,
  description     text not null,
  created_by      uuid references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  constraint appointment_price_adjustments_appointment_fk foreign key (tenant_id, appointment_id)
    references public.appointments (tenant_id, id) on delete restrict,
  constraint appointment_price_adjustments_kind check (kind in ('extra', 'discount')),
  constraint appointment_price_adjustments_amount check (amount_minor between 1 and 10000000000),
  constraint appointment_price_adjustments_description check (
    (kind = 'extra' and char_length(description) between 1 and 80)
    or (kind = 'discount' and char_length(description) between 3 and 200))
);
create index appointment_price_adjustments_appointment on public.appointment_price_adjustments (appointment_id);
create trigger appointment_price_adjustments_append_only before update or delete on public.appointment_price_adjustments
  for each row execute function app.prevent_mutation();
create trigger appointment_price_adjustments_no_truncate before truncate on public.appointment_price_adjustments
  for each statement execute function app.prevent_mutation();

-- ---------------------------------------------------------------------
-- Saldo a favor como medio de pago (K5) e historial del turno
-- ---------------------------------------------------------------------
alter table public.client_credit_entries
  add column cash_movement_id uuid,
  add constraint client_credit_entries_cash_movement_fk foreign key (tenant_id, cash_movement_id)
    references public.cash_movements (tenant_id, id) on delete restrict;

alter table public.client_credit_entries drop constraint client_credit_entries_kind;
alter table public.client_credit_entries add constraint client_credit_entries_kind check (kind in (
  'cancellation_credit', 'studio_cancellation_credit', 'manual_credit', 'no_show_credit',
  'used_in_booking', 'used_in_payment', 'manual_debit', 'expired',
  'returned_from_booking', 'returned_from_payment'));
alter table public.client_credit_entries drop constraint client_credit_entries_shape;
alter table public.client_credit_entries add constraint client_credit_entries_shape check (
  (kind in ('cancellation_credit', 'studio_cancellation_credit', 'manual_credit', 'no_show_credit')
     and amount_minor > 0 and expires_at is not null and lot_id is null)
  or (kind in ('used_in_booking', 'used_in_payment', 'manual_debit', 'expired')
     and amount_minor < 0 and expires_at is null and lot_id is not null)
  or (kind in ('returned_from_booking', 'returned_from_payment')
     and amount_minor > 0 and expires_at is null and lot_id is not null));
alter table public.client_credit_entries drop constraint client_credit_entries_booking;
alter table public.client_credit_entries add constraint client_credit_entries_booking check (
  kind not in ('cancellation_credit', 'studio_cancellation_credit', 'no_show_credit', 'used_in_booking',
               'returned_from_booking', 'used_in_payment', 'returned_from_payment')
  or appointment_id is not null);
alter table public.client_credit_entries add constraint client_credit_entries_payment_movement check (
  (kind in ('used_in_payment', 'returned_from_payment')) = (cash_movement_id is not null));

alter table public.appointment_events drop constraint appointment_events_type;
alter table public.appointment_events add constraint appointment_events_type check (event_type in (
  'created', 'confirmed', 'cancelled', 'expired', 'rescheduled', 'completed', 'no_show',
  'deposit_paid', 'deposit_paid_offline', 'deposit_credit', 'deposit_transferred',
  'deposit_refunded', 'payment_disputed', 'refunded_offline',
  'checked_in', 'started', 'no_show_corrected', 'rescheduled_in', 'credit_returned',
  'payment_collected', 'payment_reversed', 'price_adjusted'));

-- ---------------------------------------------------------------------
-- Privilegios y RLS: solo lectura, todo se escribe por funciones
-- ---------------------------------------------------------------------
revoke all on public.cash_categories, public.cash_sessions, public.cash_session_counts,
  public.cash_movements, public.cash_receipts, public.appointment_price_adjustments from anon, authenticated;
grant select on public.cash_categories, public.cash_sessions, public.cash_session_counts,
  public.cash_movements, public.cash_receipts, public.appointment_price_adjustments to authenticated;
grant all on public.cash_categories, public.cash_sessions, public.cash_session_counts,
  public.cash_movements, public.cash_receipts, public.appointment_price_adjustments to service_role;

alter table public.cash_categories enable row level security;
alter table public.cash_categories force row level security;
alter table public.cash_sessions enable row level security;
alter table public.cash_sessions force row level security;
alter table public.cash_session_counts enable row level security;
alter table public.cash_session_counts force row level security;
alter table public.cash_movements enable row level security;
alter table public.cash_movements force row level security;
alter table public.cash_receipts enable row level security;
alter table public.cash_receipts force row level security;
alter table public.appointment_price_adjustments enable row level security;
alter table public.appointment_price_adjustments force row level security;

-- Ver la caja: cash.read de la propia barbería. Las categorías también con cash.expenses.
-- El barbero, el cliente y NAVA Admin no ven nada.
create policy cash_categories_select on public.cash_categories for select to authenticated
  using (app.has_permission(tenant_id, 'cash.read') or app.has_permission(tenant_id, 'cash.expenses'));
create policy cash_sessions_select on public.cash_sessions for select to authenticated
  using (app.has_permission(tenant_id, 'cash.read'));
create policy cash_session_counts_select on public.cash_session_counts for select to authenticated
  using (app.has_permission(tenant_id, 'cash.read'));
create policy cash_movements_select on public.cash_movements for select to authenticated
  using (app.has_permission(tenant_id, 'cash.read'));
create policy cash_receipts_select on public.cash_receipts for select to authenticated
  using (app.has_permission(tenant_id, 'cash.read'));
create policy appointment_price_adjustments_select on public.appointment_price_adjustments for select to authenticated
  using (app.has_permission(tenant_id, 'cash.read'));
