import type { Metadata } from "next";
import Link from "next/link";
import { GlassCard, PageTitle, StatusPill } from "@/components/cleo/ui";
import { buttonVariants } from "@/components/ui/button";
import { formatDayShort } from "@/lib/booking-format";
import { formatMoney } from "@/lib/money";
import { BILLING_LABEL, billingTone, STATUS_LABEL, statusTone } from "@/lib/platform";
import { adminOverview } from "@/lib/platform-data";

export const metadata: Metadata = { title: "Barberías" };

const day = (iso: string | null) => (iso ? formatDayShort(iso.slice(0, 10)) : "—");

/** Todas las barberías con estado, plan, alta, último uso y números del mes (Sprint 11). */
export default async function StudiosPage() {
  const studios = await adminOverview();
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <PageTitle title="Barberías" description={`${studios.length} en total. Números del mes, sin datos de clientes.`} />
        <Link href="/estudios/nuevo" className={buttonVariants({ className: "h-11" })}>Nueva barbería</Link>
      </div>
      <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {studios.map((s) => (
          <li key={s.id}>
            <Link href={`/estudios/${s.id}`} className="block rounded-[1.1rem] hover:brightness-110">
              <GlassCard>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <span className="flex flex-col">
                    <span className="text-[1.1rem] text-foreground">{s.name}</span>
                    <span className="text-sm text-muted-foreground">{s.slug} · plan {s.plan_name}</span>
                  </span>
                  <span className="flex flex-wrap gap-2">
                    <StatusPill status={statusTone(s.status)}>{STATUS_LABEL[s.status] ?? s.status}</StatusPill>
                    <StatusPill status={billingTone(s.billing.state, s.status)}>{BILLING_LABEL[s.billing.state]}</StatusPill>
                  </span>
                </div>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
                  <div><dt className="text-muted-foreground">Turnos</dt><dd className="tabular-nums text-foreground">{s.month.appointments}</dd></div>
                  <div><dt className="text-muted-foreground">Clientes nuevos</dt><dd className="tabular-nums text-foreground">{s.month.new_clients}</dd></div>
                  <div><dt className="text-muted-foreground">Señas</dt><dd className="tabular-nums text-foreground">{formatMoney(Number(s.month.deposits_minor), s.currency)}</dd></div>
                  <div><dt className="text-muted-foreground">Ventas</dt><dd className="tabular-nums text-foreground">{formatMoney(Number(s.month.sales_minor), s.currency)}</dd></div>
                </dl>
                <p className="text-sm text-muted-foreground">
                  Alta: {day(s.created_at)} · Último uso: {day(s.last_used)}
                  {s.billing.paid_until ? ` · Pago hasta: ${day(s.billing.paid_until)}` : s.trial_until ? ` · Prueba hasta: ${day(s.trial_until)}` : ""}
                </p>
              </GlassCard>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
