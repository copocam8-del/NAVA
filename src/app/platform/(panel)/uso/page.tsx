import type { Metadata } from "next";
import Link from "next/link";
import { FunnelBars } from "@/components/charts/charts";
import { GlassCard, PageTitle } from "@/components/cleo/ui";
import { parsePeriod } from "@/lib/chart-scale";
import { adminFunnel, adminRanking } from "@/lib/platform-data";

export const metadata: Metadata = { title: "Uso" };

/** Uso de las barberías (Sprint 12 · B4, B6): embudo de primeros pasos, barberías en riesgo y ranking. */
export default async function UsagePage({ searchParams }: { searchParams: Promise<{ dias?: string }> }) {
  const days = parsePeriod((await searchParams).dias);
  const [funnel, rank] = await Promise.all([adminFunnel(90), adminRanking(days)]);
  const risky = rank.filter((r) => r.risk.length > 0);
  const steps = [
    { label: "Datos de la barbería", value: funnel.studio },
    { label: "Servicios", value: funnel.services },
    { label: "Barberos", value: funnel.professionals },
    { label: "Horarios", value: funnel.hours },
    { label: "Medios de pago", value: funnel.payments },
    { label: "Marca (opcional)", value: funnel.brand },
    { label: "Primera reserva", value: funnel.first_booking },
  ];
  return (
    <>
      <PageTitle title="Uso de las barberías" description="Qué tan bien arrancan las barberías nuevas y cuáles se están usando poco." />
      <nav aria-label="Período" className="flex w-fit gap-1 rounded-full border border-[#4a3f3c] p-1">
        {[7, 30, 90].map((d) => (
          <Link key={d} href={`/uso?dias=${d}`} aria-current={d === days ? "page" : undefined}
            className={`min-h-9 rounded-full px-4 py-1.5 text-sm ${d === days ? "champagne font-semibold text-primary-foreground" : "text-foreground hover:bg-white/5"}`}>
            {d} días
          </Link>
        ))}
      </nav>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <GlassCard title={`Primeros pasos (barberías nuevas, ${funnel.days} días)`}>
          {funnel.studios === 0 ? <p className="text-sm text-muted-foreground">No hay barberías nuevas en los últimos {funnel.days} días.</p> : (
            <>
              <FunnelBars total={funnel.studios} steps={steps} />
              <p className="text-sm text-muted-foreground">{funnel.done} de {funnel.studios} marcaron el asistente como terminado.</p>
            </>
          )}
        </GlassCard>
        <GlassCard title={`Con poco uso (${risky.length})`}>
          {risky.length === 0 ? <p className="text-sm text-muted-foreground">Ninguna barbería en riesgo.</p> : (
            <ul className="flex flex-col gap-2">
              {risky.map((r) => (
                <li key={r.id}>
                  <Link href={`/estudios/${r.id}`} className="flex flex-col gap-1 rounded-2xl border border-[#8d4d49] bg-status-cancel/30 p-3 hover:bg-white/5">
                    <span className="text-foreground">⚠ {r.name}</span>
                    <span className="text-sm text-foreground/90">{r.risk.join(" · ")}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">
            Poco uso: nadie del equipo entró en 14 días, los turnos bajaron más de la mitad contra el período anterior, o tiene más de 21 días y no terminó los primeros pasos.
          </p>
        </GlassCard>
      </div>
      <GlassCard title={`Ranking por uso (${days} días)`}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[32rem] text-left text-sm">
            <thead><tr className="text-muted-foreground"><th className="py-2 pr-3 font-medium">#</th><th className="py-2 pr-3 font-medium">Barbería</th>
              <th className="py-2 pr-3 font-medium">Turnos</th><th className="py-2 pr-3 font-medium">Período anterior</th><th className="py-2 pr-3 font-medium">Pedidos</th>
              <th className="py-2 pr-3 font-medium">Último ingreso del equipo</th><th className="py-2 font-medium">Uso</th></tr></thead>
            <tbody>
              {rank.map((r, i) => (
                <tr key={r.id} className="border-t border-border">
                  <td className="py-2 pr-3 tabular-nums">{i + 1}</td>
                  <td className="py-2 pr-3"><Link href={`/estudios/${r.id}`} className="underline underline-offset-4">{r.name}</Link></td>
                  <td className="py-2 pr-3 tabular-nums">{r.appointments}</td>
                  <td className="py-2 pr-3 tabular-nums">{r.previous}</td>
                  <td className="py-2 pr-3 tabular-nums">{r.orders}</td>
                  <td className="py-2 pr-3">{r.days_since_login === null ? "nunca" : r.days_since_login === 0 ? "hoy" : `hace ${r.days_since_login} días`}</td>
                  <td className="py-2 tabular-nums">{r.score}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">Uso = turnos + pedidos pagados + 10 si alguien del equipo entró en el período.</p>
      </GlassCard>
    </>
  );
}
