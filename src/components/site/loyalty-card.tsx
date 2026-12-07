import { Gift } from "lucide-react";
import { formatDateTimeLong } from "@/lib/booking-format";
import { type LoyaltyCardData, myLoyaltyCard } from "@/lib/loyalty";

/**
 * Los sellos de la tarjeta y el premio (20261202000200). Lo usan el sitio («Mis datos», inicio) y la ficha
 * de la clienta en el panel (`who`: «Te faltan» / «Le faltan»).
 */
export function LoyaltyCardView({ c, timezone, who = "client", headingId = "fidelidad" }: {
  c: LoyaltyCardData;
  timezone: string;
  who?: "client" | "staff";
  headingId?: string;
}) {
  const n = Number(c.stamps_required);
  const rewards = Number(c.rewards_available);
  const filled = rewards > 0 ? n : Math.min(Number(c.stamps), n);
  const missing = n - filled;
  const you = who === "client";
  return (
    <section aria-labelledby={headingId} className="glass flex flex-col gap-3 rounded-[1.1rem] p-5 text-card-foreground">
      <div className="flex items-center justify-between gap-3">
        <h2 id={headingId} className="text-lg font-semibold">Tarjeta de fidelidad</h2>
        <Gift aria-hidden strokeWidth={1.4} className="size-6 shrink-0 text-[var(--decor-icon,#f1e1d6)]" />
      </div>
      <ol aria-label={`${filled} de ${n} sellos`} className="flex flex-wrap gap-2">
        {Array.from({ length: n }, (_, i) => (
          <li key={i} aria-hidden
            className={`flex size-9 items-center justify-center rounded-full border text-sm ${
              i < filled ? "border-transparent bg-[var(--decor-light,#d9bfae)] text-[#1a1414]" : "border-border/80 text-muted-foreground"}`}>
            {i < filled ? "✓" : i + 1}
          </li>
        ))}
      </ol>
      {rewards > 0 ? (
        <p className="font-medium text-foreground">
          {you ? "¡Completaste la tarjeta! Tenés tu premio" : `Completó la tarjeta: tiene ${rewards === 1 ? "un premio" : `${rewards} premios`}`}: {c.reward_text}.
          {you ? " Se usa en tu próximo turno, que no paga seña." : " Se usa en su próximo turno (sin seña)."}
        </p>
      ) : (
        <p className="text-sm text-foreground">
          {missing === 1 ? `${you ? "Te" : "Le"} falta 1 turno` : `${you ? "Te" : "Le"} faltan ${missing} turnos`} para el premio: {c.reward_text}.
        </p>
      )}
      {c.reserved_starts_at && (
        <p className="text-sm text-foreground">
          {you ? "Tu premio está reservado para tu turno del" : "Tiene el premio reservado para su turno del"} {formatDateTimeLong(c.reserved_starts_at, timezone)}.
        </p>
      )}
      <p className="text-sm text-muted-foreground">
        Suma un sello cada turno atendido.{c.next_expiry ? ` ${you ? "Tu" : "Su"} sello más viejo vence el ${formatDateTimeLong(c.next_expiry, timezone)}.` : ""}
      </p>
    </section>
  );
}

/** Tarjeta de la clienta en este estudio. No se muestra si el estudio no la tiene prendida (o no hay migración). */
export async function LoyaltyCard({ slug, timezone }: { slug: string; timezone: string }) {
  const c = await myLoyaltyCard(slug);
  if (!c) return null;
  return <LoyaltyCardView c={c} timezone={timezone} />;
}
