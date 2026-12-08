import Link from "next/link";

const PERIODS = [
  { key: "hoy", label: "Hoy" },
  { key: "7", label: "7 días" },
  { key: "30", label: "30 días" },
  { key: "mes", label: "Este mes" },
] as const;

const pill = "flex h-11 shrink-0 items-center rounded-full border border-[#434140] bg-[#171615]/85 px-4 text-sm text-foreground hover:bg-[#201f1d]";
const on = "champagne flex h-11 shrink-0 items-center rounded-full px-5 text-sm font-medium";

/** Período (Hoy · 7 · 30 · Este mes · rango). Sin reports.read solo se ve "Hoy". */
export function PeriodNav({
  base, active, desde, hasta, keep = {}, allowRange, onlyToday,
}: {
  base: string; active: string; desde: string; hasta: string; keep?: Record<string, string | null | undefined>;
  allowRange?: boolean; onlyToday?: boolean;
}) {
  const href = (p: Record<string, string>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...keep, ...p })) if (v) qs.set(k, v);
    return `${base}?${qs.toString()}`;
  };
  if (onlyToday) return null;
  return (
    <div className="flex flex-col gap-2">
      <nav aria-label="Período" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
        {PERIODS.map((p) => (
          <Link key={p.key} href={href({ p: p.key })} aria-current={active === p.key ? "page" : undefined} className={active === p.key ? on : pill}>
            {p.label}
          </Link>
        ))}
      </nav>
      {allowRange && (
        <form method="get" action={base} className="flex flex-wrap items-end gap-2 text-sm">
          {Object.entries(keep).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
          <label className="flex flex-col gap-1">Desde
            <input type="date" name="desde" defaultValue={desde} className="h-11 rounded-xl border border-input/80 bg-[#121110]/80 px-3 text-base" />
          </label>
          <label className="flex flex-col gap-1">Hasta
            <input type="date" name="hasta" defaultValue={hasta} className="h-11 rounded-xl border border-input/80 bg-[#121110]/80 px-3 text-base" />
          </label>
          <button type="submit" className={active === "rango" ? on : pill}>Ver rango</button>
        </form>
      )}
    </div>
  );
}
