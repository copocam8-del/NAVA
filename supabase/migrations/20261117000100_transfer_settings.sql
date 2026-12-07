-- =====================================================================
-- NAVA · Migración 0100 (Sprint 9) · Medios de pago: Mercado Pago y/o transferencia
-- docs/sprint-9-plan.md T1–T4, T10, T19, T20
--
--   * Cada barbería elige qué ofrece: Mercado Pago, transferencia o los dos
--     (tenant_settings.mercadopago_enabled / transfer_enabled). Solo se cambian con
--     set_payment_methods (payments.manage).
--   * transfer_accounts: alias/CBU/titular de la barbería (uno por barbería). Se escribe solo
--     con save_transfer_account; el cliente nunca lee la tabla (ve la foto guardada en
--     su pago, migración 0110).
--   * Las reservas online y la tienda piden "al menos un medio listo" (app.payments_ready):
--     Mercado Pago prendido y conectado, o transferencia prendida (con datos).
--     Si se apaga el último medio listo, se apagan solas (como al desconectar MP).
--   * Permiso nuevo payments.verify (confirmar o rechazar transferencias): dueño y encargado.
--   * Las barberías que ya existen quedan con Mercado Pago prendido y transferencia apagada.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Permiso nuevo (T10)
-- ---------------------------------------------------------------------
insert into public.permissions (code, module, description) values
  ('payments.verify', 'payments', 'Confirmar o rechazar pagos por transferencia (después de ver la plata en la cuenta)')
on conflict (code) do nothing;
insert into public.role_permissions (role_id, permission_code)
select r.id, 'payments.verify' from public.roles r
where r.tenant_id is null and r.key in ('owner', 'manager')
on conflict do nothing;

-- ---------------------------------------------------------------------
-- Formato de los datos bancarios (T3)
-- ---------------------------------------------------------------------
-- CBU/CVU: 22 dígitos con sus dos dígitos verificadores (bloque de 8 y bloque de 14).
create or replace function app.valid_cbu(p_cbu text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  w1 int[] := array[7, 1, 3, 9, 7, 1, 3];
  w2 int[] := array[3, 9, 7, 1, 3, 9, 7, 1, 3, 9, 7, 1, 3];
  s int := 0;
  i int;
begin
  if p_cbu is null or p_cbu !~ '^[0-9]{22}$' then
    return false;
  end if;
  for i in 1..7 loop
    s := s + substr(p_cbu, i, 1)::int * w1[i];
  end loop;
  if (10 - s % 10) % 10 <> substr(p_cbu, 8, 1)::int then
    return false;
  end if;
  s := 0;
  for i in 1..13 loop
    s := s + substr(p_cbu, 8 + i, 1)::int * w2[i];
  end loop;
  return (10 - s % 10) % 10 = substr(p_cbu, 22, 1)::int;
end $$;

-- Alias: de 6 a 20 letras, números, puntos o guiones.
create or replace function app.valid_alias(p_alias text) returns boolean
language sql immutable set search_path = '' as $$
  select p_alias is not null and p_alias ~ '^[A-Za-z0-9.-]{6,20}$'
$$;

-- ---------------------------------------------------------------------
-- Datos para transferir (uno por barbería)
-- ---------------------------------------------------------------------
create table public.transfer_accounts (
  tenant_id    uuid primary key references public.tenants (id) on delete restrict,
  holder_name  text not null,
  alias        text,
  cbu          text,
  bank_name    text,
  updated_by   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint transfer_accounts_holder check (char_length(holder_name) between 2 and 80 and holder_name = btrim(holder_name)),
  constraint transfer_accounts_alias check (alias is null or app.valid_alias(alias)),
  constraint transfer_accounts_cbu check (cbu is null or app.valid_cbu(cbu)),
  constraint transfer_accounts_one check (alias is not null or cbu is not null),
  constraint transfer_accounts_bank check (bank_name is null or (char_length(bank_name) between 2 and 60 and bank_name = btrim(bank_name)))
);
create trigger transfer_accounts_updated_at before update on public.transfer_accounts
  for each row execute function app.set_updated_at();
create trigger transfer_accounts_no_delete before delete on public.transfer_accounts
  for each row execute function app.prevent_mutation();

revoke all on public.transfer_accounts from anon, authenticated;
grant select on public.transfer_accounts to authenticated;
grant all on public.transfer_accounts to service_role;
alter table public.transfer_accounts enable row level security;
alter table public.transfer_accounts force row level security;
create policy transfer_accounts_select on public.transfer_accounts for select to authenticated
  using (app.has_permission(tenant_id, 'payments.manage') or app.has_permission(tenant_id, 'payments.verify')
         or app.has_permission(tenant_id, 'settings.manage'));

-- ---------------------------------------------------------------------
-- Medios que ofrece la barbería (T1, T20)
-- ---------------------------------------------------------------------
alter table public.tenant_settings
  add column mercadopago_enabled boolean not null default true,
  add column transfer_enabled    boolean not null default false;

-- ¿Puede cobrar la seña online? (con una fila de ajustes)
create or replace function app.settings_payments_ready(s public.tenant_settings) returns boolean
language sql stable set search_path = '' as $$
  select (s.mercadopago_enabled and s.payments_connected) or s.transfer_enabled
$$;

create or replace function app.payments_ready(p_tenant uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select app.settings_payments_ready(s) from public.tenant_settings s where s.tenant_id = p_tenant), false)
$$;
revoke execute on function app.payments_ready(uuid) from public, anon, authenticated;

-- B10 (redefinida): las reservas online piden al menos un medio listo; si se apaga el
-- último, se apagan solas. La transferencia necesita los datos cargados.
create or replace function app.check_online_booking() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.transfer_enabled and (tg_op = 'INSERT' or not old.transfer_enabled)
     and not exists (select 1 from public.transfer_accounts a where a.tenant_id = new.tenant_id) then
    raise exception 'Para ofrecer transferencia primero cargá el alias o el CBU y el titular' using errcode = '22023';
  end if;
  if new.online_booking_enabled and not app.settings_payments_ready(new) then
    if tg_op = 'UPDATE' and app.settings_payments_ready(old) then
      new.online_booking_enabled := false;
    else
      raise exception 'Para activar las reservas online primero elegí cómo cobrar la seña: conectá Mercado Pago o activá las transferencias'
        using errcode = '22023';
    end if;
  end if;
  return new;
end $$;

-- T17 del Sprint 7 (redefinida): la tienda también pide al menos un medio listo.
create or replace function app.check_shop_settings() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.shipping_zone_text := nullif(btrim(new.shipping_zone_text), '');
  new.pickup_text := nullif(btrim(new.pickup_text), '');
  if new.shop_enabled and (tg_op = 'INSERT' or not old.shop_enabled)
     and not coalesce((select app.settings_payments_ready(s) from public.tenant_settings s where s.tenant_id = new.tenant_id), false) then
    raise exception 'Para prender la tienda online primero elegí cómo cobrar: conectá Mercado Pago o activá las transferencias'
      using errcode = '22023';
  end if;
  if new.shop_enabled and not (new.pickup_studio_enabled or new.pickup_appointment_enabled or new.shipping_enabled) then
    raise exception 'Activá al menos una forma de entrega' using errcode = '22023';
  end if;
  return new;
end $$;

create or replace function app.shop_follow_payments() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if app.settings_payments_ready(old) and not app.settings_payments_ready(new) then
    update public.shop_settings set shop_enabled = false where tenant_id = new.tenant_id and shop_enabled;
  end if;
  return null;
end $$;
drop trigger tenant_settings_shop_follow_payments on public.tenant_settings;
create trigger tenant_settings_shop_follow_payments
  after update of payments_connected, mercadopago_enabled, transfer_enabled on public.tenant_settings
  for each row execute function app.shop_follow_payments();

-- ---------------------------------------------------------------------
-- Panel: cargar los datos y elegir los medios (payments.manage)
-- ---------------------------------------------------------------------
create or replace function public.save_transfer_account(
  p_tenant uuid, p_holder_name text, p_alias text, p_cbu text, p_bank_name text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_old    public.transfer_accounts%rowtype;
  v_holder text := app.clean_text(p_holder_name);
  v_alias  text := nullif(btrim(coalesce(p_alias, '')), '');
  v_cbu    text := nullif(regexp_replace(coalesce(p_cbu, ''), '[\s-]', '', 'g'), '');
  v_bank   text := app.clean_text(p_bank_name);
begin
  if not app.can(p_tenant, 'payments.manage') then
    raise exception 'Solo el dueño puede cambiar los datos para transferencias' using errcode = '42501';
  end if;
  if v_holder is null or char_length(v_holder) not between 2 and 80 then
    raise exception 'Escribí el nombre del titular de la cuenta (de 2 a 80 caracteres)' using errcode = '22023';
  end if;
  if v_alias is null and v_cbu is null then
    raise exception 'Cargá el alias o el CBU/CVU (conviene cargar los dos)' using errcode = '22023';
  end if;
  if v_alias is not null and not app.valid_alias(v_alias) then
    raise exception 'El alias tiene que tener de 6 a 20 letras, números, puntos o guiones' using errcode = '22023';
  end if;
  if v_cbu is not null and not app.valid_cbu(v_cbu) then
    raise exception 'El CBU/CVU no es válido: tiene que tener 22 números. Revisalo, puede haber un número mal escrito' using errcode = '22023';
  end if;
  if v_bank is not null and char_length(v_bank) not between 2 and 60 then
    raise exception 'El banco o billetera puede tener de 2 a 60 caracteres' using errcode = '22023';
  end if;

  select * into v_old from public.transfer_accounts where tenant_id = p_tenant for update;
  insert into public.transfer_accounts (tenant_id, holder_name, alias, cbu, bank_name, updated_by)
  values (p_tenant, v_holder, v_alias, v_cbu, v_bank, auth.uid())
  on conflict (tenant_id) do update
    set holder_name = excluded.holder_name, alias = excluded.alias, cbu = excluded.cbu,
        bank_name = excluded.bank_name, updated_by = excluded.updated_by;
  perform app.write_audit(p_tenant, 'payments.transfer_account_saved', 'transfer_account', p_tenant::text,
    case when v_old.tenant_id is null then null
         else jsonb_build_object('holder_name', v_old.holder_name, 'alias', v_old.alias, 'cbu', v_old.cbu, 'bank_name', v_old.bank_name) end,
    jsonb_build_object('holder_name', v_holder, 'alias', v_alias, 'cbu', v_cbu, 'bank_name', v_bank));
end $$;
revoke execute on function public.save_transfer_account(uuid, text, text, text, text) from public, anon;
grant execute on function public.save_transfer_account(uuid, text, text, text, text) to authenticated;

create or replace function public.set_payment_methods(p_tenant uuid, p_mercadopago boolean, p_transfer boolean)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.can(p_tenant, 'payments.manage') then
    raise exception 'Solo el dueño puede elegir los medios de pago' using errcode = '42501';
  end if;
  if p_mercadopago is null or p_transfer is null then
    raise exception 'Elegí qué medios de pago ofrecés' using errcode = '22023';
  end if;
  update public.tenant_settings
     set mercadopago_enabled = p_mercadopago, transfer_enabled = p_transfer
   where tenant_id = p_tenant;
end $$;
revoke execute on function public.set_payment_methods(uuid, boolean, boolean) from public, anon;
grant execute on function public.set_payment_methods(uuid, boolean, boolean) to authenticated;

-- Lo que ve la pantalla "Medios de pago"
create or replace function public.get_payment_methods(p_tenant uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (app.has_permission(p_tenant, 'payments.manage') or app.has_permission(p_tenant, 'settings.manage')) then
    raise exception 'No tenés permiso para ver los pagos de la barbería' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
      'mercadopago_enabled', s.mercadopago_enabled, 'transfer_enabled', s.transfer_enabled,
      'payments_connected', s.payments_connected, 'ready', app.settings_payments_ready(s),
      'online_booking_enabled', s.online_booking_enabled,
      'account', (select jsonb_build_object('holder_name', a.holder_name, 'alias', a.alias, 'cbu', a.cbu,
                                            'bank_name', a.bank_name, 'updated_at', a.updated_at)
                  from public.transfer_accounts a where a.tenant_id = p_tenant))
    from public.tenant_settings s where s.tenant_id = p_tenant);
end $$;
revoke execute on function public.get_payment_methods(uuid) from public, anon;
grant execute on function public.get_payment_methods(uuid) to authenticated;

-- Sitio público: qué medios puede elegir el cliente (sin datos de la cuenta).
create or replace function public.get_payment_options(p_slug text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'mercadopago', s.mercadopago_enabled and s.payments_connected,
    'transfer', s.transfer_enabled)
  from public.tenants t join public.tenant_settings s on s.tenant_id = t.id
  where t.slug = lower(btrim(p_slug)) and t.status in ('trial', 'active', 'past_due')
$$;
revoke execute on function public.get_payment_options(text) from public;
grant execute on function public.get_payment_options(text) to anon, authenticated;
