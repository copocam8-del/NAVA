import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { MfaScreen, mfaScreenTitle } from "@/components/auth/mfa-screen";
import { getStaffContext, getUser } from "@/lib/auth";
import { sessionMfa } from "@/lib/mfa";
import { getStudioShell } from "@/lib/studio";
import { studioBrand } from "@/lib/studio-brand";
import { safeNext } from "@/lib/validation";

export const metadata: Metadata = { title: "Verificación en dos pasos", robots: { index: false } };

/** Dos pasos del panel (Sprint 10 · §5): registrar el celular o escribir el código. */
export default async function MfaPage({ params, searchParams }: PageProps<"/sites/[site]/admin/dos-pasos">) {
  const { site } = await params;
  const sp = await searchParams;
  const studio = await getStudioShell(site);
  if (!studio) notFound();
  const next = safeNext(sp.next, "/admin");
  const user = await getUser();
  if (!user) redirect(`/admin/login?next=${encodeURIComponent(next)}`);
  const ctx = await getStaffContext(site);
  if (!ctx) notFound();
  // Sin rol que lo exija, o con la sesión ya verificada, no hay nada que hacer acá.
  if (!ctx.mfaRequired || (await sessionMfa()).fresh) redirect(next);
  const { title, description } = await mfaScreenTitle();
  return (
    <AuthShell brand={studioBrand(studio)} title={title} description={description}>
      <MfaScreen next={next} />
    </AuthShell>
  );
}
