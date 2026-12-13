import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { Button } from "@/components/ui/button";
import { getUser } from "@/lib/auth";
import { getStudio } from "@/lib/studio";
import { studioBrand } from "@/lib/studio-brand";
import { safeNext } from "@/lib/validation";
import { googleSignInAction } from "../client-actions";
import { EmailSignInForm } from "./email-forms";

export const metadata: Metadata = { title: "Ingresar" };

/** Ingresar: Google arriba y, abajo, «o con tu email» (docs/acceso-clientas-plan.md). */
export default async function ClientSignInPage({ params, searchParams }: PageProps<"/sites/[site]/ingresar">) {
  const { site } = await params;
  const sp = await searchParams;
  const studio = await getStudio(site);
  if (!studio) notFound();

  const next = safeNext(sp.next, "/mi-ficha");
  if (await getUser()) redirect(next);

  return (
    <AuthShell site brand={studioBrand(studio)} title="Ingresar" description="Para reservar turnos, comprar y ver tus datos.">
      {sp.error === "google" && (
        <p role="alert" className="rounded-2xl border border-[#8d4d49] bg-status-cancel/70 p-3.5 text-status-cancel-foreground text-sm text-destructive">
          No pudimos completar el ingreso con Google. Probá de nuevo.
        </p>
      )}
      <form action={googleSignInAction}>
        <input type="hidden" name="next" value={next} />
        <Button type="submit" size="lg" className="h-11 w-full">
          Continuar con Google
        </Button>
      </form>
      <div className="flex items-center gap-3 text-sm text-muted-foreground" role="separator" aria-label="o con tu email">
        <span aria-hidden className="h-px flex-1 bg-border" />
        o con tu email
        <span aria-hidden className="h-px flex-1 bg-border" />
      </div>
      <EmailSignInForm next={next} initialError={sp.error === "link" ? "El link venció o ya se usó. Ingresá o pedí uno nuevo." : undefined} />
    </AuthShell>
  );
}
