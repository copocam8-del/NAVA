import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { GlassCard, PageTitle, StatusPill } from "@/components/cleo/ui";
import { formatDateTimeLong, formatDayShort } from "@/lib/booking-format";
import { formatMoney } from "@/lib/money";
import { BILLING_LABEL, billingTone, formatMb, MODULE_LABEL, type ModuleKey, STATUS_LABEL, statusTone } from "@/lib/platform";
import { adminStudioDetail, listPlans } from "@/lib/platform-data";
import { NewInvitationForm, PaymentForm, PlanForm, ResetMfaForm, SuspendForm } from "../../forms";

export const metadata: Metadata = { title: "Estudio" };

const TZ = "America/Argentina/Buenos_Aires";
const day = (iso: string | null) => (iso ? formatDayShort(iso.slice(0, 10)) : "—");

function Usage({ label, used, limit, text }: { label: string; used: number; limit: number; text?: string }) {
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex justify-between text-sm"><span className="text-muted-foreground">{label}</span><span className="tabular-nums text-foreground">{text ?? `${used} de ${limit}`}</span></div>
      <div className="h-2 overflow-hidden rounded-full bg-[#2a2220]"><div className={`h-full rounded-full ${pct >= 80 ? "bg-status-cancel" : "champagne"}`} style={{ width: `${pct}%` }} /></div>
    </div>
  );
}

/** Detalle de un estudio (Sprint 11): equipo, actividad, uso, medios de pago, alertas y acciones. Queda registrado que se miró. */
export default async function StudioDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const [s, plans] = await Promise.all([adminStudioDetail(id).catch(() => null), listPlans()]);
  if (!s) notFound();
  const money = (m: number) => formatMoney(Number(m), s.currency);
  const owner = s.team.find((t) => t.role_key === "owner" && t.status === "active");
  return (
    <>
      <Link href="/estudios" className="text-sm text-foreground underline underline-offset-4">← Estudios</Link>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageTitle title={s.name} description={`${s.slug} · alta ${day(s.created_at)} · último uso ${day(s.last_used)}`} />
        <span className="flex flex-wrap gap-2">
          <StatusPill status={statusTone(s.status)}>{STATUS_LABEL[s.status] ?? s.status}</StatusPill>
          <StatusPill status={billingTone(s.billing.state, s.status)}>{BILLING_LABEL[s.billing.state]}</StatusPill>
        </span>
      </div>

      {s.alerts.length > 0 && (
        <div role="alert" className="flex flex-col gap-1 rounded-2xl border border-[#d4b59d] bg-status-pending/15 p-4 text-sm text-foreground">
          {s.alerts.map((a) => <p key={a}>⚠ {a}</p>)}
        </div>
      )}
      {s.status === "suspended" && s.status_reason && (
        <p className="rounded-2xl border border-[#8d4d49] bg-status-cancel/70 p-3.5 text-sm text-status-cancel-foreground">
          Suspendido{s.suspended_at ? ` el ${formatDateTimeLong(s.suspended_at, TZ)}` : ""}. Motivo: {s.status_reason}
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <GlassCard title="Actividad (solo números)">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            <div><dt className="text-muted-foreground">Turnos este mes</dt><dd className="tabular-nums text-foreground">{s.activity.month.appointments}</dd></div>
            <div><dt className="text-muted-foreground">Turnos, 30 días</dt><dd className="tabular-nums text-foreground">{s.activity.appointments_30d}</dd></div>
            <div><dt className="text-muted-foreground">Clientas nuevas este mes</dt><dd className="tabular-nums text-foreground">{s.activity.month.new_clients}</dd></div>
            <div><dt className="text-muted-foreground">Clientas en total</dt><dd className="tabular-nums text-foreground">{s.activity.clients_total}</dd></div>
            <div><dt className="text-muted-foreground">Señas este mes</dt><dd className="tabular-nums text-foreground">{money(s.activity.month.deposits_minor)}</dd></div>
            <div><dt className="text-muted-foreground">Ventas este mes</dt><dd className="tabular-nums text-foreground">{money(s.activity.month.sales_minor)}</dd></div>
            <div><dt className="text-muted-foreground">Servicios</dt><dd className="tabular-nums text-foreground">{s.activity.services}</dd></div>
            <div><dt className="text-muted-foreground">Asistente</dt><dd className="text-foreground">{s.plan.setup_done ? "Terminado" : "Sin terminar"}</dd></div>
          </dl>
        </GlassCard>

        <GlassCard title="Uso del plan">
          <Usage label="Equipo" used={s.usage.staff} limit={s.limits.staff} />
          <Usage label="Profesionales" used={s.usage.professionals} limit={s.limits.professionals} />
          {s.plan.effective.includes("tienda") && <Usage label="Productos" used={s.usage.products} limit={s.limits.products} />}
          <Usage label="Espacio" used={s.usage.storage_bytes} limit={s.limits.storage_mb * 1024 * 1024}
            text={`${formatMb(s.usage.storage_bytes)} de ${s.limits.storage_mb} MB`} />
          <p className="text-sm text-muted-foreground">
            Módulos activos: {s.plan.effective.map((m) => MODULE_LABEL[m as ModuleKey] ?? m).join(", ") || "ninguno"}.
          </p>
        </GlassCard>

        <GlassCard title="Medios de pago">
          <ul className="flex flex-col gap-1 text-sm text-foreground">
            <li>Mercado Pago: {s.payments.mercadopago_enabled ? (s.payments.mercadopago_connected ? "conectado" : "elegido, sin conectar") : "no"}
              {s.payments.mercadopago_status === "needs_reconnect" ? " (hay que volver a conectarlo)" : ""}</li>
            <li>Transferencia: {s.payments.transfer_enabled ? "sí" : "no"}</li>
            <li>Reservas online: {s.payments.online_booking_enabled ? "prendidas" : "apagadas"}</li>
          </ul>
        </GlassCard>

        <GlassCard title={`Equipo (${s.team.length})`}>
          <ul className="flex flex-col gap-3">
            {s.team.map((t) => (
              <li key={t.user_id} className="flex flex-col gap-1 rounded-2xl border border-border bg-[#1d1716]/85 p-3">
                <span className="text-foreground">{t.name || t.email} <span className="text-sm text-muted-foreground">· {t.role}{t.status !== "active" ? ` (${t.status})` : ""}</span></span>
                <span className="text-sm text-muted-foreground break-all">{t.email}</span>
                <span className="text-sm text-muted-foreground">
                  Último ingreso: {t.last_sign_in ? formatDateTimeLong(t.last_sign_in, TZ) : "nunca"} · Dos pasos: {t.mfa ? "sí" : "no"}
                </span>
                {t.mfa && <ResetMfaForm userId={t.user_id} email={t.email} />}
              </li>
            ))}
          </ul>
          {s.pending_invitations > 0 && <p className="text-sm text-muted-foreground">{s.pending_invitations} invitación(es) pendiente(s).</p>}
          {!owner && <NewInvitationForm id={s.id} slug={s.slug} name={s.name} />}
        </GlassCard>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <GlassCard title="Plan y módulos">
          <PlanForm id={s.id} plans={plans} current={{ key: s.plan.key, modules_on: s.plan.modules_on, modules_off: s.plan.modules_off, trial_until: s.plan.trial_until }} />
        </GlassCard>
        <GlassCard title="Abonos">
          <p className="text-sm text-foreground">
            {s.billing.paid_until ? `Pago hasta el ${day(s.billing.paid_until)}.` : "Todavía no cargaste abonos."}
            {s.plan.trial_until ? ` Prueba hasta el ${day(s.plan.trial_until)}.` : ""}
          </p>
          {s.abonos.length > 0 && (
            <ul className="flex flex-col gap-1 text-sm">
              {s.abonos.map((a, i) => (
                <li key={i} className="flex flex-wrap justify-between gap-2 text-foreground">
                  <span>{day(a.paid_on)} · {a.method}{a.note ? ` · ${a.note}` : ""}</span>
                  <span className="tabular-nums">{formatMoney(Number(a.amount_minor), a.currency)} · hasta {day(a.covers_until)}</span>
                </li>
              ))}
            </ul>
          )}
          <PaymentForm id={s.id} today={new Date().toISOString().slice(0, 10)} />
        </GlassCard>
      </div>

      <GlassCard title={s.status === "suspended" ? "Reactivar" : "Suspender"}>
        <SuspendForm id={s.id} suspended={s.status === "suspended"} />
      </GlassCard>
    </>
  );
}
