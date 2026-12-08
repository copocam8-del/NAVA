import type { Metadata } from "next";
import { GlassCard, PageTitle, StatusPill } from "@/components/cleo/ui";
import { formatDateTimeLong } from "@/lib/booking-format";
import { timeAgoEs } from "@/lib/chart-scale";
import { adminHealth } from "@/lib/platform-data";

export const metadata: Metadata = { title: "Salud" };

const TZ = "America/Argentina/Buenos_Aires";

/** Salud de la app (Sprint 12 · B7): latidos y caídas, último backup y errores recientes (ya filtrados). */
export default async function HealthPage() {
  const h = await adminHealth();
  const lastBeat = h.last_heartbeat ? Date.parse(h.last_heartbeat) : null;
  // eslint-disable-next-line react-hooks/purity -- página del servidor: «ahora» de este request
  const up = lastBeat !== null && Date.now() - lastBeat <= 10 * 60_000;
  return (
    <>
      <PageTitle title="Salud de la app" description="Si estuvo caída, cómo salieron los backups y qué errores hubo." />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <GlassCard title="¿Está andando?">
          {h.last_heartbeat === null ? (
            <p className="text-sm text-muted-foreground">
              Todavía no hay latidos. Se registran cuando la base tiene cargados los secretos «cleo_app_url» y «cleo_cron_secret» del
              Vault (en desarrollo no están; ver docs/lanzamiento.md).
            </p>
          ) : (
            <>
              <p className="flex items-center gap-2 text-foreground">
                <StatusPill status={up ? "ok" : "cancel"}>{up ? "Andando" : "Sin latido"}</StatusPill>
                <span className="text-sm text-muted-foreground">último latido {timeAgoEs(h.last_heartbeat)}</span>
              </p>
              <p className="text-sm text-foreground">
                {h.outages.length === 0 ? "Sin caídas en los últimos 7 días." : `${h.outages.length} ${h.outages.length === 1 ? "caída" : "caídas"} en los últimos 7 días:`}
              </p>
              {h.outages.length > 0 && (
                <ul className="flex flex-col gap-1 text-sm">
                  {h.outages.map((o, i) => (
                    <li key={i} className="text-foreground">{formatDateTimeLong(o.from, TZ)} · {o.minutes} min</li>
                  ))}
                </ul>
              )}
            </>
          )}
          <p className="text-xs text-muted-foreground">La base le avisa a la app cada 5 minutos; un hueco de más de 10 minutos es una caída (o un despliegue).</p>
        </GlassCard>
        <GlassCard title="Backup diario">
          {h.last_backup === null ? (
            <p className="text-sm text-muted-foreground">Todavía no llegó ningún aviso del backup (se configura en docs/pendientes-dueña.md §9 y §12).</p>
          ) : (
            <>
              <p className="flex items-center gap-2 text-foreground">
                <StatusPill status={h.last_backup.ok ? "ok" : "cancel"}>{h.last_backup.ok ? "Salió bien" : "Falló"}</StatusPill>
                <span className="text-sm text-muted-foreground">{formatDateTimeLong(h.last_backup.at, TZ)}</span>
              </p>
              {h.last_backup.data.run_url && (
                <a href={h.last_backup.data.run_url} target="_blank" rel="noopener noreferrer" className="text-sm underline underline-offset-4">Ver el detalle en GitHub</a>
              )}
              <p className="text-sm text-muted-foreground">Últimos 7 días: {h.backups_7d.ok} bien · {h.backups_7d.failed} con error.</p>
            </>
          )}
        </GlassCard>
      </div>
      <GlassCard title="Errores recientes (7 días)">
        {h.errors.length === 0 ? <p className="text-sm text-muted-foreground">Sin errores.</p> : (
          <ul className="flex flex-col gap-2">
            {h.errors.map((e) => (
              <li key={e.what} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-[#1a1817]/85 p-3 text-sm">
                <span className="text-foreground">{e.what}</span>
                <span className="tabular-nums text-muted-foreground">{e.count_24h} en 24 h · {e.count_7d} en 7 días · último {timeAgoEs(e.last)}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">Sin datos personales: se filtran antes de guardarse. El detalle completo está en Sentry.</p>
      </GlassCard>
    </>
  );
}
