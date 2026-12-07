-- =====================================================================
-- Sprint 10 · paso 10 (§9, S13, D9): consentimiento para datos de salud y aceptación de los
-- términos y la política de privacidad.
--
-- Datos de salud (alergias): la Ley 25.326 los trata como sensibles; hace falta consentimiento
-- expreso. Lo da el cliente desde «Mi ficha» (client_online) o la barbería marca que firmó en
-- papel (staff_paper). Sin consentimiento vigente la base NO guarda alergias; retirarlo las borra.
-- client_consents es de solo agregado: lo único que cambia es la fecha de retiro, una vez.
--
-- legal_acceptances: qué versión de los términos y de la privacidad aceptó cada cuenta y cuándo
-- (solo agregado). Se anota al crear la cuenta (versión en los metadatos del registro) o al
-- aceptarlas después (por ejemplo, quien entró con Google, al reservar).
-- =====================================================================

create type public.consent_kind as enum ('health_data');
create type public.consent_via as enum ('client_online', 'staff_paper');

create table public.client_consents (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants (id) on delete restrict,
  client_profile_id  uuid not null,
  kind               public.consent_kind not null,
  text_version       text not null,
  via                public.consent_via not null,
  granted_by         uuid,
  granted_at         timestamptz not null default now(),
  revoked_at         timestamptz,
  revoked_by         uuid,
  constraint client_consents_profile_fk foreign key (tenant_id, client_profile_id)
    references public.client_profiles (tenant_id, id) on delete restrict,
  constraint client_consents_version check (char_length(text_version) between 1 and 40),
  constraint client_consents_revoked check (revoked_at is null or revoked_at >= granted_at)
);
create unique index client_consents_one_active on public.client_consents (tenant_id, client_profile_id, kind) where revoked_at is null;
create index client_consents_profile on public.client_consents (tenant_id, client_profile_id);

alter table public.client_consents enable row level security;
alter table public.client_consents force row level security;
grant select on public.client_consents to authenticated;
-- El cliente ve los suyos; el equipo, los de los clientes que puede ver. Escribir: solo funciones.
create policy client_consents_select on public.client_consents for select to authenticated
  using (app.is_my_client_profile(client_profile_id) or app.can_read_client(tenant_id, client_profile_id));

-- Solo agregado: lo único que se puede cambiar es el retiro, una sola vez.
create or replace function app.guard_client_consent() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Los consentimientos no se borran (solo agregado)';
  end if;
  if old.revoked_at is not null
     or (new.id, new.tenant_id, new.client_profile_id, new.kind, new.text_version, new.via, new.granted_by, new.granted_at)
        is distinct from (old.id, old.tenant_id, old.client_profile_id, old.kind, old.text_version, old.via, old.granted_by, old.granted_at) then
    raise exception 'Un consentimiento no se modifica: solo se retira una vez (solo agregado)';
  end if;
  return new;
end $$;
create trigger client_consents_guard before update or delete on public.client_consents
  for each row execute function app.guard_client_consent();

create or replace function app.has_health_consent(p_tenant uuid, p_client uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.client_consents c
                 where c.tenant_id = p_tenant and c.client_profile_id = p_client
                   and c.kind = 'health_data' and c.revoked_at is null)
$$;
revoke execute on function app.has_health_consent(uuid, uuid) from public, anon;
grant execute on function app.has_health_consent(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Alergias solo con consentimiento: set_client_preferences pasa a app.*_base y la pública lo exige.
-- ---------------------------------------------------------------------
alter function public.set_client_preferences(uuid, text, text, uuid) rename to set_client_preferences_base;
alter function public.set_client_preferences_base(uuid, text, text, uuid) set schema app;
revoke execute on function app.set_client_preferences_base(uuid, text, text, uuid) from public, anon, authenticated;

create or replace function public.set_client_preferences(
  p_client uuid, p_allergies text, p_preferences text, p_preferred_professional uuid
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid;
begin
  select tenant_id into v_tenant from public.client_profiles where id = p_client;
  if v_tenant is null or not app.can(v_tenant, 'clients.manage') then
    raise exception 'No tenés permiso para editar esta ficha' using errcode = '42501';
  end if;
  if nullif(btrim(p_allergies), '') is not null and not app.has_health_consent(v_tenant, p_client) then
    raise exception 'El cliente todavía no dio su consentimiento para guardar datos de salud (alergias).' using errcode = '22023';
  end if;
  perform app.set_client_preferences_base(p_client, p_allergies, p_preferences, p_preferred_professional);
end $$;
revoke execute on function public.set_client_preferences(uuid, text, text, uuid) from public, anon;
grant execute on function public.set_client_preferences(uuid, text, text, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- El cliente: dar, ver y retirar su consentimiento (barbería del host)
-- ---------------------------------------------------------------------
create or replace function app.my_profile_in(p_slug text) returns public.client_profiles
language sql stable security definer set search_path = '' as $$
  select cp.* from public.client_profiles cp join public.tenants t on t.id = cp.tenant_id
  where t.slug = lower(btrim(p_slug)) and cp.user_id = auth.uid() and cp.status = 'active'
  limit 1
$$;
revoke execute on function app.my_profile_in(text) from public, anon;
grant execute on function app.my_profile_in(text) to authenticated;

create or replace function public.give_health_consent(p_slug text, p_version text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_cp public.client_profiles;
begin
  v_cp := app.my_profile_in(p_slug);
  if v_cp.id is null then
    raise exception 'Primero completá tu ficha en esta barbería' using errcode = 'P0002';
  end if;
  if coalesce(btrim(p_version), '') = '' or char_length(p_version) > 40 then
    raise exception 'Versión del texto no válida' using errcode = '22023';
  end if;
  insert into public.client_consents (tenant_id, client_profile_id, kind, text_version, via, granted_by)
  values (v_cp.tenant_id, v_cp.id, 'health_data', btrim(p_version), 'client_online', auth.uid())
  on conflict do nothing;
  perform app.write_audit(v_cp.tenant_id, 'consent.granted', 'client_profiles', v_cp.id::text, null,
    jsonb_build_object('kind', 'health_data', 'via', 'client_online', 'version', btrim(p_version)));
end $$;
revoke execute on function public.give_health_consent(text, text) from public, anon;
grant execute on function public.give_health_consent(text, text) to authenticated;

create or replace function public.revoke_health_consent(p_slug text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_cp public.client_profiles;
begin
  v_cp := app.my_profile_in(p_slug);
  if v_cp.id is null then
    raise exception 'No encontramos tu ficha en esta barbería' using errcode = 'P0002';
  end if;
  update public.client_consents set revoked_at = now(), revoked_by = auth.uid()
  where tenant_id = v_cp.tenant_id and client_profile_id = v_cp.id and kind = 'health_data' and revoked_at is null;
  -- Retirarlo borra las alergias guardadas (la auditoría guarda solo qué campo cambió).
  update public.client_preferences set allergies = null, updated_by = auth.uid(), updated_at = now()
  where tenant_id = v_cp.tenant_id and client_profile_id = v_cp.id and allergies is not null;
  perform app.write_audit(v_cp.tenant_id, 'consent.revoked', 'client_profiles', v_cp.id::text, null,
    jsonb_build_object('kind', 'health_data'));
end $$;
revoke execute on function public.revoke_health_consent(text) from public, anon;
grant execute on function public.revoke_health_consent(text) to authenticated;

-- Lo que el cliente ve en «Mi ficha»: si dio el consentimiento, cómo y qué alergias tiene guardadas.
create or replace function public.my_health_consent(p_slug text)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_cp public.client_profiles;
  v_c public.client_consents;
begin
  v_cp := app.my_profile_in(p_slug);
  if v_cp.id is null then return null; end if;
  select * into v_c from public.client_consents
  where tenant_id = v_cp.tenant_id and client_profile_id = v_cp.id and kind = 'health_data' and revoked_at is null;
  return jsonb_build_object(
    'active', v_c.id is not null,
    'via', v_c.via,
    'granted_at', v_c.granted_at,
    'version', v_c.text_version,
    'allergies', (select p.allergies from public.client_preferences p where p.tenant_id = v_cp.tenant_id and p.client_profile_id = v_cp.id)
  );
end $$;
revoke execute on function public.my_health_consent(text) from public, anon;
grant execute on function public.my_health_consent(text) to authenticated;

-- La barbería: «Firmó el consentimiento en papel» (clientes sin cuenta online).
create or replace function public.record_paper_consent(p_tenant uuid, p_client uuid, p_version text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.can(p_tenant, 'clients.manage') then
    raise exception 'No tenés permiso para editar esta ficha' using errcode = '42501';
  end if;
  if not exists (select 1 from public.client_profiles where id = p_client and tenant_id = p_tenant) then
    raise exception 'No encontramos ese cliente' using errcode = 'P0002';
  end if;
  if coalesce(btrim(p_version), '') = '' or char_length(p_version) > 40 then
    raise exception 'Versión del texto no válida' using errcode = '22023';
  end if;
  insert into public.client_consents (tenant_id, client_profile_id, kind, text_version, via, granted_by)
  values (p_tenant, p_client, 'health_data', btrim(p_version), 'staff_paper', auth.uid())
  on conflict do nothing;
  perform app.write_audit(p_tenant, 'consent.granted', 'client_profiles', p_client::text, null,
    jsonb_build_object('kind', 'health_data', 'via', 'staff_paper', 'version', btrim(p_version)));
end $$;
revoke execute on function public.record_paper_consent(uuid, uuid, text) from public, anon;
grant execute on function public.record_paper_consent(uuid, uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- Términos y privacidad aceptados (por cuenta de NAVA, no por barbería)
-- ---------------------------------------------------------------------
create table public.legal_acceptances (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references auth.users (id) on delete cascade,
  document     text not null,
  version      text not null,
  accepted_at  timestamptz not null default now(),
  constraint legal_acceptances_document check (document in ('terms', 'privacy', 'studio_terms')),
  constraint legal_acceptances_version check (char_length(version) between 1 and 40),
  constraint legal_acceptances_unique unique (user_id, document, version)
);
alter table public.legal_acceptances enable row level security;
alter table public.legal_acceptances force row level security;
grant select on public.legal_acceptances to authenticated;
create policy legal_acceptances_select on public.legal_acceptances for select to authenticated
  using (user_id = auth.uid());

create or replace function app.guard_append_only() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Esta tabla es de solo agregado';
end $$;
create trigger legal_acceptances_guard before update or delete on public.legal_acceptances
  for each row execute function app.guard_append_only();

create or replace function public.accept_legal(p_version text, p_documents text[] default array['terms', 'privacy'])
returns void
language plpgsql security definer set search_path = '' as $$
declare
  d text;
begin
  if auth.uid() is null then
    raise exception 'Iniciá sesión' using errcode = '42501';
  end if;
  if coalesce(btrim(p_version), '') = '' or char_length(p_version) > 40 then
    raise exception 'Versión no válida' using errcode = '22023';
  end if;
  foreach d in array p_documents loop
    if d not in ('terms', 'privacy', 'studio_terms') then
      raise exception 'Documento no válido' using errcode = '22023';
    end if;
    insert into public.legal_acceptances (user_id, document, version) values (auth.uid(), d, btrim(p_version))
    on conflict (user_id, document, version) do nothing;
  end loop;
end $$;
revoke execute on function public.accept_legal(text, text[]) from public, anon;
grant execute on function public.accept_legal(text, text[]) to authenticated;

-- Al crear la cuenta: si el registro trajo la versión aceptada (casilla del formulario), se anota.
create or replace function app.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_name text := nullif(btrim(coalesce(new.raw_user_meta_data ->> 'full_name',
                                       new.raw_user_meta_data ->> 'name', '')), '');
  v_legal text := nullif(btrim(coalesce(new.raw_user_meta_data ->> 'legal_version', '')), '');
begin
  insert into public.profiles (id, full_name)
  values (new.id, left(v_name, 120))
  on conflict (id) do nothing;
  if v_legal is not null and char_length(v_legal) <= 40 then
    insert into public.legal_acceptances (user_id, document, version)
    values (new.id, 'terms', v_legal), (new.id, 'privacy', v_legal)
    on conflict (user_id, document, version) do nothing;
  end if;
  return new;
end $$;
