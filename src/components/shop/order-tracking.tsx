import { Check } from "lucide-react";
import { cn } from "cn";
import type { TrackStep } from "@/lib/shop-labels";

/** Seguimiento del pedido (como la referencia): puntos unidos por una línea. */
export function OrderTracking({ steps }: { steps: TrackStep[] }) {
  return (
    <ol aria-label="Seguimiento del pedido" className="grid gap-1" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
      {steps.map((s, i) => (
        <li key={s.key} aria-current={s.current ? "step" : undefined} className="relative flex flex-col items-center gap-2 text-center">
          {i > 0 && (
            <span aria-hidden className={cn("absolute top-[0.9rem] right-1/2 h-[2px] w-full -translate-y-1/2",
              s.done ? "bg-[linear-gradient(90deg,#e5d5c8,#c3ad9c)]" : "bg-[#343231]")} />
          )}
          <span className={cn("relative z-10 flex size-[1.8rem] items-center justify-center rounded-full border",
            s.done ? "champagne border-transparent" : "border-[#584f48] bg-[#171615]")}>
            {s.done && <Check aria-hidden strokeWidth={2.2} className="size-4" />}
          </span>
          <span className={cn("text-[0.78rem] leading-tight", s.current ? "font-semibold text-foreground" : s.done ? "text-foreground" : "text-muted-foreground")}>
            {s.label}
          </span>
          <span className="sr-only">{s.done ? "(hecho)" : "(pendiente)"}</span>
        </li>
      ))}
    </ol>
  );
}
