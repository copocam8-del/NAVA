-- =====================================================================
-- Cleo · Migración 0140 (Sprint 9) · Carpeta del comprobante de la clienta
--
--   El servidor (con la sesión de la clienta) pide la carpeta de su pago para subir el
--   archivo al bucket privado "<estudio>/<pago>/" y después llama a
--   submit_transfer_receipt. Solo si el pago es suyo y todavía acepta comprobantes.
--   El resultado no se muestra en pantalla (lleva ids internos).
-- =====================================================================
create or replace function public.transfer_upload_prefix(p_slug text, p_transfer uuid) returns text
language sql stable security definer set search_path = '' as $$
  select t.tenant_id::text || '/' || t.id::text || '/'
  from public.transfer_payments t
  join public.tenants tn on tn.id = t.tenant_id
  join public.client_profiles c on c.id = t.client_profile_id
  where t.id = p_transfer and tn.slug = lower(btrim(p_slug)) and c.user_id = auth.uid()
    and t.status in ('awaiting_receipt', 'verifying')
$$;
revoke execute on function public.transfer_upload_prefix(text, uuid) from public, anon;
grant execute on function public.transfer_upload_prefix(text, uuid) to authenticated;
