-- =====================================================================
-- Seña por servicio (2/2) — 30/11/2026
--   * services.requires_deposit (por defecto sí, con el % del estudio o el propio del servicio).
--   * appointments.requires_deposit: foto de «pidió seña o no» (parte de lo acordado, no cambia).
--   * Sin seña: el turno queda confirmado al reservar (deposit_status 'not_required', 0 %, $0), no usa
--     saldo a favor ni pasa por Mercado Pago o transferencia. Cancelar, cambiar de día, atenderse o
--     faltar no tienen consecuencias de plata (deposit_outcome 'none'). La falta queda en la ficha.
--   * Todo lo decide la base: app.create_appointment, app.deposit_terms y las funciones que cierran
--     un turno. La pantalla solo muestra.
-- =====================================================================

alter table public.services add column requires_deposit boolean not null default true;
comment on column public.services.requires_deposit is
  'Si las reservas de este servicio piden seña (deposit_percent propio o el del estudio). Sin seña: confirmado al reservar.';
-- Privilegios por columna, como las demás del servicio (la RLS sigue exigiendo services.manage).
grant insert (requires_deposit) on public.services to authenticated;
grant update (requires_deposit) on public.services to authenticated;

alter table public.appointments add column requires_deposit boolean not null default true;
comment on column public.appointments.requires_deposit is
  'Foto de si el servicio pedía seña al reservar. Sin seña: deposit_percent 0, deposit_minor 0, deposit_status not_required.';

-- Seña: con seña, de 1 a 100 % redondeada al peso; sin seña, 0 % y $0.
alter table public.appointments drop constraint appointments_deposit;
alter table public.appointments add constraint appointments_deposit check (
  (requires_deposit and deposit_percent between 1 and 100
   and deposit_minor = (ceil(price_minor * deposit_percent / 10000.0) * 100)::bigint)
  or (not requires_deposit and deposit_percent = 0 and deposit_minor = 0));

-- El estado de la seña acompaña: 'not_required' si y solo si el turno no pide seña.
alter table public.appointments add constraint appointments_deposit_required check (
  requires_deposit = (deposit_status <> 'not_required'));

-- Un turno confirmado tiene la seña resuelta… o no la pide.
alter table public.appointments drop constraint appointments_confirmed_paid;
alter table public.appointments add constraint appointments_confirmed_paid check (
  status <> 'confirmed' or deposit_status in ('paid', 'paid_offline', 'credit', 'transferred', 'not_required'));

-- Historial: al crear un turno sin seña queda el evento «deposit_not_required».
alter table public.appointment_events drop constraint appointment_events_type;
alter table public.appointment_events add constraint appointment_events_type check (event_type in (
  'created', 'confirmed', 'cancelled', 'expired', 'rescheduled', 'completed', 'no_show',
  'deposit_paid', 'deposit_paid_offline', 'deposit_credit', 'deposit_transferred', 'deposit_not_required',
  'deposit_refunded', 'payment_disputed', 'refunded_offline',
  'checked_in', 'started', 'no_show_corrected', 'rescheduled_in', 'credit_returned',
  'payment_collected', 'payment_reversed', 'price_adjusted'));

-- Resultado «sin seña» solo en turnos sin seña, y los turnos sin seña no tienen otro resultado.
alter table public.appointments add constraint appointments_outcome_without_deposit check (
  deposit_outcome is null or (deposit_outcome = 'none') = (not requires_deposit));

-- Lo acordado incluye si el turno pide seña.
create or replace function app.guard_appointment() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_correction boolean := coalesce(current_setting('app.no_show_correction', true), '') = 'on';
begin
  if (new.tenant_id, new.code, new.client_profile_id, new.professional_id, new.service_id,
      new.starts_at, new.ends_at, new.occupied_until, new.service_name, new.professional_name,
      new.duration_minutes, new.buffer_minutes, new.price_minor, new.price_is_from, new.currency,
      new.deposit_percent, new.deposit_minor, new.policy_version, new.cancellation_window_hours,
      new.source, new.forced_outside_hours, new.created_by, new.created_at,
      new.credit_applied_minor, new.rescheduled_from, new.reschedule_count, new.requires_deposit)
     is distinct from
     (old.tenant_id, old.code, old.client_profile_id, old.professional_id, old.service_id,
      old.starts_at, old.ends_at, old.occupied_until, old.service_name, old.professional_name,
      old.duration_minutes, old.buffer_minutes, old.price_minor, old.price_is_from, old.currency,
      old.deposit_percent, old.deposit_minor, old.policy_version, old.cancellation_window_hours,
      old.source, old.forced_outside_hours, old.created_by, old.created_at,
      old.credit_applied_minor, old.rescheduled_from, old.reschedule_count, old.requires_deposit) then
    raise exception 'Lo acordado en una reserva no se puede modificar' using errcode = '42501';
  end if;

  -- Lo que ya quedó registrado no se reescribe.
  if (old.checked_in_at is not null and new.checked_in_at is distinct from old.checked_in_at)
     or (old.started_at is not null and new.started_at is distinct from old.started_at)
     or (old.finished_at is not null and new.finished_at is distinct from old.finished_at)
     or (old.cancelled_by is not null and new.cancelled_by is distinct from old.cancelled_by)
     or (old.cancel_reason is not null and new.cancel_reason is distinct from old.cancel_reason)
     or (not v_correction and old.deposit_outcome is not null
         and (new.deposit_outcome, new.deposit_outcome_minor) is distinct from (old.deposit_outcome, old.deposit_outcome_minor))
     or (not v_correction and old.closed_at is not null
         and (new.closed_at, new.closed_by) is distinct from (old.closed_at, old.closed_by)) then
    raise exception 'Lo registrado en este turno no se puede cambiar' using errcode = '42501';
  end if;

  if new.status is distinct from old.status and not (
       (old.status = 'pending_payment' and new.status in ('confirmed', 'cancelled', 'expired'))
       or (old.status = 'confirmed' and new.status in ('cancelled', 'rescheduled', 'completed', 'no_show'))
       or (old.status = 'expired' and new.status = 'confirmed'
           and coalesce(current_setting('app.late_payment', true), '') = 'on')
       or (old.status = 'no_show' and new.status = 'completed' and v_correction)) then
    raise exception 'Cambio de estado no permitido: % → %', old.status, new.status using errcode = '22023';
  end if;
  return new;
end $$;

-- La regla de la seña: un turno sin seña siempre «conserva» y el monto es 0.
create or replace function app.deposit_terms(p_appointment uuid, p_at timestamptz)
returns table (
  deadline        timestamptz,   -- hasta cuándo se conserva la seña
  keeps_deposit   boolean,       -- p_at <= deadline
  deposit_minor   bigint,        -- la seña acordada
  refunded_minor  bigint,        -- lo que ya volvió a la clienta
  amount_minor    bigint         -- lo que se acredita o se pierde
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_appt public.appointments%rowtype;
  v_tz   text;
  v_deadline timestamptz;
  v_refunded bigint;
begin
  select * into v_appt from public.appointments where id = p_appointment;
  if v_appt.id is null then
    raise exception 'Reserva inexistente' using errcode = 'P0002';
  end if;
  select t.timezone into v_tz from public.tenants t where t.id = v_appt.tenant_id;
  v_deadline := app.deposit_deadline(v_appt.starts_at, v_appt.cancellation_window_hours, v_tz);
  v_refunded := least(app.deposit_refunded_minor(v_appt.id), v_appt.deposit_minor);
  -- Sin seña: nunca hay nada que conservar ni que perder (cancelar o cambiar no tiene consecuencias de plata).
  if not v_appt.requires_deposit then
    return query select v_deadline, true, 0::bigint, 0::bigint, 0::bigint;
    return;
  end if;
  return query select v_deadline, p_at <= v_deadline, v_appt.deposit_minor, v_refunded,
                      v_appt.deposit_minor - v_refunded;
end $$;

-- Reservar: el servicio decide si pide seña; sin seña, confirmado al reservar y sin usar saldo a favor.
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

  for v_cand in
    select p.id, p.display_name,
           coalesce(ps.duration_minutes_override, v_service.duration_minutes) as duration_minutes,
           coalesce(ps.price_minor_override, v_service.price_minor) as price_minor
    from public.professional_services ps
    join public.professionals p on p.id = ps.professional_id
    where ps.tenant_id = p_tenant and ps.service_id = v_service.id
      and (p_professional is null or p.id = p_professional)
      and p.is_active and p.archived_at is null
      and (p_source = 'staff' or p.accepts_online_booking)
    order by (select count(*) from public.appointments a
              where a.professional_id = p.id and a.status in ('pending_payment', 'confirmed')
                and (a.starts_at at time zone v_tenant.timezone)::date = (p_starts_at at time zone v_tenant.timezone)::date),
             p.position, p.display_name
  loop
    v_candidates := v_candidates + 1;
    perform app.expire_holds(v_cand.id, tstzrange(p_starts_at - interval '1 day', p_starts_at + interval '1 day'));

    if p_force_outside_hours then
      v_ok := true;
    elsif p_source = 'online' then
      v_ok := exists (select 1 from app.free_slots(p_tenant, v_service.id, v_cand.id, p_starts_at,
                                                    p_starts_at + interval '1 minute', true) f
                      where f.starts_at = p_starts_at);
    else
      v_ok := app.staff_slot_ok(p_tenant, v_cand.id, p_starts_at, v_cand.duration_minutes, v_service.buffer_after_minutes);
    end if;
    continue when not v_ok;

    v_dur := v_cand.duration_minutes;
    v_price := v_cand.price_minor;
    -- Seña por servicio: si el servicio no la pide, el turno va sin seña (0 %) y queda confirmado.
    if v_service.requires_deposit then
      v_pct := coalesce(v_service.deposit_percent, v_settings.deposit_percent);
      v_deposit_minor := (ceil(v_price * v_pct / 10000.0) * 100)::bigint;
    else
      v_pct := 0;
      v_deposit_minor := 0;
    end if;

    -- Saldo a favor: bloquea la ficha (dos reservas a la vez no usan el mismo saldo).
    perform 1 from public.client_profiles where id = p_client_profile and tenant_id = p_tenant for update;
    -- Si el estudio registra la seña como ya cobrada (transferencia o efectivo), el saldo
    -- no se toca: se usa solo cuando la seña queda por pagar.
    v_credit := case when p_paid_offline_method is null and v_service.requires_deposit
                     then least(app.credit_available(p_tenant, p_client_profile), v_deposit_minor) else 0 end;

    if not v_service.requires_deposit then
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

    v_tries := 0;
    loop
      begin
        perform set_config('app.event_detail',
          jsonb_strip_nulls(jsonb_build_object(
            'payment_method', case when v_deposit = 'paid_offline' then p_paid_offline_method end,
            'any_professional', p_professional is null,
            'credit_applied_minor', nullif(v_credit, 0)))::text, true);
        insert into public.appointments (
          tenant_id, code, client_profile_id, professional_id, service_id,
          starts_at, ends_at, occupied_until,
          service_name, professional_name, duration_minutes, buffer_minutes,
          price_minor, price_is_from, currency, deposit_percent, deposit_minor,
          policy_version, cancellation_window_hours,
          status, deposit_status, hold_expires_at, source, forced_outside_hours, client_note, created_by,
          credit_applied_minor, requires_deposit)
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
          v_credit, v_service.requires_deposit)
        returning * into v_row;
        perform set_config('app.event_detail', '', true);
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
        when exclusion_violation then
          v_conflict := true;
          exit;
      end;
    end loop;
  end loop;

  if v_conflict then
    raise exception 'Ese horario se acaba de ocupar. Elegí otro.' using errcode = '23P01';
  end if;
  if v_candidates = 0 then
    if p_professional is null then
      raise exception 'Ninguna profesional hace ese servicio' using errcode = 'P0002';
    end if;
    raise exception 'Esa profesional no hace ese servicio' using errcode = 'P0002';
  end if;
  raise exception 'Ese horario no está disponible. Elegí otro.' using errcode = '22023';
end $$;

-- Panel: un servicio sin seña no tiene nada que cobrar al reservar (antes de pedir la caja abierta).
create or replace function public.create_manual_booking(
  p_tenant uuid,
  p_client_profile uuid,
  p_new_client_name text,
  p_new_client_phone text,
  p_service uuid,
  p_professional uuid,
  p_starts_at timestamptz,
  p_force_outside_hours boolean,
  p_paid_offline_method text,   -- null = esperando pago; un medio del estudio = ya cobrada
  p_note text default null
) returns table (appointment_id uuid, code text, status public.appointment_status, hold_expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_profile uuid := p_client_profile;
  v_row     public.appointments%rowtype;
begin
  if not app.can(p_tenant, 'agenda.manage') then
    raise exception 'No tenés permiso para cargar turnos' using errcode = '42501';
  end if;
  if p_paid_offline_method is not null then
    if exists (select 1 from public.services s where s.id = p_service and s.tenant_id = p_tenant and not s.requires_deposit) then
      raise exception 'Este servicio no pide seña: no hay nada que cobrar al reservar' using errcode = '22023';
    end if;
    if not app.is_studio_method(p_paid_offline_method) then
      raise exception 'Medio de pago inválido' using errcode = '22023';
    end if;
    if not app.can(p_tenant, 'cash.manage') then
      raise exception 'No tenés permiso para registrar cobros' using errcode = '42501';
    end if;
    perform app.lock_open_session(p_tenant);
  end if;
  if p_professional is null then
    raise exception 'Elegí la profesional' using errcode = '22023';
  end if;

  if v_profile is null then
    if p_new_client_name is null or char_length(btrim(p_new_client_name)) not between 2 and 120 then
      raise exception 'Ingresá el nombre de la clienta' using errcode = '22023';
    end if;
    if p_new_client_phone is null or btrim(p_new_client_phone) !~ '^\+?[0-9 ()-]{6,30}$' then
      raise exception 'Ingresá un teléfono válido de la clienta' using errcode = '22023';
    end if;
    insert into public.client_profiles (tenant_id, full_name, phone, source, created_by)
    values (p_tenant, btrim(p_new_client_name), btrim(p_new_client_phone), 'staff', auth.uid())
    returning id into v_profile;
  elsif not exists (select 1 from public.client_profiles where id = v_profile and tenant_id = p_tenant) then
    raise exception 'La clienta no es de este estudio' using errcode = 'P0002';
  end if;

  v_row := app.create_appointment(p_tenant, v_profile, p_service, p_professional, p_starts_at, 'staff',
                                  coalesce(p_force_outside_hours, false), p_paid_offline_method, p_note);
  return query select v_row.id, v_row.code, v_row.status, v_row.hold_expires_at;
end $$;

-- Reprogramar: un turno sin seña pasa al horario nuevo sin seña y sin consecuencias.
create or replace function app.reschedule_appointment(
  p_appointment uuid, p_professional uuid, p_starts_at timestamptz, p_origin text,
  p_force_outside_hours boolean, p_paid_offline_method text, p_expected text
) returns public.appointments
language plpgsql security definer set search_path = '' as $$
declare
  v_old      public.appointments%rowtype;
  v_new      public.appointments%rowtype;
  v_tenant   public.tenants%rowtype;
  v_settings public.tenant_settings%rowtype;
  v_service  public.services%rowtype;
  v_pro      record;
  v_terms    record;
  v_outcome  public.deposit_outcome;
  v_ok       boolean;
  v_credit   bigint := 0;
  v_status   public.appointment_status;
  v_deposit  public.deposit_status;
  v_tries    integer := 0;
  v_constraint text;
begin
  select * into v_old from public.appointments where id = p_appointment for update;
  if v_old.id is null then
    raise exception 'No encontramos ese turno' using errcode = 'P0002';
  end if;
  if v_old.status = 'pending_payment' then
    raise exception 'Este turno todavía espera el pago de la seña: liberalo y reservá otro horario' using errcode = '22023';
  end if;
  if v_old.status <> 'confirmed' then
    raise exception 'Este turno ya está cerrado y no se puede cambiar' using errcode = '22023';
  end if;
  if p_origin = 'site' then
    if v_old.starts_at <= now() then
      raise exception 'El turno ya empezó: escribile al estudio' using errcode = '22023';
    end if;
    if v_old.reschedule_count >= 1 then
      raise exception 'Este turno ya se cambió una vez. Para cambiarlo de nuevo, escribile al estudio.' using errcode = '22023';
    end if;
  end if;
  if p_starts_at is null or p_starts_at <= now() then
    raise exception 'Elegí un horario que todavía no haya pasado' using errcode = '22023';
  end if;
  if p_starts_at = v_old.starts_at and p_professional is not distinct from v_old.professional_id then
    raise exception 'Elegí un día, horario o profesional distinto' using errcode = '22023';
  end if;
  if p_paid_offline_method is not null and p_paid_offline_method not in ('transfer', 'cash') then
    raise exception 'Medio de pago inválido' using errcode = '22023';
  end if;

  select * into v_tenant from public.tenants where id = v_old.tenant_id;
  select * into v_settings from public.tenant_settings where tenant_id = v_old.tenant_id;

  -- Servicio: el mismo. Online, solo si se sigue ofreciendo online.
  if p_origin = 'site' then
    v_service := app.bookable_service(v_old.tenant_id, v_old.service_id);
  else
    select * into v_service from public.services
    where id = v_old.service_id and tenant_id = v_old.tenant_id and is_active and archived_at is null;
  end if;
  if v_service.id is null then
    raise exception 'Ese servicio ya no se ofrece. Escribile al estudio.' using errcode = 'P0002';
  end if;

  -- Profesional: una que haga el servicio (la misma si no se elige otra).
  select p.id, p.display_name,
         coalesce(ps.duration_minutes_override, v_service.duration_minutes) as duration_minutes
    into v_pro
  from public.professional_services ps
  join public.professionals p on p.id = ps.professional_id
  where ps.tenant_id = v_old.tenant_id and ps.service_id = v_service.id
    and p.id = coalesce(p_professional, v_old.professional_id)
    and p.is_active and p.archived_at is null
    and (p_origin <> 'site' or p.accepts_online_booking);
  if v_pro.id is null then
    raise exception 'Esa profesional no hace ese servicio' using errcode = 'P0002';
  end if;

  if p_origin = 'site' then
    if p_starts_at < now() + make_interval(mins => v_settings.booking_min_notice_minutes) then
      raise exception 'Para cambiar online se necesitan al menos % de anticipación',
        case when v_settings.booking_min_notice_minutes % 60 = 0
             then (v_settings.booking_min_notice_minutes / 60) || ' horas'
             else v_settings.booking_min_notice_minutes || ' minutos' end
        using errcode = '22023';
    end if;
    if p_starts_at > now() + make_interval(days => v_settings.booking_horizon_days) then
      raise exception 'Se puede reservar online hasta % días adelante', v_settings.booking_horizon_days using errcode = '22023';
    end if;
  end if;

  -- Consecuencia (C3/C4), la misma regla que al cancelar.
  select * into v_terms from app.deposit_terms(v_old.id, now());
  v_outcome := case when not v_old.requires_deposit then 'none'
                    when v_terms.keeps_deposit then 'transferred' else 'forfeited' end;
  if p_expected is distinct from v_outcome::text then
    if v_outcome = 'forfeited' then
      raise exception 'Pasó el plazo: ahora la seña se pierde y hay que pagar una nueva. Revisá y confirmá de nuevo.' using errcode = '22023';
    end if;
    raise exception 'Cambió lo que pasa con la seña. Revisá y confirmá de nuevo.' using errcode = '22023';
  end if;
  if v_outcome = 'none' and p_paid_offline_method is not null then
    raise exception 'Este turno no pide seña: no hay nada que cobrar' using errcode = '22023';
  end if;
  if v_outcome = 'transferred' and p_paid_offline_method is not null then
    raise exception 'La seña pasa entera al turno nuevo: no hay que cobrar nada' using errcode = '22023';
  end if;

  -- 1) El turno viejo libera su horario (si algo falla después, se deshace todo).
  perform set_config('app.event_detail', jsonb_strip_nulls(jsonb_build_object(
    'origin', p_origin, 'outcome', v_outcome, 'amount_minor', v_terms.amount_minor,
    'deadline', v_terms.deadline, 'at', now(), 'to_starts_at', p_starts_at,
    'to_professional', v_pro.display_name))::text, true);
  update public.appointments
     set status = 'rescheduled', deposit_outcome = v_outcome, deposit_outcome_minor = v_terms.amount_minor,
         closed_at = now(), closed_by = auth.uid()
   where id = v_old.id;
  perform set_config('app.event_detail', '', true);

  -- 2) ¿Está libre el horario nuevo?
  perform app.expire_holds(v_pro.id, tstzrange(p_starts_at - interval '1 day', p_starts_at + interval '1 day'));
  if p_force_outside_hours and p_origin = 'panel' then
    v_ok := true;
  elsif p_origin = 'site' then
    v_ok := exists (select 1 from app.free_slots(v_old.tenant_id, v_service.id, v_pro.id, p_starts_at,
                                                  p_starts_at + interval '1 minute', true) f
                    where f.starts_at = p_starts_at);
  else
    v_ok := app.staff_slot_ok(v_old.tenant_id, v_pro.id, p_starts_at, v_pro.duration_minutes, v_service.buffer_after_minutes);
  end if;
  if not v_ok then
    raise exception 'Ese horario no está disponible. Elegí otro.' using errcode = '22023';
  end if;

  -- 3) El turno nuevo: misma foto de lo acordado (precio, seña, política), otro horario.
  if v_outcome = 'none' then
    v_status := 'confirmed';
    v_deposit := 'not_required';
    v_credit := 0;
  elsif v_outcome = 'transferred' then
    v_status := 'confirmed';
    v_deposit := 'transferred';
    v_credit := v_old.credit_applied_minor;   -- la seña sigue compuesta igual (para devoluciones)
  else
    perform 1 from public.client_profiles where id = v_old.client_profile_id for update;
    v_credit := case when p_paid_offline_method is not null and p_origin = 'panel' then 0
                     else least(app.credit_available(v_old.tenant_id, v_old.client_profile_id), v_old.deposit_minor) end;
    if v_credit > 0 and v_credit = v_old.deposit_minor then
      v_status := 'confirmed';
      v_deposit := 'credit';
    elsif p_paid_offline_method is not null and p_origin = 'panel' then
      if not app.can(v_old.tenant_id, 'cash.manage') then
        raise exception 'No tenés permiso para registrar cobros' using errcode = '42501';
      end if;
      v_status := 'confirmed';
      v_deposit := 'paid_offline';
    else
      v_status := 'pending_payment';
      v_deposit := 'pending';
    end if;
  end if;

  loop
    begin
      perform set_config('app.event_detail', jsonb_strip_nulls(jsonb_build_object(
        'rescheduled_from', v_old.code, 'origin', p_origin,
        'payment_method', case when v_deposit = 'paid_offline' then p_paid_offline_method end,
        'credit_applied_minor', case when v_deposit <> 'transferred' then nullif(v_credit, 0) end))::text, true);
      insert into public.appointments (
        tenant_id, code, client_profile_id, professional_id, service_id,
        starts_at, ends_at, occupied_until,
        service_name, professional_name, duration_minutes, buffer_minutes,
        price_minor, price_is_from, currency, deposit_percent, deposit_minor,
        policy_version, cancellation_window_hours,
        status, deposit_status, hold_expires_at, source, forced_outside_hours, client_note, created_by,
        credit_applied_minor, rescheduled_from, reschedule_count, requires_deposit)
      values (
        v_old.tenant_id, app.generate_booking_code(), v_old.client_profile_id, v_pro.id, v_old.service_id,
        p_starts_at, p_starts_at + make_interval(mins => v_pro.duration_minutes),
        p_starts_at + make_interval(mins => v_pro.duration_minutes + v_service.buffer_after_minutes),
        v_old.service_name, v_pro.display_name, v_pro.duration_minutes, v_service.buffer_after_minutes,
        v_old.price_minor, v_old.price_is_from, v_old.currency, v_old.deposit_percent, v_old.deposit_minor,
        v_old.policy_version, v_old.cancellation_window_hours,
        v_status, v_deposit,
        case when v_status = 'pending_payment'
             then least(now() + make_interval(mins => v_settings.booking_hold_minutes), p_starts_at) end,
        case when p_origin = 'site' then 'online'::public.appointment_source else 'staff'::public.appointment_source end,
        coalesce(p_force_outside_hours, false) and p_origin = 'panel', v_old.client_note, auth.uid(),
        v_credit, v_old.id, v_old.reschedule_count + 1, v_old.requires_deposit)
      returning * into v_new;
      perform set_config('app.event_detail', '', true);
      exit;
    exception
      when unique_violation then
        get stacked diagnostics v_constraint = constraint_name;
        if v_constraint = 'appointments_one_pending_online' then
          raise exception 'Ya tenés una reserva esperando pago. Pagala o liberala antes de cambiar este turno.' using errcode = '22023';
        end if;
        if v_constraint <> 'appointments_code_unique' then
          raise;
        end if;
        v_tries := v_tries + 1;
        if v_tries > 5 then raise; end if;
      when exclusion_violation then
        raise exception 'Ese horario se acaba de ocupar. Elegí otro.' using errcode = '23P01';
    end;
  end loop;

  if v_deposit not in ('transferred', 'not_required') and v_credit > 0 then
    if app.consume_credit(v_old.tenant_id, v_old.client_profile_id, v_credit, 'used_in_booking', v_new.id, null) <> v_credit then
      raise exception 'No se pudo usar el saldo a favor' using errcode = '40001';
    end if;
  end if;
  perform app.appointment_note(v_new.id, 'rescheduled_in',
    jsonb_build_object('from_code', v_old.code, 'from_starts_at', v_old.starts_at, 'outcome', v_outcome));
  return v_new;
end $$;

-- Cancelar: un turno sin seña se cancela sin consecuencias de plata.
create or replace function app.cancel_appointment(
  p_appointment uuid, p_by public.cancel_party, p_reason text, p_refund_mode text,
  p_refund_method text, p_expected text, p_origin text
) returns table (outcome public.deposit_outcome, amount_minor bigint)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_appt    public.appointments%rowtype;
  v_terms   record;
  v_outcome public.deposit_outcome;
  v_amount  bigint;
  v_days    integer;
  v_pay     public.payments%rowtype;
  v_paid    public.deposit_status;
  v_reason  text := nullif(btrim(p_reason), '');
begin
  select * into v_appt from public.appointments where id = p_appointment for update;
  if v_appt.id is null then
    raise exception 'No encontramos ese turno' using errcode = 'P0002';
  end if;
  if v_appt.status = 'pending_payment' then
    raise exception 'Este turno todavía espera el pago de la seña: se libera sin consecuencias' using errcode = '22023';
  end if;
  if v_appt.status <> 'confirmed' then
    raise exception 'Este turno ya está cerrado y no se puede cancelar' using errcode = '22023';
  end if;
  if p_origin = 'site' and v_appt.starts_at <= now() then
    raise exception 'El turno ya empezó: escribile al estudio' using errcode = '22023';
  end if;
  if v_reason is not null and char_length(v_reason) > 200 then
    raise exception 'El motivo puede tener hasta 200 caracteres' using errcode = '22023';
  end if;

  select * into v_terms from app.deposit_terms(v_appt.id, now());
  v_paid := app.deposit_paid_status(v_appt.id);

  if not v_appt.requires_deposit then
    -- Sin seña: nada que acreditar, devolver ni perder. Si cancela el estudio, igual se pide el motivo.
    if p_by = 'studio' and (v_reason is null or char_length(v_reason) < 3) then
      raise exception 'Escribí el motivo: la clienta lo va a ver' using errcode = '22023';
    end if;
    v_outcome := 'none';
    v_amount := 0;
  elsif p_by = 'client' then
    v_outcome := case when v_terms.keeps_deposit then 'credited' else 'forfeited' end;
    v_amount := v_terms.amount_minor;
  else
    if v_reason is null or char_length(v_reason) < 3 then
      raise exception 'Escribí el motivo: la clienta lo va a ver' using errcode = '22023';
    end if;
    if p_refund_mode is null or p_refund_mode not in ('credit', 'refund') then
      raise exception 'Elegí si la clienta prefiere saldo a favor o la devolución' using errcode = '22023';
    end if;
    v_outcome := case when p_refund_mode = 'refund' then 'refunded' else 'credited' end;
    v_amount := v_terms.amount_minor;
  end if;

  if p_expected is distinct from v_outcome::text then
    if v_outcome = 'forfeited' then
      raise exception 'Pasó el plazo: ahora la seña se pierde. Revisá y confirmá de nuevo.' using errcode = '22023';
    end if;
    raise exception 'Cambió lo que pasa con la seña. Revisá y confirmá de nuevo.' using errcode = '22023';
  end if;

  if v_outcome = 'refunded' then
    if v_paid = 'paid_offline' and coalesce(p_refund_method, '') not in ('transfer', 'cash') then
      raise exception 'Indicá cómo le devolviste la seña (transferencia o efectivo)' using errcode = '22023';
    end if;
    v_amount := greatest(v_terms.amount_minor - v_appt.credit_applied_minor, 0);
  end if;

  perform set_config('app.event_detail', jsonb_strip_nulls(jsonb_build_object(
    'by', p_by, 'origin', p_origin, 'outcome', v_outcome, 'amount_minor', v_amount,
    'deadline', v_terms.deadline, 'at', now(), 'note', v_reason))::text, true);
  update public.appointments
     set status = 'cancelled', cancelled_by = p_by, cancel_reason = v_reason,
         deposit_outcome = v_outcome, deposit_outcome_minor = v_amount,
         closed_at = now(), closed_by = auth.uid()
   where id = v_appt.id;
  perform set_config('app.event_detail', '', true);

  select p.credit_expiry_days into v_days
  from public.tenant_policy_versions p where p.tenant_id = v_appt.tenant_id and p.version = v_appt.policy_version;

  if v_outcome = 'credited' and v_amount > 0 then
    perform app.add_credit_lot(v_appt.tenant_id, v_appt.client_profile_id,
      case when p_by = 'studio' then 'studio_cancellation_credit' else 'cancellation_credit' end,
      v_amount, v_appt.id, v_days, null);
  elsif v_outcome = 'refunded' then
    if v_appt.credit_applied_minor > 0 then
      perform app.add_credit_lot(v_appt.tenant_id, v_appt.client_profile_id, 'studio_cancellation_credit',
        v_appt.credit_applied_minor, v_appt.id, v_days, null);
    end if;
    for v_pay in
      select * from public.payments p
      where p.appointment_id in (select c.appointment_id from app.deposit_chain(v_appt.id) c)
        and p.outcome in ('applied', 'late_confirmed') and p.status = 'approved'
      for update
    loop
      perform app.request_refund(v_pay, 'studio_cancelled');
    end loop;
    if v_paid = 'paid_offline' and v_amount > 0 then
      perform app.appointment_note(v_appt.id, 'refunded_offline',
        jsonb_build_object('method', p_refund_method, 'amount_minor', v_amount));
    end if;
  end if;

  return query select v_outcome, v_amount;
end $$;

-- Lo que ve la pantalla antes de cancelar o cambiar: también si el turno pide seña.
drop function public.get_my_booking_terms(text, text);
drop function public.get_booking_terms(uuid);
drop function app.booking_terms(uuid);
create or replace function app.booking_terms(p_appointment uuid)
returns table (
  status public.appointment_status, starts_at timestamptz, deadline timestamptz, keeps_deposit boolean,
  deposit_minor bigint, amount_minor bigint, currency text, cancellation_window_hours smallint,
  can_cancel boolean, can_reschedule_online boolean, reschedule_count smallint,
  service_id uuid, professional_id uuid, requires_deposit boolean
)
language sql stable security definer set search_path = '' as $$
  select a.status, a.starts_at, t.deadline, t.keeps_deposit, t.deposit_minor, t.amount_minor, a.currency::text,
         a.cancellation_window_hours,
         a.status = 'confirmed' and a.starts_at > now(),
         a.status = 'confirmed' and a.starts_at > now() and a.reschedule_count < 1,
         a.reschedule_count, a.service_id, a.professional_id, a.requires_deposit
  from public.appointments a, app.deposit_terms(a.id, now()) t
  where a.id = p_appointment
$$;
revoke execute on function app.booking_terms(uuid) from public, anon, authenticated;

create or replace function public.get_my_booking_terms(p_slug text, p_code text)
returns table (
  status public.appointment_status, starts_at timestamptz, deadline timestamptz, keeps_deposit boolean,
  deposit_minor bigint, amount_minor bigint, currency text, cancellation_window_hours smallint,
  can_cancel boolean, can_reschedule_online boolean, reschedule_count smallint,
  service_id uuid, professional_id uuid, requires_deposit boolean
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_id uuid := app.my_appointment_id(p_slug, p_code);
begin
  if v_id is null then
    raise exception 'No encontramos una reserva tuya con ese código' using errcode = 'P0002';
  end if;
  return query select * from app.booking_terms(v_id);
end $$;
revoke execute on function public.get_my_booking_terms(text, text) from public, anon;
grant execute on function public.get_my_booking_terms(text, text) to authenticated;

create or replace function public.get_booking_terms(p_appointment uuid)
returns table (
  status public.appointment_status, starts_at timestamptz, deadline timestamptz, keeps_deposit boolean,
  deposit_minor bigint, amount_minor bigint, currency text, cancellation_window_hours smallint,
  can_cancel boolean, can_reschedule_online boolean, reschedule_count smallint,
  service_id uuid, professional_id uuid, requires_deposit boolean
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_appt public.appointments%rowtype;
begin
  select * into v_appt from public.appointments where id = p_appointment;
  if v_appt.id is null or not (app.has_permission(v_appt.tenant_id, 'agenda.read_all')
       or (app.has_permission(v_appt.tenant_id, 'agenda.read_own')
           and v_appt.professional_id = app.my_professional_id(v_appt.tenant_id))) then
    raise exception 'No encontramos ese turno' using errcode = 'P0002';
  end if;
  return query select * from app.booking_terms(p_appointment);
end $$;
revoke execute on function public.get_booking_terms(uuid) from public, anon;
grant execute on function public.get_booking_terms(uuid) to authenticated;

-- Atendida: sin seña, el resultado es «sin seña».
create or replace function public.mark_attendance(p_appointment uuid, p_step text)
returns public.appointment_status
language plpgsql security definer set search_path = '' as $$
declare
  v_appt  public.appointments%rowtype;
  v_terms record;
begin
  select * into v_appt from public.appointments where id = p_appointment for update;
  if v_appt.id is null or not app.can_mark_attendance(v_appt) then
    raise exception 'No tenés permiso para marcar este turno' using errcode = '42501';
  end if;
  if p_step is null or p_step not in ('checked_in', 'started', 'finished') then
    raise exception 'Paso inválido' using errcode = '22023';
  end if;
  if v_appt.status <> 'confirmed' then
    raise exception 'Este turno no está confirmado (%): no se puede marcar', v_appt.status using errcode = '22023';
  end if;
  if now() < v_appt.starts_at - interval '2 hours' then
    raise exception 'Todavía falta para este turno: se puede marcar desde 2 horas antes' using errcode = '22023';
  end if;

  if p_step = 'checked_in' then
    if v_appt.checked_in_at is not null then
      raise exception 'Ya figura que llegó' using errcode = '22023';
    end if;
    update public.appointments set checked_in_at = now() where id = v_appt.id;
    perform app.appointment_note(v_appt.id, 'checked_in', '{}'::jsonb);
  elsif p_step = 'started' then
    if v_appt.started_at is not null then
      raise exception 'Ya figura que empezó' using errcode = '22023';
    end if;
    update public.appointments
       set checked_in_at = coalesce(checked_in_at, now()), started_at = now()
     where id = v_appt.id;
    perform app.appointment_note(v_appt.id, 'started', '{}'::jsonb);
  else
    select * into v_terms from app.deposit_terms(v_appt.id, now());
    perform set_config('app.event_detail', jsonb_build_object(
      'deposit_outcome', case when v_appt.requires_deposit then 'applied' else 'none' end,
      'amount_minor', v_terms.amount_minor)::text, true);
    update public.appointments
       set checked_in_at = coalesce(checked_in_at, now()), started_at = coalesce(started_at, now()),
           finished_at = now(), status = 'completed',
           deposit_outcome = case when v_appt.requires_deposit then 'applied' else 'none' end::public.deposit_outcome,
           deposit_outcome_minor = v_terms.amount_minor,
           closed_at = now(), closed_by = auth.uid()
     where id = v_appt.id;
    perform set_config('app.event_detail', '', true);
    return 'completed';
  end if;
  return 'confirmed';
end $$;

-- Falta: sin seña, se anota la falta y nada más.
create or replace function public.mark_no_show(p_appointment uuid)
returns public.deposit_outcome
language plpgsql security definer set search_path = '' as $$
declare
  v_appt    public.appointments%rowtype;
  v_terms   record;
  v_forfeit boolean;
  v_days    integer;
  v_outcome public.deposit_outcome;
begin
  select * into v_appt from public.appointments where id = p_appointment for update;
  if v_appt.id is null or not app.can(v_appt.tenant_id, 'agenda.manage') then
    raise exception 'No tenés permiso para marcar faltas' using errcode = '42501';
  end if;
  if v_appt.status <> 'confirmed' then
    raise exception 'Este turno no está confirmado (%): no se puede marcar la falta', v_appt.status using errcode = '22023';
  end if;
  if now() < v_appt.starts_at then
    raise exception 'La falta se marca desde la hora del turno' using errcode = '22023';
  end if;
  if v_appt.checked_in_at is not null then
    raise exception 'Figura que la clienta llegó: no puede ser una falta' using errcode = '22023';
  end if;

  select * into v_terms from app.deposit_terms(v_appt.id, now());
  select p.no_show_forfeits_deposit, p.credit_expiry_days into v_forfeit, v_days
  from public.tenant_policy_versions p where p.tenant_id = v_appt.tenant_id and p.version = v_appt.policy_version;
  v_outcome := case when not v_appt.requires_deposit then 'none'
                    when coalesce(v_forfeit, true) then 'forfeited' else 'credited' end;

  perform set_config('app.event_detail', jsonb_build_object('deposit_outcome', v_outcome,
    'amount_minor', v_terms.amount_minor)::text, true);
  update public.appointments
     set status = 'no_show', deposit_outcome = v_outcome, deposit_outcome_minor = v_terms.amount_minor,
         closed_at = now(), closed_by = auth.uid()
   where id = v_appt.id;
  perform set_config('app.event_detail', '', true);

  -- La falta queda en la ficha (estado no_show, que cuentan las estadísticas de asistencia) y en el
  -- historial del turno (evento del cambio de estado). Sin seña, sin ninguna consecuencia de plata.
  if v_outcome = 'credited' and v_terms.amount_minor > 0 then
    perform app.add_credit_lot(v_appt.tenant_id, v_appt.client_profile_id, 'no_show_credit',
      v_terms.amount_minor, v_appt.id, v_days, null);
  end if;
  return v_outcome;
end $$;

-- Corregir una falta: también las de turnos sin seña.
create or replace function public.correct_no_show(p_appointment uuid, p_reason text)
returns public.appointment_status
language plpgsql security definer set search_path = '' as $$
declare
  v_appt   public.appointments%rowtype;
  v_reason text := nullif(btrim(p_reason), '');
begin
  select * into v_appt from public.appointments where id = p_appointment for update;
  if v_appt.id is null or not app.can(v_appt.tenant_id, 'agenda.manage') then
    raise exception 'No tenés permiso para corregir faltas' using errcode = '42501';
  end if;
  if v_appt.status <> 'no_show' then
    raise exception 'Este turno no figura como falta' using errcode = '22023';
  end if;
  if v_appt.closed_at < now() - interval '7 days' then
    raise exception 'Pasaron más de 7 días: la falta ya no se puede corregir' using errcode = '22023';
  end if;
  if v_appt.deposit_outcome not in ('forfeited', 'none') then
    raise exception 'La seña de esta falta pasó al saldo: corregilo ajustando el saldo de la clienta' using errcode = '22023';
  end if;
  if v_reason is null or char_length(v_reason) not between 3 and 200 then
    raise exception 'Escribí el motivo de la corrección (de 3 a 200 caracteres)' using errcode = '22023';
  end if;

  perform set_config('app.no_show_correction', 'on', true);
  perform set_config('app.event_detail', jsonb_build_object('correction', true, 'note', v_reason)::text, true);
  begin
    update public.appointments
       set status = 'completed',
           deposit_outcome = case when v_appt.requires_deposit then 'applied' else 'none' end::public.deposit_outcome,
           checked_in_at = coalesce(checked_in_at, v_appt.starts_at),
           started_at = coalesce(started_at, v_appt.starts_at),
           finished_at = coalesce(finished_at, v_appt.ends_at),
           closed_at = now(), closed_by = auth.uid()
     where id = v_appt.id;
  exception when exclusion_violation then
    raise exception 'No se puede corregir: en ese horario ya se cargó otro turno de la misma profesional' using errcode = '22023';
  end;
  perform set_config('app.event_detail', '', true);
  perform set_config('app.no_show_correction', '', true);
  perform app.appointment_note(v_appt.id, 'no_show_corrected', jsonb_build_object('note', v_reason));
  return 'completed';
end $$;

-- Sitio: cada opción y la vista previa dicen si el servicio pide seña (sin seña, seña 0).
drop function public.get_service_options(text, uuid);
create or replace function public.get_service_options(p_slug text, p_service uuid)
returns table (professional_id uuid, display_name text, photo_path text,
               duration_minutes integer, price_minor bigint, deposit_minor bigint, requires_deposit boolean)
language sql stable security definer set search_path = '' as $$
  select e.professional_id, e.display_name, e.photo_path, e.duration_minutes, e.price_minor,
         case when sv.requires_deposit
              then (ceil(e.price_minor * coalesce(sv.deposit_percent, st.deposit_percent) / 10000.0) * 100)::bigint
              else 0::bigint end,
         sv.requires_deposit
  from app.eligible_professionals(app.online_booking_tenant(p_slug), p_service, null) e
  join public.services sv on sv.id = p_service
  join public.tenant_settings st on st.tenant_id = sv.tenant_id
  order by e.sort_order, e.display_name
$$;
revoke execute on function public.get_service_options(text, uuid) from public;
grant execute on function public.get_service_options(text, uuid) to anon, authenticated;

drop function public.preview_booking(text, uuid, uuid, timestamptz);
create or replace function public.preview_booking(p_slug text, p_service uuid, p_professional uuid, p_starts_at timestamptz)
returns table (professional_id uuid, professional_name text, duration_minutes integer, ends_at timestamptz,
               price_minor bigint, price_is_from boolean, deposit_minor bigint, currency char(3),
               requires_deposit boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_tenant  uuid := app.online_booking_tenant(p_slug);
  v_tz      text;
  v_service public.services%rowtype;
  v_pct     smallint;
  v_cur     char(3);
  v_cand    record;
begin
  if v_tenant is null or p_starts_at is null then
    return;
  end if;
  v_service := app.bookable_service(v_tenant, p_service);
  if v_service.id is null then
    return;
  end if;
  select t.timezone, t.currency,
         case when v_service.requires_deposit then coalesce(v_service.deposit_percent, s.deposit_percent) else 0 end
    into v_tz, v_cur, v_pct
  from public.tenants t join public.tenant_settings s on s.tenant_id = t.id where t.id = v_tenant;

  for v_cand in
    select e.professional_id, e.display_name, e.duration_minutes, e.price_minor
    from app.eligible_professionals(v_tenant, p_service, p_professional) e
    order by (select count(*) from public.appointments a
              where a.professional_id = e.professional_id
                and (a.status in ('confirmed', 'completed') or (a.status = 'pending_payment' and a.hold_expires_at > now()))
                and (a.starts_at at time zone v_tz)::date = (p_starts_at at time zone v_tz)::date),
             e.sort_order, e.display_name
  loop
    if exists (select 1 from app.free_slots(v_tenant, p_service, v_cand.professional_id, p_starts_at,
                                            p_starts_at + interval '1 minute', true) f
               where f.starts_at = p_starts_at) then
      return query select v_cand.professional_id, v_cand.display_name, v_cand.duration_minutes,
                          p_starts_at + make_interval(mins => v_cand.duration_minutes),
                          v_cand.price_minor, v_service.price_is_from,
                          (ceil(v_cand.price_minor * v_pct / 10000.0) * 100)::bigint, v_cur,
                          v_service.requires_deposit;
      return;
    end if;
  end loop;
end $$;
revoke execute on function public.preview_booking(text, uuid, uuid, timestamptz) from public;
grant execute on function public.preview_booking(text, uuid, uuid, timestamptz) to anon, authenticated;
