-- =====================================================================
-- NAVA · Migración 0110 (Sprint 9) · Pagos por transferencia y comprobantes
-- docs/sprint-9-plan.md T4–T9, T12, T16
--
--   * transfer_payments: cada pago por transferencia de una seña o de un pedido, con el
--     monto fijo y la foto de los datos que vio el cliente (T4).
--       awaiting_receipt → verifying → confirmed | rejected
--       verifying → awaiting_receipt  ("pedir otro comprobante", T7)
--       awaiting_receipt → expired | cancelled | rejected
--     Uno solo activo por reserva o pedido. Los estados solo avanzan (trigger).
--   * transfer_receipts: los comprobantes (solo agregado), con la huella sha256 para
--     avisar si el mismo archivo ya se usó (T8). Bucket PRIVADO transfer-receipts.
--   * transfer_events: historial de cada pago (solo agregado).
--   * Nadie escribe directo: todo por las funciones de la migración 0120.
-- =====================================================================

create table public.transfer_payments (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references public.tenants (id) on delete restrict,
  appointment_id       uuid,
  order_id             uuid,
  client_profile_id    uuid not null,
  amount_minor         bigint not null,
  currency             char(3) not null,
  account_snapshot     jsonb not null,
  status               text not null default 'awaiting_receipt',
  hold_until           timestamptz,
  submitted_at         timestamptz,
  resubmit_reason      text,
  resubmit_count       smallint not null default 0,
  decided_at           timestamptz,
  decided_by           uuid references auth.users (id) on delete set null,
  reject_reason        text,
  reject_note          text,
  refund_status        text,
  refund_amount_minor  bigint,
  refund_requested_at  timestamptz,
  refund_done_at       timestamptz,
  refund_done_by       uuid references auth.users (id) on delete set null,
  created_by           uuid references auth.users (id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint transfer_payments_tenant_id_id_key unique (tenant_id, id),
  constraint transfer_payments_appointment_fk foreign key (tenant_id, appointment_id)
    references public.appointments (tenant_id, id) on delete restrict,
  constraint transfer_payments_order_fk foreign key (tenant_id, order_id)
    references public.orders (tenant_id, id) on delete restrict,
  constraint transfer_payments_client_fk foreign key (tenant_id, client_profile_id)
    references public.client_profiles (tenant_id, id) on delete restrict,
  constraint transfer_payments_target check ((appointment_id is null) <> (order_id is null)),
  constraint transfer_payments_amount check (amount_minor between 1 and 10000000000),
  constraint transfer_payments_status check (status in (
    'awaiting_receipt', 'verifying', 'confirmed', 'rejected', 'expired', 'cancelled')),
  constraint transfer_payments_snapshot check (
    jsonb_typeof(account_snapshot) = 'object' and account_snapshot ? 'holder_name'
    and (account_snapshot ? 'alias' or account_snapshot ? 'cbu')),
  constraint transfer_payments_hold check (status <> 'awaiting_receipt' or hold_until is not null),
  constraint transfer_payments_submitted check (status <> 'verifying' or submitted_at is not null),
  constraint transfer_payments_resubmit check (
    (resubmit_reason is null or char_length(resubmit_reason) between 3 and 200)
    and resubmit_count between 0 and 20),
  constraint transfer_payments_decided check (
    (status in ('confirmed', 'rejected')) = (decided_at is not null)),
  constraint transfer_payments_reject check (
    (status = 'rejected') = (reject_reason is not null)
    and (reject_reason is null or reject_reason in ('not_received', 'amount_mismatch', 'wrong_receipt', 'other'))
    and (reject_note is null or char_length(reject_note) between 3 and 200)
    and (reject_reason is distinct from 'other' or reject_note is not null)),
  constraint transfer_payments_refund check (
    (refund_status is null and refund_amount_minor is null and refund_requested_at is null and refund_done_at is null)
    or (status = 'confirmed' and refund_status = 'pending' and refund_amount_minor between 1 and amount_minor
        and refund_requested_at is not null and refund_done_at is null)
    or (status = 'confirmed' and refund_status = 'done' and refund_amount_minor between 1 and amount_minor
        and refund_requested_at is not null and refund_done_at is not null))
);
-- Uno solo activo por reserva o pedido
create unique index transfer_payments_one_active_appointment on public.transfer_payments (appointment_id)
  where status in ('awaiting_receipt', 'verifying');
create unique index transfer_payments_one_active_order on public.transfer_payments (order_id)
  where status in ('awaiting_receipt', 'verifying');
-- Una sola confirmada por reserva o pedido
create unique index transfer_payments_one_confirmed_appointment on public.transfer_payments (appointment_id)
  where status = 'confirmed';
create unique index transfer_payments_one_confirmed_order on public.transfer_payments (order_id)
  where status = 'confirmed';
create index transfer_payments_tenant_status on public.transfer_payments (tenant_id, status, submitted_at);
create index transfer_payments_client on public.transfer_payments (client_profile_id, status);
create index transfer_payments_refund on public.transfer_payments (tenant_id) where refund_status = 'pending';

create trigger transfer_payments_updated_at before update on public.transfer_payments
  for each row execute function app.set_updated_at();

-- Lo acordado no cambia y los estados solo avanzan.
create or replace function app.guard_transfer_payment() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_ok boolean;
begin
  if tg_op = 'DELETE' then
    raise exception 'Los pagos por transferencia no se borran' using errcode = '42501';
  end if;
  if (new.id, new.tenant_id, new.appointment_id, new.order_id, new.client_profile_id, new.amount_minor,
      new.currency, new.account_snapshot, new.created_by, new.created_at)
     is distinct from
     (old.id, old.tenant_id, old.appointment_id, old.order_id, old.client_profile_id, old.amount_minor,
      old.currency, old.account_snapshot, old.created_by, old.created_at) then
    raise exception 'Lo acordado en un pago por transferencia no se puede modificar' using errcode = '42501';
  end if;
  if old.status in ('confirmed', 'rejected')
     and (new.decided_at, new.decided_by, new.reject_reason, new.reject_note)
         is distinct from (old.decided_at, old.decided_by, old.reject_reason, old.reject_note) then
    raise exception 'La decisión sobre una transferencia no se puede cambiar' using errcode = '42501';
  end if;
  if old.refund_status = 'done' and (new.refund_status, new.refund_amount_minor, new.refund_done_at)
     is distinct from (old.refund_status, old.refund_amount_minor, old.refund_done_at) then
    raise exception 'Una devolución hecha no se puede cambiar' using errcode = '42501';
  end if;
  if old.refund_status = 'pending' and new.refund_status is distinct from old.refund_status and new.refund_status <> 'done' then
    raise exception 'Una devolución pendiente solo se puede marcar hecha' using errcode = '42501';
  end if;
  if old.refund_status is not null and new.refund_amount_minor is distinct from old.refund_amount_minor then
    raise exception 'El monto de una devolución no se puede cambiar' using errcode = '42501';
  end if;
  if new.status is distinct from old.status then
    v_ok := case old.status
      when 'awaiting_receipt' then new.status in ('verifying', 'expired', 'cancelled', 'rejected')
      when 'verifying' then new.status in ('awaiting_receipt', 'confirmed', 'rejected')
      else false
    end;
    if not v_ok then
      raise exception 'Cambio de estado no permitido: % → %', old.status, new.status using errcode = '22023';
    end if;
  end if;
  return new;
end $$;
create trigger transfer_payments_guard before update or delete on public.transfer_payments
  for each row execute function app.guard_transfer_payment();
create trigger transfer_payments_no_truncate before truncate on public.transfer_payments
  for each statement execute function app.prevent_mutation();

comment on table public.transfer_payments is
  'Pagos por transferencia (señas y pedidos). Los confirma a mano quien tiene payments.verify, después de ver la plata.';

-- ---------------------------------------------------------------------
-- Comprobantes (T8)
-- ---------------------------------------------------------------------
-- "<tenant>/<pago>/<uuid>.<ext>"
create or replace function app.valid_transfer_receipt_path(p_tenant uuid, p_transfer uuid, p_path text) returns boolean
language sql immutable set search_path = '' as $$
  select p_path ~ ('^' || p_tenant::text || '/' || p_transfer::text
    || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp|pdf)$')
$$;

create table public.transfer_receipts (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references public.tenants (id) on delete restrict,
  transfer_payment_id  uuid not null,
  path                 text not null,
  mime                 text not null,
  size_bytes           integer not null,
  sha256               text not null,
  uploaded_by          uuid references auth.users (id) on delete set null,
  created_at           timestamptz not null default now(),
  constraint transfer_receipts_payment_fk foreign key (tenant_id, transfer_payment_id)
    references public.transfer_payments (tenant_id, id) on delete restrict,
  constraint transfer_receipts_path check (app.valid_transfer_receipt_path(tenant_id, transfer_payment_id, path)),
  constraint transfer_receipts_mime check (mime in ('image/png', 'image/jpeg', 'image/webp', 'application/pdf')),
  constraint transfer_receipts_size check (size_bytes between 1 and 3145728),
  constraint transfer_receipts_sha check (sha256 ~ '^[0-9a-f]{64}$')
);
create unique index transfer_receipts_path on public.transfer_receipts (path);
create index transfer_receipts_payment on public.transfer_receipts (transfer_payment_id, created_at);
create index transfer_receipts_hash on public.transfer_receipts (tenant_id, sha256);
create trigger transfer_receipts_append_only before update or delete on public.transfer_receipts
  for each row execute function app.prevent_mutation();
create trigger transfer_receipts_no_truncate before truncate on public.transfer_receipts
  for each statement execute function app.prevent_mutation();

-- ---------------------------------------------------------------------
-- Historial (solo agregado)
-- ---------------------------------------------------------------------
create table public.transfer_events (
  id                   bigint generated always as identity primary key,
  tenant_id            uuid not null references public.tenants (id) on delete restrict,
  transfer_payment_id  uuid not null,
  kind                 text not null,
  detail               jsonb not null default '{}'::jsonb,
  actor_user_id        uuid,
  created_at           timestamptz not null default now(),
  constraint transfer_events_payment_fk foreign key (tenant_id, transfer_payment_id)
    references public.transfer_payments (tenant_id, id) on delete restrict,
  constraint transfer_events_kind check (kind in (
    'started', 'receipt_added', 'submitted', 'resubmit_requested', 'confirmed', 'late_confirmed',
    'rejected', 'expired', 'cancelled', 'refund_requested', 'refund_done'))
);
create index transfer_events_payment on public.transfer_events (transfer_payment_id, id);
create trigger transfer_events_append_only before update or delete on public.transfer_events
  for each row execute function app.prevent_mutation();
create trigger transfer_events_no_truncate before truncate on public.transfer_events
  for each statement execute function app.prevent_mutation();

create or replace function app.transfer_event(p_transfer uuid, p_kind text, p_detail jsonb default '{}'::jsonb)
returns void
language sql security definer set search_path = '' as $$
  insert into public.transfer_events (tenant_id, transfer_payment_id, kind, detail, actor_user_id)
  select t.tenant_id, t.id, p_kind, coalesce(p_detail, '{}'::jsonb), auth.uid()
  from public.transfer_payments t where t.id = p_transfer
$$;
revoke execute on function app.transfer_event(uuid, text, jsonb) from public, anon, authenticated;

-- Los cambios de estado quedan en el historial (también los que hace un trigger).
create or replace function app.log_transfer_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('expired', 'cancelled') then
    perform app.transfer_event(new.id, new.status);
  end if;
  return null;
end $$;
create trigger transfer_payments_log_status after update of status on public.transfer_payments
  for each row when (old.status is distinct from new.status) execute function app.log_transfer_status();

-- ---------------------------------------------------------------------
-- Privilegios y RLS: el equipo lee con cash.read o payments.verify; el cliente, solo
-- por funciones. NAVA Admin y anon, nada.
-- ---------------------------------------------------------------------
revoke all on public.transfer_payments, public.transfer_receipts, public.transfer_events from anon, authenticated;
grant select on public.transfer_payments, public.transfer_receipts, public.transfer_events to authenticated;
grant all on public.transfer_payments, public.transfer_receipts, public.transfer_events to service_role;

alter table public.transfer_payments enable row level security;
alter table public.transfer_payments force row level security;
alter table public.transfer_receipts enable row level security;
alter table public.transfer_receipts force row level security;
alter table public.transfer_events enable row level security;
alter table public.transfer_events force row level security;

create policy transfer_payments_select on public.transfer_payments for select to authenticated
  using (app.has_permission(tenant_id, 'cash.read') or app.has_permission(tenant_id, 'payments.verify'));
create policy transfer_receipts_select on public.transfer_receipts for select to authenticated
  using (app.has_permission(tenant_id, 'cash.read') or app.has_permission(tenant_id, 'payments.verify'));
create policy transfer_events_select on public.transfer_events for select to authenticated
  using (app.has_permission(tenant_id, 'cash.read') or app.has_permission(tenant_id, 'payments.verify'));

-- ---------------------------------------------------------------------
-- Bucket privado. Sube el cliente dueño del pago (mientras espera comprobante o se
-- verifica); leen ella y el equipo con cash.read / payments.verify. Nadie cambia ni
-- borra (no hay políticas de update/delete).
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('transfer-receipts', 'transfer-receipts', false, 3145728,
        array['image/png', 'image/jpeg', 'image/webp', 'application/pdf'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- El pago al que apunta un archivo del bucket (o null si el nombre no tiene la forma)
create or replace function app.transfer_receipt_payment(p_name text) returns uuid
language sql immutable set search_path = '' as $$
  select case when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/'
              then split_part(p_name, '/', 2)::uuid end
$$;

create or replace function app.transfer_receipt_access(p_name text, p_write boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.transfer_payments t
    where t.id = app.transfer_receipt_payment(p_name)
      and app.valid_transfer_receipt_path(t.tenant_id, t.id, p_name)
      and (
        (exists (select 1 from public.client_profiles c where c.id = t.client_profile_id and c.user_id = auth.uid())
         and (not p_write or t.status in ('awaiting_receipt', 'verifying')))
        or (not p_write and (app.has_permission(t.tenant_id, 'cash.read') or app.has_permission(t.tenant_id, 'payments.verify')))
      ))
$$;
revoke execute on function app.transfer_receipt_access(text, boolean) from public, anon;
grant execute on function app.transfer_receipt_access(text, boolean) to authenticated;

create policy transfer_receipts_bucket_select on storage.objects for select to authenticated
  using (bucket_id = 'transfer-receipts' and app.transfer_receipt_access(name, false));
create policy transfer_receipts_bucket_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'transfer-receipts' and app.transfer_receipt_access(name, true));
