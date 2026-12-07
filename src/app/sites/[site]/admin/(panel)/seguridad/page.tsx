import type { Metadata } from "next";
import Link from "next/link";
import { GlassCard } from "@/components/cleo/ui";
import { MfaEnroll, RemoveFactorForm, SignOutOthersForm } from "@/components/auth/mfa-forms";
import { PageHeader } from "@/components/panel/panel-ui";
import { requireStaff } from "@/lib/auth";
import { formatDateTimeLong } from "@/lib/booking-format";
import { verifiedFactors } from "@/lib/mfa";

export const metadata: Metadata = { title: "Seguridad de mi cuenta" };

/**
 * Seguridad de mi cuenta (Sprint 10 · §5): celulares para los dos pasos (hasta dos: el suyo y
 * uno de respaldo, D4) y cerrar la sesión en otros dispositivos. Para todo el equipo; para
 * dueño y encargado los dos pasos son obligatorios.
 */
export default async function SecurityPage({ params, searchParams }: PageProps<"/sites/[site]/admin/seguridad">) {
  const { site } = await params;
  const sp = await searchParams;
  const ctx = await requireStaff(site, "/admin/seguridad");
  const factors = await verifiedFactors();
  const adding = sp.sumar === "1" && factors.length < 2;

  return (
    <>
      <PageHeader title="Seguridad de mi cuenta" description="Verificación en dos pasos y sesiones abiertas." />

      <GlassCard title="Verificación en dos pasos">
        <p className="text-sm text-foreground">
          {ctx.mfaRequired
            ? "Tu rol maneja la plata y los datos de la barbería, así que al entrar te pedimos un código de tu celular (y de nuevo cada 30 días)."
            : "Es opcional para tu rol, pero protege tu cuenta si alguien consigue tu contraseña."}
        </p>
        {factors.length > 0 ? (
          <ul className="flex flex-col gap-3">
            {factors.map((f) => (
              <li key={f.id} className="flex flex-col gap-2 rounded-2xl border border-border bg-[#1d1716]/85 p-3.5">
                <span className="text-foreground">{f.name}</span>
                <span className="text-sm text-muted-foreground">Registrado el {formatDateTimeLong(f.createdAt, ctx.studio.timezone)}</span>
                <RemoveFactorForm id={f.id} required={ctx.mfaRequired} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Todavía no registraste ningún celular.</p>
        )}
        {factors.length === 1 && !adding && (
          <p className="text-sm text-foreground">
            Te recomendamos sumar un <strong>celular de respaldo</strong>: si perdés el tuyo, vas a poder entrar con el otro.{" "}
            <Link href="/admin/seguridad?sumar=1" className="underline underline-offset-4">Sumar otro celular</Link>
          </p>
        )}
        {factors.length === 0 && !adding && (
          <Link href="/admin/seguridad?sumar=1" className="text-sm underline underline-offset-4">Activar la verificación en dos pasos</Link>
        )}
        {adding && <MfaEnroll next="/admin/seguridad" first={factors.length === 0} />}
        <p className="text-sm text-muted-foreground">
          ¿Perdiste todos tus celulares? Escribile a NAVA por WhatsApp: después de verificar que sos vos, te reiniciamos los dos pasos.
        </p>
      </GlassCard>

      <GlassCard title="Sesiones">
        <p className="text-sm text-foreground">Si entraste desde otra computadora o un celular que ya no usás, cerrá la sesión ahí desde acá.</p>
        <SignOutOthersForm />
      </GlassCard>
    </>
  );
}
