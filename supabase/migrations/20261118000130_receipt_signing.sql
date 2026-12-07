-- =====================================================================
-- Sprint 10 · paso 9 (S8, D15): firma del servidor en los comprobantes.
--
-- El tipo real del archivo, la compresión y el hash (para avisar «comprobante repetido») los
-- hace el servidor de la app. Sin esta traba, alguien con la clave pública podía subir directo a
-- Storage y registrar el comprobante con un hash inventado. Ahora el servidor firma con HMAC
--     transferencia | ruta | hash | tipo | tamaño      (comprobantes de transferencia)
--     caja | barbería | ruta | tipo | tamaño            (comprobantes de caja)
-- con una clave que solo conocen la app (RECEIPT_SIGNING_KEY) y la base (Vault: cleo_receipt_key).
-- Sin firma válida, no se registra. Sin clave cargada, no se acepta ningún comprobante.
--
-- Las funciones de antes pasan al esquema `app` como *_base (sin grants) y las públicas las
-- envuelven con el parámetro nuevo p_signature.
-- =====================================================================

-- Clave de firma: del Vault de Supabase. En la base local de los tests (sin Vault), de
-- `app.receipt_key` (solo se usa si el esquema vault no existe).
create or replace function app.receipt_signing_key() returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v text;
begin
  begin
    execute $q$select decrypted_secret from vault.decrypted_secrets where name = 'cleo_receipt_key' limit 1$q$ into v;
  exception when invalid_schema_name or undefined_table then
    v := nullif(current_setting('app.receipt_key', true), '');
  end;
  return v;
end $$;
revoke execute on function app.receipt_signing_key() from public, anon, authenticated;

create or replace function app.receipt_signature_ok(p_message text, p_signature text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_key text := app.receipt_signing_key();
begin
  if v_key is null or length(v_key) < 32 or p_signature is null or p_signature !~ '^[0-9a-f]{64}$' then
    return false;
  end if;
  return encode(extensions.hmac(convert_to(p_message, 'UTF8'), convert_to(v_key, 'UTF8'), 'sha256'), 'hex') = p_signature;
end $$;
revoke execute on function app.receipt_signature_ok(text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Transferencias
-- ---------------------------------------------------------------------
alter function public.submit_transfer_receipt(text, uuid, text, text, integer, text) rename to submit_transfer_receipt_base;
alter function public.submit_transfer_receipt_base(text, uuid, text, text, integer, text) set schema app;
revoke execute on function app.submit_transfer_receipt_base(text, uuid, text, text, integer, text) from public, anon, authenticated;

create or replace function public.submit_transfer_receipt(
  p_slug text, p_transfer uuid, p_path text, p_mime text, p_size integer, p_sha256 text, p_signature text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not app.receipt_signature_ok(
       concat_ws('|', 'transfer', p_transfer::text, p_path, lower(coalesce(p_sha256, '')), p_mime, p_size::text),
       lower(p_signature)) then
    raise exception 'No pudimos verificar el comprobante. Volvé a subirlo desde la página de tu reserva o pedido.' using errcode = '22023';
  end if;
  return app.submit_transfer_receipt_base(p_slug, p_transfer, p_path, p_mime, p_size, p_sha256);
end $$;
revoke execute on function public.submit_transfer_receipt(text, uuid, text, text, integer, text, text) from public, anon;
grant execute on function public.submit_transfer_receipt(text, uuid, text, text, integer, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- Caja
-- ---------------------------------------------------------------------
alter function public.attach_cash_receipt(uuid, uuid, text, text, integer) rename to attach_cash_receipt_base;
alter function public.attach_cash_receipt_base(uuid, uuid, text, text, integer) set schema app;
revoke execute on function app.attach_cash_receipt_base(uuid, uuid, text, text, integer) from public, anon, authenticated;

create or replace function public.attach_cash_receipt(
  p_tenant uuid, p_movement uuid, p_path text, p_mime text, p_size integer, p_signature text
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.receipt_signature_ok(concat_ws('|', 'cash', p_tenant::text, p_path, p_mime, p_size::text), lower(p_signature)) then
    raise exception 'No pudimos verificar el comprobante. Volvé a subirlo.' using errcode = '22023';
  end if;
  perform app.attach_cash_receipt_base(p_tenant, p_movement, p_path, p_mime, p_size);
end $$;
revoke execute on function public.attach_cash_receipt(uuid, uuid, text, text, integer, text) from public, anon;
grant execute on function public.attach_cash_receipt(uuid, uuid, text, text, integer, text) to authenticated;
