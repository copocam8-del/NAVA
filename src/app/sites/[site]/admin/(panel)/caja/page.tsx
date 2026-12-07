import { HandCoins, Lock, Receipt, Wallet } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { GlassCard, StatusPill } from "@/components/cleo/ui";
import { EmptyState, PageHeader } from "@/components/panel/panel-ui";
import { buttonVariants } from "@/components/ui/button";
import { can, requireStaff } from "@/lib/auth";
import { formatDayShort, formatTime } from "@/lib/booking-format";
import { cashStatus, listMovements, pendingBalances } from "@/lib/cash-data";
import { METHOD_LABEL } from "@/lib/cash-labels";
import { formatMoney } from "@/lib/money";
import { OpenCashForm } from "./cash-forms";
import { CashTabs } from "./cash-tabs";
import { MovementList } from "./movement-list";

export const metadata: Metadata = { title: "Caja" };

const OK: Record<string, string> = {
  movimiento: "Listo: quedó registrado en la caja.",
};

/**
 * Caja de hoy (K8): estado, lo que falta cobrar de los turnos de hoy, registrar
 * movimientos y cerrar. La recepción ve hoy; los otros días, la dueña y la encargada.
 */
export default async function CashTodayPage({ params, searchParams }: PageProps<"/sites/[site]/admin/caja">) {
  const { site } = await params;
  const q = await searchParams;
  const ctx = await requireStaff(site, "/admin/caja");
  if (!can(ctx, "cash.read")) notFound();
  const tz = ctx.studio.timezone;
  const status = await cashStatus(ctx);
  const cur = status.currency;
  const [toCharge, movements] = await Promise.all([
    pendingBalances(ctx, status.today, status.today),
    status.open
      ? listMovements(ctx, { session: status.open.id })
      : listMovements(ctx, { from: status.today, to: status.today }),
  ]);
  const open = status.open;
  const ok = typeof q.ok === "string" ? OK[q.ok] : null;

  return (
    <>
      <PageHeader title="Caja" description="Lo que entra y sale del estudio, día por día." />
      <CashTabs ctx={ctx} active="hoy" />
      {ok && <p role="status" className="rounded-2xl border border-border bg-[#1d1716]/85 p-3.5 text-sm text-foreground">{ok}</p>}

      {open?.stale && (
        <p role="alert" className="rounded-2xl border border-[#8d4d49] bg-status-cancel/70 p-3.5 text-sm text-status-cancel-foreground">
          La caja del {formatDayShort(open.business_date)} quedó abierta: {can(ctx, "cash.close")
            ? <Link href="/admin/caja/cerrar" className="underline underline-offset-4">cerrala</Link>
            : "pedile a la dueña o a la encargada que la cierre"} para abrir la de hoy.
        </p>
      )}

      <GlassCard title="Estado de la caja" icon={Wallet}>
        {open ? (
          <div className="flex flex-col gap-3">
            <p className="flex flex-wrap items-center gap-2 text-foreground">
              <StatusPill status="ok">Caja abierta</StatusPill>
              Abrió {open.opened_by_name} a las {formatTime(open.opened_at, tz)} con {formatMoney(open.opening_cash_minor, cur)} en efectivo.
            </p>
            {status.expected && status.expected.length > 0 && (
              <ul className="flex flex-col gap-1 text-sm">
                {status.expected.map((e) => (
                  <li key={e.method} className="flex justify-between gap-3">
                    <span className="text-muted-foreground">{METHOD_LABEL[e.method]} (esperado)</span>
                    <span className="tabular-nums text-foreground">{formatMoney(e.expected_minor, cur)}</span>
                  </li>
                ))}
                <li className="text-xs text-muted-foreground">El efectivo esperado se ve recién al cerrar, después de contar.</li>
              </ul>
            )}
            <div className="flex flex-wrap gap-2">
              {can(ctx, "cash.expenses") && (
                <>
                  <Link href="/admin/caja/movimiento?tipo=gasto" className={buttonVariants({ variant: "outline", className: "h-11 gap-2" })}>
                    <Receipt aria-hidden className="size-4" strokeWidth={1.6} /> Registrar gasto
                  </Link>
                  <Link href="/admin/caja/movimiento?tipo=ingreso" className={buttonVariants({ variant: "outline", className: "h-11" })}>Ingreso</Link>
                  <Link href="/admin/caja/movimiento?tipo=retiro" className={buttonVariants({ variant: "outline", className: "h-11" })}>Retiro</Link>
                </>
              )}
              {can(ctx, "cash.close") && (
                <Link href="/admin/caja/cerrar" className={buttonVariants({ className: "h-11 gap-2" })}>
                  <Lock aria-hidden className="size-4" strokeWidth={1.6} /> Cerrar la caja
                </Link>
              )}
            </div>
          </div>
        ) : status.today_closed ? (
          <div className="flex flex-col gap-3">
            <p className="flex flex-wrap items-center gap-2 text-foreground">
              <StatusPill status="neutral">Caja cerrada</StatusPill>
              La caja de hoy ya se cerró{status.last_closed ? ` (${status.last_closed.closed_by_name}, ${formatTime(status.last_closed.closed_at, tz)})` : ""}.
              {status.last_closed && (
                <Link href={`/admin/caja/cierres/${status.last_closed.id}`} className="underline underline-offset-4">Ver el cierre</Link>
              )}
            </p>
            {can(ctx, "cash.manage") && (
              <details>
                <summary className="flex min-h-11 cursor-pointer items-center text-sm underline underline-offset-4">Hay que cobrar algo más hoy: abrir la caja de nuevo</summary>
                <div className="mt-2"><OpenCashForm suggestedMinor={status.suggested_opening_minor} hasPrevious={Boolean(status.last_closed)} /></div>
              </details>
            )}
          </div>
        ) : can(ctx, "cash.manage") ? (
          <OpenCashForm suggestedMinor={status.suggested_opening_minor} hasPrevious={Boolean(status.last_closed)} />
        ) : (
          <p className="text-foreground">La caja todavía no se abrió hoy.</p>
        )}
      </GlassCard>

      {toCharge.length > 0 && (
        <GlassCard title="Por cobrar hoy" icon={HandCoins}>
          <ul className="flex flex-col divide-y divide-border">
            {toCharge.map((t) => (
              <li key={t.appointment_id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <Link href={`/admin/turnos/${t.appointment_id}`} className="flex min-w-0 flex-col">
                  <span className="font-medium text-foreground">{formatTime(t.starts_at, tz)} · {t.client_name}</span>
                  <span className="text-sm text-foreground/85">{t.service_name} · {t.professional_name}</span>
                </Link>
                <span className="flex items-center gap-3">
                  <StatusPill status="pending">Debe {formatMoney(Number(t.due_minor), cur)}</StatusPill>
                  {can(ctx, "cash.manage") && (
                    <Link href={`/admin/caja/cobrar/${t.appointment_id}?next=/admin/caja`} className={buttonVariants({ className: "h-11" })}>Cobrar</Link>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </GlassCard>
      )}

      <section aria-labelledby="mov-hoy" className="flex flex-col gap-2">
        <h2 id="mov-hoy" className="font-semibold text-foreground">{open ? "Movimientos de esta caja" : "Movimientos de hoy"}</h2>
        {movements.length > 0
          ? <MovementList rows={movements} timezone={tz} showDate={Boolean(open?.stale)} />
          : <EmptyState>Todavía no hay movimientos.</EmptyState>}
      </section>
    </>
  );
}
