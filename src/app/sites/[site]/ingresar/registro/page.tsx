import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { Button } from "@/components/ui/button";
import { getUser } from "@/lib/auth";
import { getStudio } from "@/lib/studio";
import { studioBrand } from "@/lib/studio-brand";
import { safeNext } from "@/lib/validation";
import { googleSignInAction } from "../../client-actions";
import { EmailSignUpForm } from "../email-forms";

export const metadata: Metadata = { title: "Crear cuenta" };

export default async function ClientSignUpPage({ params, searchParams }: PageProps<"/sites/[site]/ingresar/registro">) {
  const { site } = await params;
  const sp = await searchParams;
  const studio = await getStudio(site);
  if (!studio) notFound();
  const next = safeNext(sp.next, "/mi-ficha");
  if (await getUser()) redirect(next);

  return (
    <AuthShell site brand={studioBrand(studio)} title="Crear cuenta" description={`Tu cuenta sirve para reservar y comprar en ${studio.name}.`}>
      <form action={googleSignInAction}>
        <input type="hidden" name="next" value={next} />
        <Button type="submit" size="lg" variant="outline" className="h-11 w-full">Continuar con Google</Button>
      </form>
      <div className="flex items-center gap-3 text-sm text-muted-foreground" role="separator" aria-label="o con tu email">
        <span aria-hidden className="h-px flex-1 bg-border" />
        o con tu email
        <span aria-hidden className="h-px flex-1 bg-border" />
      </div>
      <EmailSignUpForm next={next} />
    </AuthShell>
  );
}
