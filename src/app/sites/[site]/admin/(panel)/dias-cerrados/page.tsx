import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { PageHeader } from "@/components/panel/panel-ui";
import { requirePermission } from "@/lib/auth";
import { monthGrid, monthStart, monthStates, shiftMonth, type BlockRow } from "@/lib/closed-days";
import { todayIn } from "@/lib/schedule-data";
import { serverSupabase } from "@/lib/supabase/server";
import { cn } from "cn";
import { ClosedDaysCalendar } from "./closed-days-calendar";

export const metadata: Metadata = { title: "Días cerrados" };

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** Calendario del mes para marcar los días que no se trabaja (todo el estudio o una profesional). */
export default async function ClosedDaysPage({ params, searchParams }: PageProps<"/sites/[site]/admin/dias-cerrados">) {
  const { site } = await params;
  const sp = await searchParams;
  const ctx = await requirePermission(site, "agenda.manage", "/admin/dias-cerrados");
  const tz = ctx.studio.timezone;
  const today = todayIn(tz);
  const first = monthStart(sp.mes) ?? `${today.slice(0, 7)}-01`;
  const supabase = await serverSupabase();

  const { data: pros } = await supabase.from("professionals").select("id, display_name")
    .eq("tenant_id", ctx.tenantId).eq("is_active", true).is("archived_at", null).order("position").order("display_name");
  const professional = typeof sp.p === "string" && (pros ?? []).some((p) => p.id === sp.p) ? sp.p : null;

  // Bloqueos de día completo que tocan el mes (del estudio y, si se eligió, de esa profesional).
  const next = `${shiftMonth(first, 1)}-01`;
  let q = supabase.from("schedule_blocks").select("id, professional_id, kind, period, all_day, note")
    .eq("tenant_id", ctx.tenantId).eq("all_day", true)
    .overlaps("period", `[${first} 00:00:00-12,${next} 00:00:00+14)`);
  q = professional ? q.or(`professional_id.is.null,professional_id.eq.${professional}`) : q.is("professional_id", null);
  const { data: rows, error } = await q;
  if (error) throw new Error(`No se pudieron cargar los días cerrados: ${error.message}`);
  const states = monthStates((rows ?? []) as BlockRow[], professional, first, tz);

  const [y, m] = first.split("-").map(Number);
  const link = (mes: string, p: string | null) => `/admin/dias-cerrados?${new URLSearchParams({ mes, ...(p ? { p } : {}) })}`;
  const chip = (active: boolean) => cn("flex min-h-11 items-center rounded-full border px-4 text-sm",
    active ? "border-primary bg-primary text-primary-foreground" : "border-border/70 hover:bg-white/5");

  return (
    <>
      <PageHeader title="Días cerrados" description="Tocá los días que no se trabaja: feriados, vacaciones o días libres." />
      <section className="glass flex flex-col gap-5 rounded-[1.1rem] p-5">
        <nav aria-label="A quién aplica" className="flex flex-wrap gap-2">
          <Link href={link(first.slice(0, 7), null)} className={chip(!professional)} aria-current={!professional ? "page" : undefined}>
            Todo el estudio
          </Link>
          {(pros ?? []).map((p) => (
            <Link key={p.id} href={link(first.slice(0, 7), p.id)} className={chip(professional === p.id)}
              aria-current={professional === p.id ? "page" : undefined}>
              {p.display_name}
            </Link>
          ))}
        </nav>
        <div className="flex items-center justify-between gap-3">
          <Link href={link(shiftMonth(first, -1), professional)} aria-label="Mes anterior"
            className="flex size-11 items-center justify-center rounded-full border border-border/70 hover:bg-white/5">
            <ChevronLeft aria-hidden className="size-5" />
          </Link>
          <h2 className="text-lg font-semibold capitalize">{MONTHS[m - 1]} {y}</h2>
          <Link href={link(shiftMonth(first, 1), professional)} aria-label="Mes siguiente"
            className="flex size-11 items-center justify-center rounded-full border border-border/70 hover:bg-white/5">
            <ChevronRight aria-hidden className="size-5" />
          </Link>
        </div>
        <ClosedDaysCalendar key={`${first}-${professional ?? "estudio"}`} month={first} professional={professional ?? ""}
          weeks={monthGrid(first)} states={states} today={today} />
      </section>
    </>
  );
}
