-- =====================================================================
-- Datos comunes de los tests de transferencias (Sprint 9).
-- Uso: \ir lib/setup.sql, lib/sprint6.sql, lib/shop.sql, lib/cash.sql y después este.
--
-- Lavalle ofrece Mercado Pago y transferencia (alias lavalle.barber). Helpers:
--   tests.receipt(pago, n): "sube" un archivo al bucket (como el servidor) y devuelve la ruta.
--   tests.sha(n): una huella sha256 distinta por número.
--   tests.tp(reserva | pedido): el pago por transferencia activo.
-- =====================================================================
\set CBU_OK '''2850590940090418135201'''

:as_owner_a
select public.save_transfer_account(:A, 'Barbería Lavalle SRL', 'lavalle.barber', :CBU_OK, 'Banco Galicia');
select public.set_payment_methods(:A, true, true);

:as_super
create function tests.sha(n int) returns text language sql immutable as $$
  select md5('a' || n) || md5('b' || n)
$$;
grant execute on function tests.sha(int) to authenticated;

-- El archivo en el bucket (el servidor lo sube con la sesión del cliente; acá directo)
create function tests.receipt(p_transfer uuid, n int, p_ext text default 'jpg') returns text
language plpgsql security definer as $$
declare v_path text;
begin
  select t.tenant_id || '/' || t.id || '/' || lpad(to_hex(n), 8, '0') || '-0000-4000-a000-000000000000.' || p_ext
    into v_path from public.transfer_payments t where t.id = p_transfer;
  insert into storage.objects (bucket_id, name) values ('transfer-receipts', v_path);
  return v_path;
end $$;
grant execute on function tests.receipt(uuid, int, text) to authenticated;

create function tests.tp(p_target uuid) returns uuid language sql security definer as $$
  select id from public.transfer_payments
  where (appointment_id = p_target or order_id = p_target) and status in ('awaiting_receipt', 'verifying')
$$;
grant execute on function tests.tp(uuid) to authenticated;

create function tests.code_of(p_appt uuid) returns text language sql security definer as $$
  select code from public.appointments where id = p_appt
$$;
grant execute on function tests.code_of(uuid) to authenticated;
