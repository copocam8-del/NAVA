-- =====================================================================
-- NAVA · Migración 2850 · Clientes con email y contraseña
-- docs/acceso-clientas-plan.md (A4, A7)
--
--   * Límite de intentos propio (ingresar, registrarse, recuperar), por email y por IP,
--     además de los de Supabase Auth. Se guarda solo un hash (SHA-256 de tipo + clave),
--     nunca el email ni la IP. La tabla no tiene políticas ni grants: solo la usan las
--     funciones svc_auth_* con la clave de servidor (service_role). Así nadie puede
--     bloquear a otra persona llenando su contador desde el navegador.
--   * ensure_client_profile (redefinida, 1000): al crear o vincular la ficha completa el
--     teléfono con el de la cuenta (lo carga el registro con email), si es válido y la
--     ficha no tenía.
-- =====================================================================

create table public.auth_rate_limits (
  key_hash      text primary key,
  attempts      integer not null default 0,
  window_start  timestamptz not null default now(),
  blocked_until timestamptz,
  constraint auth_rate_limits_hash check (key_hash ~ '^[0-9a-f]{64}$'),
  constraint auth_rate_limits_attempts check (attempts >= 0)
);
create index auth_rate_limits_window on public.auth_rate_limits (window_start);
comment on table public.auth_rate_limits is
  'Límite de intentos de acceso de clientes (hash de tipo+email o tipo+IP). Solo funciones svc_auth_*.';

revoke all on public.auth_rate_limits from anon, authenticated;
grant all on public.auth_rate_limits to service_role;
alter table public.auth_rate_limits enable row level security;
alter table public.auth_rate_limits force row level security;
-- Sin políticas: solo service_role (que no pasa por RLS) a través de las funciones.

-- Segundos de espera que quedan para alguna de estas claves (0 = puede intentar).
create or replace function public.svc_auth_blocked(p_keys text[])
returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(max(ceil(extract(epoch from (r.blocked_until - now()))))::integer, 0)
  from public.auth_rate_limits r
  where r.key_hash = any (p_keys) and r.blocked_until > now()
$$;

-- Registra un intento para cada clave: [{key, max, window_seconds}]. Si una clave pasa
-- su máximo dentro de su ventana, queda bloqueada por esa ventana. Devuelve los segundos
-- de espera resultantes (0 = el intento cuenta pero no bloquea).
create or replace function public.svc_auth_hit(p_hits jsonb)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_hit   jsonb;
  v_key   text;
  v_max   integer;
  v_win   interval;
  v_row   public.auth_rate_limits%rowtype;
begin
  if jsonb_typeof(p_hits) <> 'array' or jsonb_array_length(p_hits) not between 1 and 5 then
    raise exception 'Intentos inválidos' using errcode = '22023';
  end if;
  for v_hit in select * from jsonb_array_elements(p_hits) loop
    v_key := v_hit ->> 'key';
    v_max := (v_hit ->> 'max')::integer;
    v_win := make_interval(secs => (v_hit ->> 'window_seconds')::integer);
    if v_key !~ '^[0-9a-f]{64}$' or v_max not between 1 and 1000 or v_win not between interval '1 minute' and interval '1 day' then
      raise exception 'Intento inválido' using errcode = '22023';
    end if;
    insert into public.auth_rate_limits (key_hash, attempts, window_start) values (v_key, 0, now())
    on conflict (key_hash) do nothing;
    select * into v_row from public.auth_rate_limits where key_hash = v_key for update;
    if v_row.window_start <= now() - v_win and (v_row.blocked_until is null or v_row.blocked_until <= now()) then
      v_row.attempts := 0;
      v_row.window_start := now();
    end if;
    v_row.attempts := v_row.attempts + 1;
    if v_row.attempts >= v_max then
      v_row.blocked_until := greatest(coalesce(v_row.blocked_until, now()), now() + v_win);
    end if;
    update public.auth_rate_limits
       set attempts = v_row.attempts, window_start = v_row.window_start, blocked_until = v_row.blocked_until
     where key_hash = v_key;
  end loop;
  -- Limpieza: lo que no se usa hace más de un día.
  delete from public.auth_rate_limits
   where window_start < now() - interval '1 day' and (blocked_until is null or blocked_until < now());
  return public.svc_auth_blocked(array(select h ->> 'key' from jsonb_array_elements(p_hits) h));
end $$;

-- Un ingreso correcto borra los intentos fallidos de ese email.
create or replace function public.svc_auth_clear(p_keys text[])
returns void
language sql security definer set search_path = '' as $$
  delete from public.auth_rate_limits where key_hash = any (p_keys)
$$;

revoke execute on function public.svc_auth_blocked(text[]) from public, anon, authenticated;
revoke execute on function public.svc_auth_hit(jsonb) from public, anon, authenticated;
revoke execute on function public.svc_auth_clear(text[]) from public, anon, authenticated;
grant execute on function public.svc_auth_blocked(text[]) to service_role;
grant execute on function public.svc_auth_hit(jsonb) to service_role;
grant execute on function public.svc_auth_clear(text[]) to service_role;

-- ---------------------------------------------------------------------
-- Ficha: el teléfono de la cuenta (registro con email) pasa a la ficha de la barbería
-- ---------------------------------------------------------------------
create or replace function app.account_phone(p_uid uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when btrim(u.raw_user_meta_data ->> 'phone') ~ '^\+?[0-9 ()-]{6,30}$'
              then btrim(u.raw_user_meta_data ->> 'phone') end
  from auth.users u where u.id = p_uid
$$;
revoke execute on function app.account_phone(uuid) from public, anon, authenticated;

create or replace function public.ensure_client_profile(p_slug text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := auth.uid();
  v_tenant  uuid;
  v_email   text;
  v_name    text;
  v_phone   text;
begin
  if v_uid is null then
    raise exception 'Tenés que iniciar sesión' using errcode = '42501';
  end if;

  v_tenant := app.writable_tenant_by_slug(p_slug);
  if v_tenant is null then
    raise exception 'Esta barbería no está disponible' using errcode = 'P0002';
  end if;

  v_phone := app.account_phone(v_uid);

  if exists (select 1 from public.client_profiles where tenant_id = v_tenant and user_id = v_uid) then
    if v_phone is not null then
      update public.client_profiles set phone = v_phone
       where tenant_id = v_tenant and user_id = v_uid and phone is null;
    end if;
    return;
  end if;

  select nullif(lower(btrim(u.email)), ''),
         nullif(btrim(coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name', '')), '')
    into v_email, v_name
  from auth.users u where u.id = v_uid;

  -- D7: ficha cargada por la barbería con el mismo email y sin usuaria → se vincula.
  if v_email is not null then
    update public.client_profiles
       set user_id = v_uid, phone = coalesce(phone, v_phone)
     where tenant_id = v_tenant and user_id is null and email = v_email;
    if found then
      return;
    end if;
  end if;

  v_name := left(coalesce(v_name, split_part(v_email, '@', 1), ''), 120);
  if char_length(v_name) < 2 then
    v_name := 'Cliente';
  end if;

  insert into public.client_profiles (tenant_id, user_id, full_name, email, phone, source)
  values (v_tenant, v_uid, v_name, v_email, v_phone, 'self_signup')
  on conflict do nothing;

  -- Si el email ya está en otra ficha de esta barbería (vinculada a otra cuenta),
  -- se crea la ficha sin email antes que dejar al cliente sin ficha.
  if not exists (select 1 from public.client_profiles where tenant_id = v_tenant and user_id = v_uid) then
    insert into public.client_profiles (tenant_id, user_id, full_name, email, phone, source)
    values (v_tenant, v_uid, v_name, null, v_phone, 'self_signup')
    on conflict do nothing;
  end if;
end $$;
revoke execute on function public.ensure_client_profile(text) from public, anon;
grant execute on function public.ensure_client_profile(text) to authenticated;
