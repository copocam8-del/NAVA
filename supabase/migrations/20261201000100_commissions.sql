-- =====================================================================
-- Comisiones por profesional (01/12/2026). Es SOLO un reporte: no mueve plata ni toca la caja.
--   * professional_commissions: el % de cada profesional (0 a 100, dos decimales; sin fila = 0 %).
--     Lo carga quien tiene team.manage, con set_professional_commission (auditado).
--   * appointment_commissions: foto del % al cerrar un turno como ATENDIDO (trigger, una sola vez,
--     solo agregado). Cambiar el % después no altera lo pasado.
--   * commission_report: por turno atendido del período (día del estudio): precio acordado +
--     adicionales − descuentos, % de la foto y comisión. reports.read ve todo el estudio; una
--     profesional con cuenta vinculada, solo lo suyo.
--   * Privacidad: el % lo ven team.manage, reports.read y la propia profesional; nadie más del equipo.
-- =====================================================================

create table public.professional_commissions (
  tenant_id           uuid not null references public.tenants (id) on delete restrict,
  professional_id     uuid primary key,
  commission_percent  numeric(5,2) not null default 0,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  constraint professional_commissions_professional_fk foreign key (tenant_id, professional_id)
    references public.professionals (tenant_id, id) on delete restrict,
  constraint professional_commissions_percent check (commission_percent between 0 and 100)
);
comment on table public.professional_commissions is
  'Porcentaje de comisión de cada profesional (sin fila = 0 %). Se escribe solo con set_professional_commission.';

alter table public.professional_commissions enable row level security;
alter table public.professional_commissions force row level security;
revoke all on public.professional_commissions from anon, authenticated;
grant select on public.professional_commissions to authenticated;
grant all on public.professional_commissions to service_role;
create policy professional_commissions_select on public.professional_commissions for select to authenticated
  using (app.has_permission(tenant_id, 'team.manage') or app.has_permission(tenant_id, 'reports.read')
         or (app.is_member(tenant_id) and professional_id = app.my_professional_id(tenant_id)));

create table public.appointment_commissions (
  tenant_id           uuid not null references public.tenants (id) on delete restrict,
  appointment_id      uuid primary key,
  professional_id     uuid not null,
  commission_percent  numeric(5,2) not null,
  created_at          timestamptz not null default now(),
  constraint appointment_commissions_appointment_fk foreign key (tenant_id, appointment_id)
    references public.appointments (tenant_id, id) on delete restrict,
  constraint appointment_commissions_professional_fk foreign key (tenant_id, professional_id)
    references public.professionals (tenant_id, id) on delete restrict,
  constraint appointment_commissions_percent check (commission_percent between 0 and 100)
);
create index appointment_commissions_professional on public.appointment_commissions (tenant_id, professional_id);
comment on table public.appointment_commissions is
  'Foto del % de comisión de cada turno atendido (al cerrarse). Solo agregado.';

alter table public.appointment_commissions enable row level security;
alter table public.appointment_commissions force row level security;
revoke all on public.appointment_commissions from anon, authenticated;
grant select on public.appointment_commissions to authenticated;
grant all on public.appointment_commissions to service_role;
create policy appointment_commissions_select on public.appointment_commissions for select to authenticated
  using (app.has_permission(tenant_id, 'reports.read')
         or (app.is_member(tenant_id) and professional_id = app.my_professional_id(tenant_id)));
create trigger appointment_commissions_append_only before update or delete on public.appointment_commissions
  for each row execute function app.prevent_mutation();
create trigger appointment_commissions_no_truncate before truncate on public.appointment_commissions
  for each statement execute function app.prevent_mutation();

-- ---------------------------------------------------------------------
-- Foto del % al cerrar el turno como atendido (también al corregir una falta)
-- ---------------------------------------------------------------------
create or replace function app.snapshot_commission() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'completed' and (tg_op = 'INSERT' or old.status is distinct from 'completed') then
    insert into public.appointment_commissions (tenant_id, appointment_id, professional_id, commission_percent)
    values (new.tenant_id, new.id, new.professional_id,
            coalesce((select pc.commission_percent from public.professional_commissions pc
                      where pc.professional_id = new.professional_id), 0))
    on conflict (appointment_id) do nothing;
  end if;
  return null;
end $$;
revoke execute on function app.snapshot_commission() from public, anon, authenticated;
create trigger appointments_commission after insert or update of status on public.appointments
  for each row execute function app.snapshot_commission();

-- Los turnos ya atendidos antes de esta migración quedan con 0 % (nadie tenía comisión cargada).
insert into public.appointment_commissions (tenant_id, appointment_id, professional_id, commission_percent)
select a.tenant_id, a.id, a.professional_id, 0 from public.appointments a where a.status = 'completed'
on conflict (appointment_id) do nothing;

-- ---------------------------------------------------------------------
-- Cargar el % (team.manage)
-- ---------------------------------------------------------------------
create or replace function public.set_professional_commission(p_professional uuid, p_percent numeric)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid;
  v_old    numeric;
begin
  select tenant_id into v_tenant from public.professionals where id = p_professional;
  if v_tenant is null or not app.can(v_tenant, 'team.manage') then
    raise exception 'No tenés permiso para cargar comisiones' using errcode = '42501';
  end if;
  if p_percent is null or p_percent < 0 or p_percent > 100 or p_percent <> round(p_percent, 2) then
    raise exception 'La comisión tiene que ser de 0 a 100 %% (hasta dos decimales)' using errcode = '22023';
  end if;
  select commission_percent into v_old from public.professional_commissions where professional_id = p_professional for update;
  insert into public.professional_commissions (tenant_id, professional_id, commission_percent, updated_by)
  values (v_tenant, p_professional, p_percent, auth.uid())
  on conflict (professional_id) do update
    set commission_percent = excluded.commission_percent, updated_at = now(), updated_by = auth.uid();
  perform app.write_audit(v_tenant, 'professional.commission_changed', 'professionals', p_professional::text,
    jsonb_build_object('commission_percent', coalesce(v_old, 0)), jsonb_build_object('commission_percent', p_percent));
end $$;
revoke execute on function public.set_professional_commission(uuid, numeric) from public, anon;
grant execute on function public.set_professional_commission(uuid, numeric) to authenticated;

-- ---------------------------------------------------------------------
-- Reporte (reports.read: todo el estudio; profesional: solo lo suyo)
-- ---------------------------------------------------------------------
create or replace function public.commission_report(p_tenant uuid, p_from date, p_to date, p_professional uuid default null)
returns table (
  appointment_id uuid, code text, starts_at timestamptz, professional_id uuid, professional_name text,
  service_name text, price_minor bigint, extras_minor bigint, discounts_minor bigint, base_minor bigint,
  commission_percent numeric, commission_minor bigint, currency text
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_tz  text;
  v_pro uuid := p_professional;
begin
  if not app.has_permission(p_tenant, 'reports.read') then
    v_pro := app.my_professional_id(p_tenant);
    if v_pro is null or not app.is_member(p_tenant) then
      raise exception 'No tenés permiso para ver comisiones' using errcode = '42501';
    end if;
    if p_professional is not null and p_professional <> v_pro then
      raise exception 'Solo podés ver tus comisiones' using errcode = '42501';
    end if;
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'Elegí un período de hasta un año' using errcode = '22023';
  end if;
  select t.timezone into v_tz from public.tenants t where t.id = p_tenant;

  return query
  select a.id, a.code, a.starts_at, a.professional_id, a.professional_name, a.service_name,
         a.price_minor, adj.extras, adj.discounts,
         greatest(a.price_minor + adj.extras - adj.discounts, 0)::bigint,
         ac.commission_percent,
         round(greatest(a.price_minor + adj.extras - adj.discounts, 0) * ac.commission_percent / 100)::bigint,
         a.currency::text
  from public.appointments a
  join public.appointment_commissions ac on ac.appointment_id = a.id
  cross join lateral (
    select coalesce(sum(x.amount_minor) filter (where x.kind = 'extra'), 0)::bigint as extras,
           coalesce(sum(x.amount_minor) filter (where x.kind = 'discount'), 0)::bigint as discounts
    from public.appointment_price_adjustments x where x.appointment_id = a.id
  ) adj
  where a.tenant_id = p_tenant and a.status = 'completed'
    and (v_pro is null or a.professional_id = v_pro)
    and (a.starts_at at time zone v_tz)::date between p_from and p_to
  order by a.starts_at, a.code;
end $$;
revoke execute on function public.commission_report(uuid, date, date, uuid) from public, anon;
grant execute on function public.commission_report(uuid, date, date, uuid) to authenticated;
