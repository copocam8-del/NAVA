import { ChevronLeft, UserRound } from "lucide-react";
import Link from "next/link";
import { BrandCompact } from "@/components/cleo/brand";
import { BottomNav } from "@/components/cleo/nav";
import { SilkCorner } from "@/components/cleo/silk";
import { siteNav } from "@/lib/site-nav";
import type { PublicStudio } from "@/lib/studio";
import { studioBrand } from "@/lib/studio-brand";

const STEPS = ["Servicio", "Profesional", "Día y hora", "Confirmar"];

/**
 * Marco del flujo de reserva y del estado de la reserva, como la referencia
 * ("Reservá tu turno"): atrás, marca centrada, cuenta, título y barra inferior. La barra
 * de pasos se muestra solo mientras la clienta elige (pasos 1 a 4 de /reservar); en el
 * estado de la reserva, cancelar o cambiar el día no se pasa `step`.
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
  const circle = "flex size-11 shrink-0 items-center justify-center rounded-full border border-[#4a4040] bg-[#1a1617]/85 backdrop-blur";
  return (
    <div className="relative isolate flex flex-1 flex-col overflow-x-clip">
      <SilkCorner className="opacity-80" />
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-5 px-[1.4rem] pt-7 pb-[var(--bottom-nav-space)]">
        <header className="grid grid-cols-[2.75rem_1fr_2.75rem] items-center gap-3">
          {back ? (
            <Link href={back} aria-label="Atrás" className={circle}>
              <ChevronLeft aria-hidden strokeWidth={1.6} className="size-5" />
            </Link>
          ) : <span />}
          {/* Centrada y sin llegar a la esquina de la seda (SilkCorner) */}
          <Link href="/" className="flex max-w-[calc(100vw-13.5rem)] min-w-0 justify-center justify-self-center"><BrandCompact brand={studioBrand(studio)} /></Link>
          {right ?? (
            <Link href={signedIn ? "/mi-ficha" : "/ingresar"} aria-label={signedIn ? "Mi cuenta" : "Ingresar"} className={circle}>
              <UserRound aria-hidden strokeWidth={1.5} className="size-5" />
            </Link>
          )}
        </header>
        <div className="flex flex-col gap-1">
          <h1 className="font-heading text-[2.1rem] leading-[1.1] font-semibold tracking-normal text-[#f6e6dc]">{title}</h1>
          {subtitle && <p className="text-[0.98rem] text-[#e4d8d0]">{subtitle}</p>}
        </div>
        {step && <ol aria-label="Pasos de la reserva" className="flex gap-1.5">
          {STEPS.map((s, i) => (
            <li
              key={s}
              aria-current={i + 1 === step ? "step" : undefined}
              className={`h-1 flex-1 rounded-full ${i + 1 <= step ? "bg-[linear-gradient(90deg,#ead3c4,#c9ab98)]" : "bg-[#2e2625]"}`}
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
