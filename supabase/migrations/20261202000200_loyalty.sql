-- =====================================================================
-- Tarjeta de fidelidad (02/12/2026)
--   * loyalty_programs: una fila por estudio (sin fila = apagada). «Cada N turnos atendidos» (2 a 50), el
--     premio escrito por la dueña con sus palabras (reward_text, 3 a 120 letras: es lo que ve la clienta) y
--     el vencimiento opcional de los sellos (1 a 36 meses). Solo con set_loyalty_program (settings.manage).
--   * loyalty_stamps (solo agregado): un sello por turno ATENDIDO (único por turno), escrito por un trigger
--     cuando el turno pasa a «atendido» y la tarjeta está prendida. Faltas y cancelados nunca suman.
--   * Con N sellos válidos (sin usar y sin vencer) la base arma un premio (loyalty_rewards) con los N más
--     viejos (loyalty_stamp_uses, solo agregado: un sello, un solo premio) y la tarjeta vuelve a empezar.
--     El premio ya ganado no vence.
--   * El premio (estado available → reserved → used, o reserved → available):
--       - app.create_appointment, con la ficha bloqueada: si la clienta tiene un premio disponible (y la
--         seña no se cobró en el estudio), el turno va sin seña (requires_deposit = false en la foto) y el
--         premio queda reservado para ese turno. Un premio apunta a un solo turno (y un turno a un solo
--         premio, índice único): nunca se usa en dos.
--       - Atendido: el premio queda usado (ese turno no suma sello).
--       - Cancelado (por quien sea), falta o vencido: el premio vuelve a estar disponible.
--       - Reprogramado: el premio pasa al turno nuevo.
--   * La dueña aplica el premio al cobrar como quiera (descuento o adicional en la caja). La agenda, el
--     detalle del turno y la caja muestran «Premio: <texto>».
--   * La clienta ve su tarjeta con my_loyalty(slug); el equipo, con loyalty_card(tenant, ficha).
--   * Orden de bloqueo: capacidad → caja → turno → ficha → premio.
-- =====================================================================

create table public.loyalty_programs (
  tenant_id          uuid primary key references public.tenants (id) on delete restrict,
  enabled            boolean not null default false,
  stamps_required    smallint not null default 10,
  reward_text        text not null,
  stamp_months       smallint,
  updated_at         timestamptz not null default now(),
  constraint loyalty_programs_stamps check (stamps_required between 2 and 50),
  constraint loyalty_programs_reward check (char_length(btrim(reward_text)) between 3 and 120),
  constraint loyalty_programs_months check (stamp_months is null or stamp_months between 1 and 36)
);
comment on table public.loyalty_programs is 'Tarjeta de fidelidad del estudio. Solo con set_loyalty_program.';

create table public.loyalty_stamps (
  id                 bigint generated always as identity primary key,
  tenant_id          uuid not null references public.tenants (id) on delete restrict,
  client_profile_id  uuid not null,
  appointment_id     uuid not null,
  created_at         timestamptz not null default now(),
  constraint loyalty_stamps_client_fk foreign key (tenant_id, client_profile_id)
    references public.client_profiles (tenant_id, id) on delete restrict,
  constraint loyalty_stamps_appointment_fk foreign key (tenant_id, appointment_id)
    references public.appointments (tenant_id, id) on delete restrict,
  constraint loyalty_stamps_one_per_appointment unique (appointment_id)
);
create index loyalty_stamps_client on public.loyalty_stamps (tenant_id, client_profile_id, created_at);
comment on table public.loyalty_stamps is 'Sellos de la tarjeta de fidelidad: uno por turno atendido. Solo agregado.';

create table public.loyalty_rewards (
  id                 bigint generated always as identity primary key,
  tenant_id          uuid not null references public.tenants (id) on delete restrict,
  client_profile_id  uuid not null,
  reward_text        text not null,
  status             text not null default 'available',
  appointment_id     uuid,
  earned_at          timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint loyalty_rewards_client_fk foreign key (tenant_id, client_profile_id)
    references public.client_profiles (tenant_id, id) on delete restrict,
  constraint loyalty_rewards_appointment_fk foreign key (tenant_id, appointment_id)
    references public.appointments (tenant_id, id) on delete restrict,
  constraint loyalty_rewards_status check (status in ('available', 'reserved', 'used')),
  constraint loyalty_rewards_link check ((status = 'available') = (appointment_id is null))
);
-- Un turno, a lo sumo un premio (y un premio apunta a un solo turno: una sola columna).
create unique index loyalty_rewards_one_per_appointment on public.loyalty_rewards (appointment_id) where appointment_id is not null;
create index loyalty_rewards_client on public.loyalty_rewards (tenant_id, client_profile_id, status);
comment on table public.loyalty_rewards is
  'Premios de la tarjeta de fidelidad. available → reserved (un turno) → used, o reserved → available. Solo la base.';

create table public.loyalty_stamp_uses (
  stamp_id   bigint primary key references public.loyalty_stamps (id) on delete restrict,
  reward_id  bigint not null references public.loyalty_rewards (id) on delete restrict,
  tenant_id  uuid not null references public.tenants (id) on delete restrict
);
comment on table public.loyalty_stamp_uses is 'Qué sellos armaron cada premio (un sello, un solo premio). Solo agregado.';

-- Solo agregado: nunca se modifican ni se borran.
create trigger loyalty_stamps_append_only before update or delete on public.loyalty_stamps
  for each row execute function app.prevent_mutation();
create trigger loyalty_stamps_no_truncate before truncate on public.loyalty_stamps
  for each statement execute function app.prevent_mutation();
create trigger loyalty_stamp_uses_append_only before update or delete on public.loyalty_stamp_uses
  for each row execute function app.prevent_mutation();
create trigger loyalty_stamp_uses_no_truncate before truncate on public.loyalty_stamp_uses
  for each statement execute function app.prevent_mutation();
create trigger loyalty_rewards_no_delete before delete on public.loyalty_rewards
  for each row execute function app.prevent_mutation();
create trigger loyalty_rewards_no_truncate before truncate on public.loyalty_rewards
  for each statement execute function app.prevent_mutation();

-- Un premio solo cambia de estado (y de turno) por los caminos permitidos; lo ganado no se reescribe.
create or replace function app.guard_loyalty_reward() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.id, new.tenant_id, new.client_profile_id, new.reward_text, new.earned_at)
     is distinct from (old.id, old.tenant_id, old.client_profile_id, old.reward_text, old.earned_at) then
    raise exception 'Lo ganado en la tarjeta de fidelidad no se puede modificar' using errcode = '42501';
  end if;
  if not ((old.status = 'available' and new.status = 'reserved')
          or (old.status = 'reserved' and new.status in ('available', 'used'))
          or (old.status = 'reserved' and new.status = 'reserved' and new.appointment_id is distinct from old.appointment_id)) then
    raise exception 'Cambio de estado del premio no permitido: % → %', old.status, new.status using errcode = '22023';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger loyalty_rewards_guard before update on public.loyalty_rewards
  for each row execute function app.guard_loyalty_reward();

create trigger audit_loyalty_programs after insert or update or delete on public.loyalty_programs
  for each row execute function app.audit_row();
create trigger loyalty_programs_updated_at before update on public.loyalty_programs
  for each row execute function app.set_updated_at();
create trigger audit_loyalty_rewards after insert or update on public.loyalty_rewards
  for each row execute function app.audit_row();

-- Privilegios y RLS: ver, el equipo (quien ve fichas, cobra o maneja la agenda). Escribir: solo la base.
revoke all on public.loyalty_programs, public.loyalty_stamps, public.loyalty_rewards, public.loyalty_stamp_uses from anon, authenticated;
grant select on public.loyalty_programs, public.loyalty_stamps, public.loyalty_rewards, public.loyalty_stamp_uses to authenticated;
grant all on public.loyalty_programs, public.loyalty_stamps, public.loyalty_rewards, public.loyalty_stamp_uses to service_role;
alter table public.loyalty_programs enable row level security;
alter table public.loyalty_programs force row level security;
alter table public.loyalty_stamps enable row level security;
alter table public.loyalty_stamps force row level security;
alter table public.loyalty_rewards enable row level security;
alter table public.loyalty_rewards force row level security;
alter table public.loyalty_stamp_uses enable row level security;
alter table public.loyalty_stamp_uses force row level security;
create policy loyalty_programs_select on public.loyalty_programs for select to authenticated
  using (app.is_member(tenant_id));
create policy loyalty_stamps_select on public.loyalty_stamps for select to authenticated
  using (app.has_permission(tenant_id, 'clients.read') or app.has_permission(tenant_id, 'cash.manage'));
create policy loyalty_rewards_select on public.loyalty_rewards for select to authenticated
  using (app.has_permission(tenant_id, 'clients.read') or app.has_permission(tenant_id, 'cash.manage')
         or app.has_permission(tenant_id, 'agenda.manage'));
create policy loyalty_stamp_uses_select on public.loyalty_stamp_uses for select to authenticated
  using (app.has_permission(tenant_id, 'clients.read') or app.has_permission(tenant_id, 'cash.manage'));

-- ---------------------------------------------------------------------
-- Cargar la tarjeta (settings.manage)
-- ---------------------------------------------------------------------
create or replace function public.set_loyalty_program(
  p_tenant uuid, p_enabled boolean, p_stamps integer, p_reward_text text, p_stamp_months integer
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.can(p_tenant, 'settings.manage') then
    raise exception 'No tenés permiso para cambiar la tarjeta de fidelidad' using errcode = '42501';
  end if;
  if p_enabled is null then
    raise exception 'Elegí si la tarjeta está prendida' using errcode = '22023';
  end if;
  if p_stamps is null or p_stamps not between 2 and 50 then
    raise exception 'La tarjeta se completa con 2 a 50 turnos atendidos' using errcode = '22023';
  end if;
  if p_reward_text is null or char_length(btrim(p_reward_text)) not between 3 and 120 then
    raise exception 'Escribí el premio (de 3 a 120 letras)' using errcode = '22023';
  end if;
  if p_stamp_months is not null and p_stamp_months not between 1 and 36 then
    raise exception 'Los sellos vencen de 1 a 36 meses (o nunca)' using errcode = '22023';
  end if;
  insert into public.loyalty_programs (tenant_id, enabled, stamps_required, reward_text, stamp_months)
  values (p_tenant, p_enabled, p_stamps, btrim(p_reward_text), p_stamp_months)
  on conflict (tenant_id) do update
    set enabled = excluded.enabled, stamps_required = excluded.stamps_required,
        reward_text = excluded.reward_text, stamp_months = excluded.stamp_months;
end $$;
revoke execute on function public.set_loyalty_program(uuid, boolean, integer, text, integer) from public, anon;
grant execute on function public.set_loyalty_program(uuid, boolean, integer, text, integer) to authenticated;

-- Sellos válidos de una ficha (sin usar y sin vencer), del más viejo al más nuevo.
create or replace function app.loyalty_valid_stamps(p_tenant uuid, p_client uuid)
returns table (stamp_id bigint, created_at timestamptz, expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select s.id, s.created_at,
         case when p.stamp_months is not null then s.created_at + make_interval(months => p.stamp_months) end
  from public.loyalty_stamps s
  left join public.loyalty_programs p on p.tenant_id = s.tenant_id
  where s.tenant_id = p_tenant and s.client_profile_id = p_client
    and not exists (select 1 from public.loyalty_stamp_uses u where u.stamp_id = s.id)
    and (p.stamp_months is null or s.created_at + make_interval(months => p.stamp_months) > now())
  order by s.created_at, s.id
$$;
revoke execute on function app.loyalty_valid_stamps(uuid, uuid) from public, anon, authenticated;

-- Arma los premios que completan los sellos válidos (con la tarjeta prendida). Llamar con la ficha bloqueada.
create or replace function app.loyalty_earn(p_tenant uuid, p_client uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_p   public.loyalty_programs%rowtype;
  v_id  bigint;
  v_n   integer;
begin
  select * into v_p from public.loyalty_programs where tenant_id = p_tenant;
  if v_p.tenant_id is null or not v_p.enabled then
    return;
  end if;
  while (select count(*) from app.loyalty_valid_stamps(p_tenant, p_client)) >= v_p.stamps_required loop
    insert into public.loyalty_rewards (tenant_id, client_profile_id, reward_text)
    values (p_tenant, p_client, v_p.reward_text)
    returning id into v_id;
    -- Los N sellos más viejos (la clave primaria de loyalty_stamp_uses impide usar uno dos veces).
    insert into public.loyalty_stamp_uses (stamp_id, reward_id, tenant_id)
    select v.stamp_id, v_id, p_tenant
    from app.loyalty_valid_stamps(p_tenant, p_client) v
    order by v.created_at, v.stamp_id
    limit v_p.stamps_required;
    get diagnostics v_n = row_count;
    if v_n <> v_p.stamps_required then
      raise exception 'No se pudo completar la tarjeta' using errcode = '40001';
    end if;
  end loop;
end $$;
revoke execute on function app.loyalty_earn(uuid, uuid) from public, anon, authenticated;

-- Un premio disponible para reservar (el más viejo), bloqueado; null si no hay o la tarjeta está apagada.
-- Llamar con la ficha bloqueada (orden: ficha → premio).
create or replace function app.loyalty_take_reward(p_tenant uuid, p_client uuid) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_id bigint;
begin
  if not exists (select 1 from public.loyalty_programs p where p.tenant_id = p_tenant and p.enabled) then
    return null;
  end if;
  perform app.loyalty_earn(p_tenant, p_client);
  select r.id into v_id from public.loyalty_rewards r
  where r.tenant_id = p_tenant and r.client_profile_id = p_client and r.status = 'available'
  order by r.earned_at, r.id
  limit 1
  for update;
  return v_id;
end $$;
revoke execute on function app.loyalty_take_reward(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- El turno manda: atendido (sello o premio usado), cancelado/falta/vencido (el premio vuelve),
-- reprogramado (el premio pasa al turno nuevo).
-- ---------------------------------------------------------------------
create or replace function app.loyalty_on_appointment() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_reward bigint;
begin
  if tg_op = 'INSERT' then
    if new.rescheduled_from is not null then
      perform 1 from public.client_profiles where id = new.client_profile_id for update;
      update public.loyalty_rewards set appointment_id = new.id
       where appointment_id = new.rescheduled_from and status = 'reserved';
    end if;
    return null;
  end if;
  if new.status is not distinct from old.status then
    return null;
  end if;
  -- Orden de bloqueo: turno (ya bloqueado) → ficha → premio.
  perform 1 from public.client_profiles where id = new.client_profile_id for update;
  select r.id into v_reward from public.loyalty_rewards r
  where r.appointment_id = new.id and r.status = 'reserved' for update;
  if new.status = 'completed' then
    if v_reward is not null then
      -- El turno del premio: el premio queda usado y no suma sello.
      update public.loyalty_rewards set status = 'used' where id = v_reward;
    elsif exists (select 1 from public.loyalty_programs l where l.tenant_id = new.tenant_id and l.enabled) then
      insert into public.loyalty_stamps (tenant_id, client_profile_id, appointment_id)
      values (new.tenant_id, new.client_profile_id, new.id)
      on conflict (appointment_id) do nothing;
      perform app.loyalty_earn(new.tenant_id, new.client_profile_id);
    end if;
  elsif new.status in ('cancelled', 'no_show', 'expired') and v_reward is not null then
    update public.loyalty_rewards set status = 'available', appointment_id = null where id = v_reward;
  end if;
  return null;
end $$;
revoke execute on function app.loyalty_on_appointment() from public, anon, authenticated;
create trigger appointments_loyalty after insert or update of status on public.appointments
  for each row execute function app.loyalty_on_appointment();

-- La tarjeta de una ficha.
create or replace function app.loyalty_card(p_tenant uuid, p_client uuid)
returns table (enabled boolean, stamps_required smallint, reward_text text, stamps integer, rewards_available integer,
               reserved_starts_at timestamptz, next_expiry timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.enabled, p.stamps_required, p.reward_text,
         (select count(*)::integer from app.loyalty_valid_stamps(p_tenant, p_client)),
         (select count(*)::integer from public.loyalty_rewards r
          where r.tenant_id = p_tenant and r.client_profile_id = p_client and r.status = 'available'),
         (select min(a.starts_at) from public.loyalty_rewards r join public.appointments a on a.id = r.appointment_id
          where r.tenant_id = p_tenant and r.client_profile_id = p_client and r.status = 'reserved'),
         (select min(v.expires_at) from app.loyalty_valid_stamps(p_tenant, p_client) v)
  from public.loyalty_programs p
  where p.tenant_id = p_tenant
$$;
revoke execute on function app.loyalty_card(uuid, uuid) from public, anon, authenticated;

-- La clienta: su tarjeta en este estudio (vacío si el estudio no tiene la tarjeta prendida).
create or replace function public.my_loyalty(p_slug text)
returns table (stamps_required smallint, reward_text text, stamps integer, rewards_available integer,
               reserved_starts_at timestamptz, next_expiry timestamptz)
language sql stable security definer set search_path = '' as $$
  select k.stamps_required, k.reward_text, k.stamps, k.rewards_available, k.reserved_starts_at, k.next_expiry
  from public.tenants t
  join public.client_profiles c on c.tenant_id = t.id and c.user_id = auth.uid()
  cross join lateral app.loyalty_card(t.id, c.id) k
  where t.slug = lower(btrim(p_slug)) and k.enabled
$$;
revoke execute on function public.my_loyalty(text) from public, anon;
grant execute on function public.my_loyalty(text) to authenticated;

-- El equipo (fichas o caja): la tarjeta de una clienta.
create or replace function public.loyalty_card(p_tenant uuid, p_client uuid)
returns table (enabled boolean, stamps_required smallint, reward_text text, stamps integer, rewards_available integer,
               reserved_starts_at timestamptz, next_expiry timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not (app.has_permission(p_tenant, 'cash.manage') or app.has_permission(p_tenant, 'clients.read')) then
    raise exception 'No tenés permiso para ver la tarjeta de fidelidad' using errcode = '42501';
  end if;
  if not exists (select 1 from public.client_profiles c where c.id = p_client and c.tenant_id = p_tenant) then
    raise exception 'La clienta no es de este estudio' using errcode = 'P0002';
  end if;
  return query select * from app.loyalty_card(p_tenant, p_client);
end $$;
revoke execute on function public.loyalty_card(uuid, uuid) from public, anon;
grant execute on function public.loyalty_card(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Reservar: con un premio disponible, el turno va sin seña y el premio queda reservado (resto, igual que
-- la versión de 20261201000700).
-- ---------------------------------------------------------------------
create or replace function app.create_appointment(
  p_tenant uuid,
  p_client_profile uuid,
  p_service uuid,
  p_professional uuid,            -- null = "cualquiera disponible" (B4)
  p_starts_at timestamptz,
  p_source public.appointment_source,
  p_force_outside_hours boolean,  -- solo panel (B11): saltea horario y bloqueos, nunca la superposición
  p_paid_offline_method text,     -- null = esperando pago; 'transfer' | 'cash' = seña ya cobrada (panel)
  p_client_note text
) returns public.appointments
language plpgsql security definer set search_path = '' as $$
declare
  v_settings   public.tenant_settings%rowtype;
  v_tenant     public.tenants%rowtype;
  v_service    public.services%rowtype;
  v_cand       record;
  v_row        public.appointments%rowtype;
  v_ok         boolean;
  v_dur        integer;
  v_price      bigint;
  v_pct        smallint;
  v_deposit_minor bigint;
  v_credit     bigint;
  v_status     public.appointment_status;
  v_deposit    public.deposit_status;
  v_tries      integer;
  v_conflict   boolean := false;
  v_constraint text;
  v_candidates integer := 0;
  v_lane       smallint;
  v_cap        smallint;
  v_sur        record;
  v_sur_minor  bigint;
  v_unassigned boolean;
  v_full       boolean := false;
  v_reward     bigint;
  v_reqdep     boolean;
begin
  select * into v_tenant from public.tenants where id = p_tenant;
  select * into v_settings from public.tenant_settings where tenant_id = p_tenant;
  if v_tenant.id is null or v_tenant.status not in ('trial', 'active', 'past_due') then
    raise exception 'Este estudio no está disponible' using errcode = 'P0002';
  end if;
  if p_starts_at is null or p_starts_at <= now() then
    raise exception 'Elegí un horario que todavía no haya pasado' using errcode = '22023';
  end if;
  if p_source = 'online' then
    if p_starts_at < now() + make_interval(mins => v_settings.booking_min_notice_minutes) then
      raise exception 'Para reservar online se necesitan al menos % de anticipación',
        case when v_settings.booking_min_notice_minutes % 60 = 0
             then (v_settings.booking_min_notice_minutes / 60) || ' horas'
             else v_settings.booking_min_notice_minutes || ' minutos' end
        using errcode = '22023';
    end if;
    if p_starts_at > now() + make_interval(days => v_settings.booking_horizon_days) then
      raise exception 'Se puede reservar online hasta % días adelante', v_settings.booking_horizon_days using errcode = '22023';
    end if;
  end if;
  if p_client_note is not null and char_length(p_client_note) > 300 then
    raise exception 'La nota puede tener hasta 300 caracteres' using errcode = '22023';
  end if;

  if p_source = 'online' then
    v_service := app.bookable_service(p_tenant, p_service);
  else
    select * into v_service from public.services
    where id = p_service and tenant_id = p_tenant and is_active and archived_at is null;
  end if;
  if v_service.id is null then
    raise exception 'Ese servicio no se puede reservar' using errcode = 'P0002';
  end if;
  if not v_service.requires_deposit and p_paid_offline_method is not null then
    raise exception 'Este servicio no pide seña: no hay nada que cobrar al reservar' using errcode = '22023';
  end if;

  -- «Cualquier profesional» con turnos sin profesional (20261201000700): un solo candidato, sin
  -- profesional, con el precio y la duración del servicio.
  v_unassigned := p_professional is null and coalesce(v_settings.unassigned_enabled, false);
  for v_cand in
    select null::uuid as id, 'Cualquier profesional'::text as display_name,
           v_service.duration_minutes as duration_minutes, v_service.price_minor as price_minor
    where v_unassigned
    union all
    (select p.id, p.display_name,
           coalesce(ps.duration_minutes_override, v_service.duration_minutes) as duration_minutes,
           coalesce(ps.price_minor_override, v_service.price_minor) as price_minor
    from public.professional_services ps
    join public.professionals p on p.id = ps.professional_id
    where ps.tenant_id = p_tenant and ps.service_id = v_service.id
      and (p_professional is null or p.id = p_professional)
      and p.is_active and p.archived_at is null
      and (p_source = 'staff' or p.accepts_online_booking)
      and not v_unassigned
    order by (select count(*) from public.appointments a
              where a.professional_id = p.id and a.status in ('pending_payment', 'confirmed')
                and (a.starts_at at time zone v_tenant.timezone)::date = (p_starts_at at time zone v_tenant.timezone)::date),
             p.position, p.display_name)
  loop
    v_candidates := v_candidates + 1;
    perform app.expire_holds(v_cand.id, tstzrange(p_starts_at - interval '1 day', p_starts_at + interval '1 day'));

    if p_force_outside_hours then
      v_ok := true;
    elsif v_cand.id is null then
      v_ok := app.unassigned_slot_ok(p_tenant, v_service.id, p_starts_at);
    elsif p_source = 'online' then
      v_ok := exists (select 1 from app.free_slots(p_tenant, v_service.id, v_cand.id, p_starts_at,
                                                    p_starts_at + interval '1 minute', true) f
                      where f.starts_at = p_starts_at);
    else
      v_ok := app.staff_slot_ok(p_tenant, v_cand.id, p_starts_at, v_cand.duration_minutes, v_service.buffer_after_minutes);
    end if;
    continue when not v_ok;

    v_dur := v_cand.duration_minutes;
    -- Recargo (20261201000500): el mayor de los que tocan el día y la hora de inicio, sobre el precio
    -- de la profesional. Queda en la foto y se suma al precio; la seña se calcula sobre el total.
    select * into v_sur from app.surcharge_at(p_tenant, p_starts_at);
    v_sur_minor := case when v_sur.percent is null then 0
                        else (round(v_cand.price_minor * v_sur.percent / 10000.0) * 100)::bigint end;
    v_price := v_cand.price_minor + v_sur_minor;
    -- Seña por servicio: si el servicio no la pide, el turno va sin seña (0 %) y queda confirmado.
    if v_service.requires_deposit then
      v_pct := coalesce(v_service.deposit_percent, v_settings.deposit_percent);
      v_deposit_minor := (ceil(v_price * v_pct / 10000.0) * 100)::bigint;
    else
      v_pct := 0;
      v_deposit_minor := 0;
    end if;

    -- Máximo de turnos por horario del estudio (20261201000700), bajo el candado del estudio: el
    -- total de turnos a la vez (con y sin profesional) no lo supera. Siempre antes que la ficha.
    perform app.lock_studio_capacity(p_tenant);
    if not app.studio_capacity_ok(p_tenant,
             tstzrange(p_starts_at, p_starts_at + make_interval(mins => v_dur + v_service.buffer_after_minutes), '[)')) then
      v_full := true;
      continue;
    end if;

    -- Saldo a favor: bloquea la ficha (dos reservas a la vez no usan el mismo saldo).
    perform 1 from public.client_profiles where id = p_client_profile and tenant_id = p_tenant for update;
    -- Tarjeta de fidelidad (20261202000200): con un premio disponible (y la seña sin cobrar en el estudio),
    -- el turno va sin seña y el premio queda reservado para este turno (ficha bloqueada → premio bloqueado).
    v_reqdep := v_service.requires_deposit;
    v_reward := case when p_paid_offline_method is null then app.loyalty_take_reward(p_tenant, p_client_profile) end;
    if v_reward is not null then
      v_reqdep := false;
      v_pct := 0;
      v_deposit_minor := 0;
    end if;
    -- Si el estudio registra la seña como ya cobrada (transferencia o efectivo), el saldo
    -- no se toca: se usa solo cuando la seña queda por pagar.
    v_credit := case when p_paid_offline_method is null and v_reqdep
                     then least(app.credit_available(p_tenant, p_client_profile), v_deposit_minor) else 0 end;

    if not v_reqdep then
      v_status := 'confirmed';
      v_deposit := 'not_required';
    elsif v_credit > 0 and v_credit = v_deposit_minor then
      v_status := 'confirmed';
      v_deposit := 'credit';
    elsif p_paid_offline_method is null then
      v_status := 'pending_payment';
      v_deposit := 'pending';
    else
      v_status := 'confirmed';
      v_deposit := 'paid_offline';
    end if;

    -- Lugar: el primero libre; si otra reserva lo gana en el mismo instante (la restricción de
    -- exclusión por lugar avisa), se prueba el siguiente hasta la capacidad.
    v_cap := app.professional_capacity(v_cand.id);
    v_lane := coalesce(app.free_lane(p_tenant, v_cand.id,
                tstzrange(p_starts_at, p_starts_at + make_interval(mins => v_dur + v_service.buffer_after_minutes), '[)')), 0);
    v_tries := 0;
    loop
      begin
        perform set_config('app.event_detail',
          jsonb_strip_nulls(jsonb_build_object(
            'payment_method', case when v_deposit = 'paid_offline' then p_paid_offline_method end,
            'any_professional', p_professional is null,
            'credit_applied_minor', nullif(v_credit, 0),
            'loyalty_reward', case when v_reward is not null then true end))::text, true);
        insert into public.appointments (
          tenant_id, code, client_profile_id, professional_id, service_id,
          starts_at, ends_at, occupied_until,
          service_name, professional_name, duration_minutes, buffer_minutes,
          price_minor, price_is_from, currency, deposit_percent, deposit_minor,
          policy_version, cancellation_window_hours,
          status, deposit_status, hold_expires_at, source, forced_outside_hours, client_note, created_by,
          credit_applied_minor, requires_deposit, lane,
          base_price_minor, surcharge_percent, surcharge_minor, surcharge_label)
        values (
          p_tenant, app.generate_booking_code(), p_client_profile, v_cand.id, v_service.id,
          p_starts_at, p_starts_at + make_interval(mins => v_dur),
          p_starts_at + make_interval(mins => v_dur + v_service.buffer_after_minutes),
          v_service.name, v_cand.display_name, v_dur, v_service.buffer_after_minutes,
          v_price, v_service.price_is_from, v_tenant.currency, v_pct, v_deposit_minor,
          v_settings.policy_version, v_settings.cancellation_window_hours,
          v_status, v_deposit,
          case when v_status = 'pending_payment'
               then least(now() + make_interval(mins => v_settings.booking_hold_minutes), p_starts_at) end,
          p_source, coalesce(p_force_outside_hours, false), nullif(btrim(p_client_note), ''), auth.uid(),
          v_credit, v_reqdep, v_lane,
          v_cand.price_minor, coalesce(v_sur.percent, 0), v_sur_minor, v_sur.label)
        returning * into v_row;
        perform set_config('app.event_detail', '', true);
        if v_reward is not null then
          update public.loyalty_rewards set status = 'reserved', appointment_id = v_row.id where id = v_reward;
        end if;
        if v_credit > 0 and app.consume_credit(p_tenant, p_client_profile, v_credit, 'used_in_booking', v_row.id, null) <> v_credit then
          raise exception 'No se pudo usar el saldo a favor' using errcode = '40001';
        end if;
        return v_row;
      exception
        when unique_violation then
          get stacked diagnostics v_constraint = constraint_name;
          if v_constraint <> 'appointments_code_unique' then
            raise;
          end if;
          v_tries := v_tries + 1;
          if v_tries > 5 then raise; end if;
        when exclusion_violation or deadlock_detected then
          v_lane := v_lane + 1;
          if v_lane >= v_cap then
            v_conflict := true;
            exit;
          end if;
      end;
    end loop;
  end loop;

  if v_conflict then
    raise exception 'Ese horario se acaba de ocupar. Elegí otro.' using errcode = '23P01';
  end if;
  if v_full then
    raise exception 'Ese horario ya está completo. Elegí otro.' using errcode = '23P01';
  end if;
  if v_candidates = 0 then
    if p_professional is null then
      raise exception 'Ninguna profesional hace ese servicio' using errcode = 'P0002';
    end if;
    raise exception 'Esa profesional no hace ese servicio' using errcode = 'P0002';
  end if;
  raise exception 'Ese horario no está disponible. Elegí otro.' using errcode = '22023';
end $$;
