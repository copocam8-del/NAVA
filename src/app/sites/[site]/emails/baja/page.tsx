import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { buttonVariants } from "@/components/ui/button";
import { getStudio } from "@/lib/studio";
import { studioBrand } from "@/lib/studio-brand";
import { unsubscribeWinbackAction } from "./actions";

export const metadata: Metadata = { title: "Dejar de recibir emails", robots: { index: false }, referrer: "no-referrer" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Link «dejar de recibir estos emails» del email «Te extrañamos». */
export default async function UnsubscribePage({ params, searchParams }: PageProps<"/sites/[site]/emails/baja">) {
  const { site } = await params;
  const sp = await searchParams;
  const studio = await getStudio(site);
  if (!studio) notFound();
  const token = typeof sp.t === "string" && UUID.test(sp.t) ? sp.t : null;
  const estado = typeof sp.estado === "string" ? sp.estado : null;

  return (
    <AuthShell site brand={studioBrand(studio)} title="Emails de «Te extrañamos»">
      {estado === "listo" ? (
        <p className="text-sm text-foreground">
          Listo: no te vamos a mandar más emails de «Te extrañamos» de {studio.name}. Los avisos de tus turnos te siguen llegando.
        </p>
      ) : estado === "error" ? (
        <p className="text-sm text-foreground">No pudimos hacerlo ahora. Probá de nuevo en un rato.</p>
      ) : token ? (
        <form action={unsubscribeWinbackAction} className="flex flex-col gap-4">
          <input type="hidden" name="t" value={token} />
          <p className="text-sm text-muted-foreground">
            Tocá el botón para dejar de recibir los emails de «Te extrañamos» de {studio.name}.
          </p>
          <button type="submit" className={buttonVariants({ size: "lg", className: "h-11" })}>Darme de baja</button>
        </form>
      ) : (
        <p className="text-sm text-muted-foreground">
          El link no es válido o está incompleto. Si lo copiaste, copialo entero desde el email.
        </p>
      )}
      <Link href="/" className="text-sm text-foreground underline underline-offset-4">Ir al sitio de {studio.name}</Link>
    </AuthShell>
  );
}
