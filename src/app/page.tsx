import type { Metadata } from "next";
import { LegalLinks } from "@/components/legal/legal-links";
import { CleoLogo } from "@/components/cleo/brand";
import { SilkCorner, SilkSidebar, Sparkle } from "@/components/cleo/silk";
import { WelcomeSplash } from "@/components/cleo/welcome";

// Sitio de la plataforma (nava.example), con el logo completo de NAVA.
export const metadata: Metadata = {
  title: "NAVA",
  description: "Gestión, reservas y pagos para barberías.",
};

const FEATURES = [
  { title: "Tu sitio y tus reservas", text: "Cada barbería con su sitio: los clientes eligen servicio, barbero y horario." },
  { title: "Señas con Mercado Pago", text: "La seña se cobra en la cuenta de la barbería y el turno se confirma solo." },
  { title: "Tu panel", text: "Turnos, servicios, barberos, horarios, equipo y pagos en un solo lugar." },
];

export default function CleoHome() {
  return (
    <div className="relative isolate flex flex-1 flex-col overflow-x-clip">
      <WelcomeSplash><CleoLogo className="h-auto w-[min(20rem,80vw)]" /></WelcomeSplash>
      {/* Debajo de lg, la seda queda en la franja de arriba (el contenido arranca a 4 rem) */}
      <SilkCorner className="max-lg:h-16" />
      {/* Desde md: más angosto pasaría debajo de los links legales */}
      <div aria-hidden className="pointer-events-none absolute bottom-0 left-0 -z-10 hidden h-[420px] w-[236px] overflow-hidden opacity-70 [mask-image:linear-gradient(to_top,black_30%,transparent)] md:block">
        <SilkSidebar />
      </div>
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center gap-10 px-[1.4rem] py-16 text-center">
        <CleoLogo className="h-auto w-[min(18rem,80vw)] sm:w-[24rem]" />
        <div className="relative flex flex-col items-center gap-3">
          <Sparkle className="absolute -top-10 right-0 size-8" />
          <h1 className="font-sans text-[2.2rem] leading-tight font-light text-[#f6e6dc] sm:text-[2.8rem]">
            Gestión, reservas y pagos para barberías
          </h1>
          <p className="max-w-xl text-[1.05rem] text-foreground/90">
            Cada barbería con su propio sitio, su marca y su panel.
          </p>
        </div>
        <ul className="grid w-full grid-cols-1 gap-4 text-left sm:grid-cols-3">
          {FEATURES.map((f) => (
            <li key={f.title} className="glass flex flex-col gap-2 rounded-[1.25rem] p-5">
              <span className="font-medium text-foreground">{f.title}</span>
              <span className="text-sm text-foreground/85">{f.text}</span>
            </li>
          ))}
        </ul>
        <LegalLinks studios />
      </main>
    </div>
  );
}
