import { Check } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { GlassCard, PageTitle } from "@/components/cleo/ui";
import { buttonVariants } from "@/components/ui/button";
import { requirePermission } from "@/lib/auth";
import { setupCount, setupProgress, type SetupProgress } from "@/lib/plan-data";
import { loadStudioData } from "@/lib/studio-data";
import { setSetupDoneAction } from "../estudio/actions";
import { StudioDataForm } from "../estudio/studio-form";

export const metadata: Metadata = { title: "Primeros pasos" };

type Step = { key: keyof Omit<SetupProgress, "done">; title: string; text: string; href: string; cta: string; optional?: boolean };

const STEPS: Step[] = [
  { key: "studio", title: "Datos del estudio", text: "Nombre, WhatsApp y dirección: lo que ven tus clientas.", href: "/admin/estudio", cta: "Completar" },
  { key: "services", title: "Servicios", text: "Lo que ofrecés, con duración, precio y foto.", href: "/admin/servicios", cta: "Cargar servicios" },
  { key: "professionals", title: "Profesionales", text: "Quién atiende y qué servicios hace cada una.", href: "/admin/profesionales", cta: "Cargar profesionales" },
  { key: "hours", title: "Horarios", text: "Los días y horas en que se puede reservar.", href: "/admin/horarios", cta: "Cargar horarios" },
  { key: "payments", title: "Cómo cobrar la seña", text: "Mercado Pago, transferencia o los dos. Sin esto no se puede reservar online.", href: "/admin/pagos", cta: "Elegir medios de pago" },
  { key: "brand", title: "Tu marca (opcional)", text: "Tu logo y tus colores en el sitio y el panel.", href: "/admin/marca", cta: "Personalizar", optional: true },
];

/**
 * Asistente de primera configuración (Sprint 11 · A10). Cada paso se marca hecho con datos reales;
 * el primero se completa acá mismo y el resto abre la pantalla de siempre (el menú tiene
 * «Primeros pasos» para volver).
 */
export default async function SetupWizardPage({ params, searchParams }: PageProps<"/sites/[site]/admin/bienvenida">) {
  const { site } = await params;
  const sp = await searchParams;
  const ctx = await requirePermission(site, "settings.manage", "/admin/bienvenida");
  const [progress, studio] = await Promise.all([setupProgress(ctx), loadStudioData(ctx)]);
  if (!progress) return null;
  const { done, total } = setupCount(progress);
  const current = STEPS.find((s) => !progress[s.key] && !s.optional) ?? null;
  const editingStudio = sp.paso === "datos" || (current?.key === "studio");

  return (
    <>
      <PageTitle title="Primeros pasos" description={`Configurá ${ctx.studio.name} para empezar a recibir reservas.`} />
      <div className="flex flex-col gap-2" aria-label={`${done} de ${total} pasos hechos`}>
        <div className="h-2 w-full overflow-hidden rounded-full bg-[#2a2220]">
          <div className="champagne h-full rounded-full" style={{ width: `${Math.round((done / total) * 100)}%` }} />
        </div>
        <p className="text-sm text-muted-foreground">{done} de {total} pasos hechos</p>
      </div>

      <ol className="flex flex-col gap-3">
        {STEPS.map((s, i) => {
          const ok = progress[s.key];
          const isCurrent = current?.key === s.key;
          return (
            <li key={s.key}>
              <GlassCard>
                <div className="flex items-start gap-3">
                  <span aria-hidden className={`flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${ok ? "champagne text-primary-foreground" : "border border-[#4a3f3c] text-foreground"}`}>
                    {ok ? <Check className="size-4" /> : i + 1}
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    <h2 className="text-[1.05rem] text-foreground">
                      {s.title} {ok && <span className="text-sm text-muted-foreground">· listo</span>}
                    </h2>
                    <p className="text-sm text-muted-foreground">{s.text}</p>
                    {s.key === "studio" && editingStudio ? (
                      <StudioDataForm d={studio} next="/admin/bienvenida" />
                    ) : (
                      <Link href={s.key === "studio" ? "/admin/bienvenida?paso=datos" : s.href}
                        className={buttonVariants({ variant: isCurrent ? "default" : "outline", className: "h-11 self-start" })}>
                        {ok ? "Revisar" : s.cta}
                      </Link>
                    )}
                  </div>
                </div>
              </GlassCard>
            </li>
          );
        })}
      </ol>

      <GlassCard>
        {current ? (
          <p className="text-sm text-foreground">
            Cuando termines un paso, volvé desde «Primeros pasos» en el menú. Podés hacerlo en el orden que quieras.
          </p>
        ) : (
          <p className="text-sm text-foreground">¡Listo! Tu estudio ya puede recibir reservas. Compartí el link de tu sitio con tus clientas.</p>
        )}
        <form action={setSetupDoneAction}>
          <input type="hidden" name="done" value="1" />
          <button type="submit" className={buttonVariants({ variant: current ? "ghost" : "default", className: "h-11 w-full" })}>
            {current ? "Ya está, no mostrar más" : "Terminar"}
          </button>
        </form>
      </GlassCard>
    </>
  );
}
