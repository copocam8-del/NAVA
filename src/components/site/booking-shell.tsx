import { ChevronLeft, UserRound } from "lucide-react";
import Link from "next/link";
import { BottomNav } from "@/components/cleo/nav";
import { siteNav } from "@/lib/site-nav";
import type { PublicStudio } from "@/lib/studio";

const STEPS = ["Servicio", "Barbero", "Día y hora", "Confirmar"];

/**
 * Marco del flujo de reserva, del estado de la reserva, la tienda y las compras (diseño A): flecha atrás y la cuenta
 * arriba (sin círculos), título grande en letra fina, bajada y, mientras el cliente elige (pasos 1 a 4 de
 * /reservar), los pasos como filetes; en el estado de la reserva, cancelar o cambiar el día no se pasa `step`.
 */
export async function BookingShell({
  studio,
  step,
  title,
  subtitle,
  back,
  right,
  children,
}: {
  studio: PublicStudio;
  step?: 1 | 2 | 3 | 4;
  title: string;
  subtitle?: string;
  back?: string;
  /** Botón de arriba a la derecha (por defecto, la cuenta; en la tienda, el carrito). */
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { items, signedIn } = await siteNav(studio.slug);
  const icon = "flex size-11 shrink-0 items-center justify-center rounded-full text-foreground hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-ring";
  return (
    <div className="nava-site relative isolate flex flex-1 flex-col overflow-x-clip">
      <header className="mx-auto flex min-h-[3.85rem] w-full max-w-xl items-end justify-between px-4 pt-[1.1rem]">
        {back ? (
          <Link href={back} aria-label="Atrás" className={icon}>
            <ChevronLeft aria-hidden strokeWidth={1.3} className="size-6" />
          </Link>
        ) : <span />}
        {right ?? (
          <Link href={signedIn ? "/mi-ficha" : "/ingresar"} aria-label={signedIn ? "Mi cuenta" : "Ingresar"} className={icon}>
            <UserRound aria-hidden strokeWidth={1.3} className="size-[1.35rem]" />
          </Link>
        )}
      </header>
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-5 px-8 pt-3 pb-[var(--bottom-nav-space)]">
        <div className="flex flex-col gap-1.5">
          <h1 className="text-[2rem] leading-tight text-foreground [overflow-wrap:anywhere]">{title}</h1>
          {subtitle && <p className="text-[0.92rem] text-[var(--site-muted)]">{subtitle}</p>}
        </div>
        {step && <ol aria-label="Pasos de la reserva" className="flex gap-1.5">
          {STEPS.map((s, i) => (
            <li
              key={s}
              aria-current={i + 1 === step ? "step" : undefined}
              className={`h-px flex-1 ${i + 1 <= step ? "bg-primary" : "bg-[#2a2725]"}`}
            >
              <span className="sr-only">Paso {i + 1} de {STEPS.length}: {s}</span>
            </li>
          ))}
        </ol>}
        {children}
      </main>
      <BottomNav items={items} />
    </div>
  );
}
