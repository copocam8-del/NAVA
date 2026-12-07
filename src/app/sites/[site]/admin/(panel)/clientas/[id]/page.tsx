import { CalendarCheck2, CalendarX2, HeartPulse, MessageCircle, Percent, Star, Wallet } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { appointmentTone, GlassCard, InitialsAvatar, PageTitle, StatCard, StatusPill } from "@/components/cleo/ui";
import { AdjustCreditForm, ClientContactForm, NoteForm, PaperConsentForm, PreferencesForm } from "@/components/panel/client-forms";
import { whatsappLink } from "@/lib/agenda-layout";
import { OUTCOME_LABEL, STATUS_LABEL } from "@/lib/appointment-labels";
import { can, requireStaff } from "@/lib/auth";
import { addDays, formatDateTimeLong, ymdIn } from "@/lib/booking-format";
import { pendingBalances } from "@/lib/cash-data";
import { METHOD_LABEL, movementTitle } from "@/lib/cash-labels";
import { CREDIT_KIND, creditUsableUntil } from "@/lib/booking-terms";
import { loadCatalog } from "@/lib/catalog-data";
import { loadClientFile } from "@/lib/clients-data";
import { LoyaltyCardView } from "@/components/site/loyalty-card";
import { clientLoyaltyCard } from "@/lib/loyalty";
import { formatMoney } from "@/lib/money";
import { transferStates } from "@/lib/transfer-data";
import { OUTCOME_LABEL as PAY_OUTCOME, paymentMethodLabel, STATUS_LABEL as PAY_STATUS } from "@/lib/payment-labels";
import { ORDER_STATUS, orderTone, type OrderStatus } from "@/lib/shop-labels";
import { serverSupabase } from "@/lib/supabase/server";
import { hideNoteAction } from "../actions";

export const metadata: Metadata = { title: "Ficha de clienta" };

export default async function ClientFilePage({ params }: PageProps<"/sites/[site]/admin/clientas/[id]">) {
  const { site, id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const ctx = await requireStaff(site, `/admin/clientas/${id}`);
  if (!can(ctx, "clients.read") && !can(ctx, "clients.read_own")) notFound();
  const data = await loadClientFile(id, can(ctx, "cash.read"));
  if (!data) notFound();
  const { file: f, appointments, notes, credit, payments } = data;
  const transfers = await transferStates(ctx, appointments.filter((a) => a.status === "pending_payment" || a.status === "expired").map((a) => a.id));
  const tz = ctx.studio.timezone;
  const manage = can(ctx, "clients.manage");
  // Sprint 10 · §9: consentimiento vigente para datos de salud (RLS: el equipo que ve a la clienta).
  const { data: consentRow } = await (await serverSupabase()).from("client_consents").select("via, granted_at")
    .eq("client_profile_id", f.id).eq("kind", "health_data").is("revoked_at", null).maybeSingle();
  const consent = consentRow as { via: "client_online" | "staff_paper"; granted_at: string } | null;
  const professionals = manage ? (await loadCatalog(ctx)).professionals.filter((p) => !p.archived_at).map((p) => ({ id: p.id, name: p.display_name })) : [];
  const rate = f.attended + f.no_shows > 0 ? Math.round((100 * f.attended) / (f.attended + f.no_shows)) : null;
  const wa = whatsappLink(f.phone, `Hola ${f.full_name.split(" ")[0]}, te escribimos de ${ctx.studio.name}.`);
  // D5: solo números reales y mayores que cero.
  const stats = [
    { icon: CalendarCheck2, value: f.attended, label: "Turnos atendidos", text: String(f.attended) },
    { icon: CalendarX2, value: f.no_shows, label: "Faltas", text: String(f.no_shows) },
    { icon: Percent, value: rate ?? 0, label: "Asistencia", text: `${rate}%`, hint: "atendidas / (atendidas + faltas)" },
    { icon: Wallet, value: f.credit_minor ?? 0, label: "Saldo a favor", text: formatMoney(f.credit_minor ?? 0) },
  ].filter((s) => s.value > 0 || (s.label === "Asistencia" && rate !== null && f.no_shows > 0));
  // Compras en la tienda (quien tiene shop.orders; la RLS lo vuelve a controlar).
  let orders: { id: string; code: string; status: OrderStatus; total_minor: number; currency: string; created_at: string }[] = [];
  if (can(ctx, "shop.orders")) {
    const supabase = await serverSupabase();
    const { data: os } = await supabase.from("orders").select("id, code, status, total_minor, currency, created_at")
      .eq("tenant_id", ctx.tenantId).eq("client_profile_id", f.id).neq("status", "expired").order("created_at", { ascending: false }).limit(20);
    orders = (os ?? []) as typeof orders;
  }
  // Caja (Sprint 8): turnos que ya pasaron y deben, y lo cobrado en el estudio (cash.read).
  type StudioPay = { id: string; kind: string; method: string; amount_minor: number; currency: string; occurred_at: string };
  let owed: Awaited<ReturnType<typeof pendingBalances>> = [];
  let studioPays: StudioPay[] = [];
  if (can(ctx, "cash.read") && !f.only_own) {
    const today = ymdIn(new Date(), tz);
    const supabase = await serverSupabase();
    const [p, { data: sp }] = await Promise.all([
      pendingBalances(ctx, addDays(today, -365), today, f.id),
      supabase.from("cash_movements").select("id, kind, method, amount_minor, currency, occurred_at")
        .eq("tenant_id", ctx.tenantId).eq("client_profile_id", f.id)
        .in("kind", ["appointment_payment", "deposit_in_studio", "refund_in_studio", "reversal"])
        .order("occurred_at", { ascending: false }).limit(20),
    ]);
    owed = p.filter((x) => new Date(x.starts_at).getTime() <= new Date().getTime());
    studioPays = (sp ?? []) as StudioPay[];
  }
  const owedTotal = owed.reduce((a, x) => a + Number(x.due_minor), 0);
  // Tarjeta de fidelidad (20261202000200): la ve quien ve fichas o cobra (sin la migración, nada).
  const loyalty = f.only_own ? null : await clientLoyaltyCard(ctx.tenantId, id);
  const liveLots = credit.filter((l) => l.remaining_minor > 0 && new Date(l.expires_at).getTime() > new Date().getTime());

  return (
    <>
      <Link href="/admin/clientas" className="text-sm text-foreground underline underline-offset-4">← Clientas</Link>
      <div className="flex flex-wrap items-center gap-4">
        <InitialsAvatar name={f.full_name} className="size-14 text-lg" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <PageTitle title={f.full_name} />
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {f.is_frequent && (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#d4b59d]/60 px-2.5 py-0.5 text-foreground">
                <Star aria-hidden className="size-3.5 text-gold" strokeWidth={1.6} /> Frecuente
              </span>
            )}
            {f.repeat_no_shows && (
              <span className="rounded-full border border-[#8d4d49] bg-status-cancel/50 px-2.5 py-0.5 text-status-cancel-foreground">
                Faltas repetidas ({f.no_shows_180} en 6 meses)
              </span>
            )}
            {f.has_account && <span className="text-muted-foreground">Tiene cuenta para reservar online</span>}
          </div>
        </div>
        {wa && (
          <a href={wa} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center gap-2 rounded-full border border-border px-4 text-sm text-foreground hover:bg-accent">
            <MessageCircle aria-hidden strokeWidth={1.5} className="size-4" /> WhatsApp
          </a>
        )}
      </div>

      {f.allergies && (
        <p role="note" className="flex items-start gap-3 rounded-2xl border border-[#8d4d49] bg-status-cancel/50 p-3.5 text-sm text-status-cancel-foreground">
          <HeartPulse aria-hidden strokeWidth={1.5} className="mt-0.5 size-5 shrink-0" />
          <span><strong>Alergias:</strong> {f.allergies}</span>
        </p>
      )}

      {stats.length > 0 && (
        <section aria-label="Indicadores" className="grid grid-cols-2 gap-[1.4rem] xl:grid-cols-4">
          {stats.map((s) => <StatCard key={s.label} icon={s.icon} value={s.text} label={s.label} hint={s.hint} />)}
        </section>
      )}
      {(f.late_cancels > 0 || f.timely_cancels > 0 || f.studio_cancels > 0 || f.reschedules > 0) && (
        <p className="text-sm text-muted-foreground">
          {[f.late_cancels && `${f.late_cancels} cancelación${f.late_cancels > 1 ? "es" : ""} tarde`,
            f.timely_cancels && `${f.timely_cancels} cancelación${f.timely_cancels > 1 ? "es" : ""} a tiempo`,
            f.studio_cancels && `${f.studio_cancels} cancelada${f.studio_cancels > 1 ? "s" : ""} por el estudio`,
            f.reschedules && `${f.reschedules} reprogramación${f.reschedules > 1 ? "es" : ""}`].filter(Boolean).join(" · ")}
          {" "}(turnos pasados; no cuentan como faltas)
        </p>
      )}

      <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
        <div className="flex min-w-0 flex-col gap-6">
          <GlassCard title={f.only_own ? "Sus turnos con vos" : "Turnos"}>
            {appointments.length === 0 ? (
              <p className="text-sm text-muted-foreground">Todavía no tiene turnos.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-[#2a2220]">
                {appointments.map((a) => (
                  <li key={a.id}>
                    <Link href={`/admin/turnos/${a.id}`} className="flex flex-col gap-1 rounded-xl px-1 py-3 hover:bg-white/5">
                      <span className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-foreground">{a.service_name} · {a.professional_name}</span>
                        <StatusPill status={appointmentTone(a.status)}>
                          {transfers.get(a.id)?.status === "verifying"
                            ? (transfers.get(a.id)?.unverified ? "Transferencia sin verificar" : "Verificando transferencia")
                            : <>{STATUS_LABEL[a.status] ?? a.status}{a.cancelled_by === "studio" ? " (estudio)" : ""}</>}
                        </StatusPill>
                      </span>
                      <span className="text-sm text-muted-foreground">
                        {formatDateTimeLong(a.starts_at, tz)} · {formatMoney(a.price_minor, a.currency)}
                        {a.deposit_outcome === "none" ? " · sin seña" : a.deposit_outcome ? ` · seña ${OUTCOME_LABEL[a.deposit_outcome]}` : ""}
                      </span>
                      {a.cancel_reason && <span className="text-sm text-foreground/85">Motivo: {a.cancel_reason}</span>}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </GlassCard>

          {loyalty?.enabled && <LoyaltyCardView c={loyalty} timezone={tz} who="staff" headingId="fidelidad-ficha" />}

          {!f.only_own && (
            <GlassCard title="Saldo a favor">
              {liveLots.length === 0 ? (
                <p className="text-sm text-muted-foreground">No tiene saldo disponible.</p>
              ) : (
                <ul className="flex flex-col gap-2 text-sm">
                  {liveLots.map((l) => (
                    <li key={l.lot_id} className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-[#1d1716]/70 p-3">
                      <span className="flex flex-col">
                        <span className="text-foreground">{formatMoney(l.remaining_minor, l.currency)} hasta el {creditUsableUntil(l.expires_at, tz)}</span>
                        <span className="text-muted-foreground">{CREDIT_KIND[l.kind] ?? l.kind}{l.appointment_code ? ` · turno ${l.appointment_code}` : ""}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {can(ctx, "credits.manage") && (
                <details>
                  <summary className="flex min-h-11 cursor-pointer items-center text-sm text-foreground underline underline-offset-4">Ajustar saldo</summary>
                  <div className="mt-2"><AdjustCreditForm clientId={f.id} /></div>
                </details>
              )}
            </GlassCard>
          )}

          {owed.length > 0 && (
            <GlassCard title={`Debe ${formatMoney(owedTotal)}`}>
              <ul className="flex flex-col divide-y divide-[#2a2220] text-sm">
                {owed.map((x) => (
                  <li key={x.appointment_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <Link href={`/admin/turnos/${x.appointment_id}`} className="text-foreground underline underline-offset-4">
                      {x.service_name} · {formatDateTimeLong(x.starts_at, tz)}
                    </Link>
                    <StatusPill status="pending">Debe {formatMoney(Number(x.due_minor))}</StatusPill>
                  </li>
                ))}
              </ul>
            </GlassCard>
          )}

          {studioPays.length > 0 && (
            <GlassCard title="Pagos en el estudio">
              <ul className="flex flex-col divide-y divide-[#2a2220] text-sm">
                {studioPays.map((m) => (
                  <li key={m.id}>
                    <Link href={`/admin/caja/movimientos/${m.id}`} className="flex justify-between gap-3 py-2 hover:underline">
                      <span className="flex flex-col">
                        <span className="text-foreground">{movementTitle(m)} · {METHOD_LABEL[m.method] ?? m.method}</span>
                        <span className="text-muted-foreground">{formatDateTimeLong(m.occurred_at, tz)}</span>
                      </span>
                      <span className="tabular-nums text-foreground">{Number(m.amount_minor) < 0 ? "− " : ""}{formatMoney(Math.abs(Number(m.amount_minor)), m.currency)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </GlassCard>
          )}

          {orders.length > 0 && (
            <GlassCard title="Compras">
              <ul className="flex flex-col divide-y divide-[#2a2220] text-sm">
                {orders.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <Link href={`/admin/pedidos/${o.id}`} className="text-foreground underline underline-offset-4">
                      Pedido #{o.code} · {formatDateTimeLong(o.created_at, tz)}
                    </Link>
                    <span className="flex items-center gap-2">
                      <StatusPill status={orderTone(o.status)}>{ORDER_STATUS[o.status]}</StatusPill>
                      <span className="tabular-nums text-foreground">{formatMoney(o.total_minor, o.currency)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </GlassCard>
          )}

          {payments.length > 0 && (
            <GlassCard title="Pagos con Mercado Pago">
              <ul className="flex flex-col divide-y divide-[#2a2220] text-sm">
                {payments.map((p, i) => (
                  <li key={`${p.created_at}-${i}`} className="flex flex-col py-2">
                    <span className="text-foreground">
                      {formatMoney(p.amount_minor, p.currency)} · {PAY_STATUS[p.status] ?? p.status}
                      {p.outcome ? ` · ${PAY_OUTCOME[p.outcome] ?? p.outcome}` : ""}
                    </span>
                    <span className="text-muted-foreground">
                      {formatDateTimeLong(p.created_at, tz)} · turno {p.appointment_code} · {paymentMethodLabel(p.payment_method, p.payment_type)}
                      {p.refunded_minor > 0 ? ` · devuelto ${formatMoney(p.refunded_minor, p.currency)}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </GlassCard>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          <GlassCard title="Notas internas">
            <p className="text-sm text-muted-foreground">Solo las ve el equipo. No se editan: si una ya no sirve, se oculta.</p>
            <NoteForm clientId={f.id} />
            {notes.length > 0 && (
              <ul className="flex flex-col gap-2">
                {notes.map((n) => (
                  <li key={n.id} className="flex flex-col gap-1 rounded-2xl border border-border bg-[#1d1716]/70 p-3 text-sm">
                    <p className="whitespace-pre-line text-foreground">{n.body}</p>
                    <span className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
                      {n.author_name} · {formatDateTimeLong(n.created_at, tz)}
                      {(n.is_mine || manage) && (
                        <form action={hideNoteAction}>
                          <input type="hidden" name="id" value={f.id} />
                          <input type="hidden" name="note" value={n.id} />
                          <button type="submit" className="min-h-11 px-2 text-foreground underline underline-offset-4">Ocultar</button>
                        </form>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </GlassCard>

          <GlassCard title="Preferencias y alergias">
            {manage ? (
              <>
                <PreferencesForm clientId={f.id} allergies={f.allergies} preferences={f.preferences}
                  preferredProfessionalId={f.preferred_professional_id} professionals={professionals}
                  consent={consent ? { via: consent.via, label: consent.via === "staff_paper"
                    ? `Consentimiento firmado en papel (registrado el ${formatDateTimeLong(consent.granted_at, tz)}).`
                    : `La clienta dio su consentimiento online el ${formatDateTimeLong(consent.granted_at, tz)}.` } : null} />
                {!consent && <PaperConsentForm clientId={f.id} />}
              </>
            ) : (
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                <dt className="text-muted-foreground">Alergias</dt><dd>{f.allergies ?? "—"}</dd>
                <dt className="text-muted-foreground">Preferencias</dt><dd className="whitespace-pre-line">{f.preferences ?? "—"}</dd>
                <dt className="text-muted-foreground">Profesional</dt><dd>{f.preferred_professional ?? "Sin preferencia"}</dd>
              </dl>
            )}
          </GlassCard>

          <GlassCard title="Datos">
            {manage ? (
              <ClientContactForm client={{ id: f.id, full_name: f.full_name, phone: f.phone, email: f.email }} />
            ) : (
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                <dt className="text-muted-foreground">Teléfono</dt><dd>{f.phone ?? "—"}</dd>
                <dt className="text-muted-foreground">Email</dt><dd>{f.email ?? "—"}</dd>
              </dl>
            )}
          </GlassCard>
        </div>
      </div>
    </>
  );
}
