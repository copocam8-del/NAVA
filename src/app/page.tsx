import type { Metadata } from "next";
import { LegalLinks } from "@/components/legal/legal-links";
import { CleoLogo } from "@/components/cleo/brand";
import { WelcomeSplash } from "@/components/cleo/welcome";
import { NAVA_COVER } from "@/lib/brand";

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
      <WelcomeSplash photo={NAVA_COVER}><CleoLogo className="h-auto w-[min(70.4vw,20rem)]" /></WelcomeSplash>
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center gap-10 px-[1.4rem] py-16 text-center">
        <CleoLogo className="h-auto w-[min(18rem,80vw)] sm:w-[24rem]" />
        <div className="flex flex-col items-center gap-3">
          <h1 className="font-sans text-[2.2rem] leading-tight font-light text-[#f3e7de] sm:text-[2.8rem]">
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
