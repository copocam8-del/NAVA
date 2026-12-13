import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { ConfirmLinkForm } from "@/components/auth/confirm-link-form";
import { linkKind } from "@/lib/email-link-rules";
import { getStudio } from "@/lib/studio";
import { studioBrand } from "@/lib/studio-brand";
import { safeNext } from "@/lib/validation";
import { confirmClientEmailLinkAction } from "../../email-link-actions";

export const metadata: Metadata = { title: "Confirmar", robots: { index: false }, referrer: "no-referrer" };

/**
 * Pantalla intermedia de los links de email de los clientes (viene de /auth/confirm con
 * `token_hash`). No verifica nada al abrirse: lo hace el botón (ver `confirmScreenPath`).
 */
export default async function ConfirmLinkPage({ params, searchParams }: PageProps<"/sites/[site]/ingresar/confirmar">) {
  const { site } = await params;
  const sp = await searchParams;
  const studio = await getStudio(site);
  if (!studio) notFound();
  const tokenHash = typeof sp.token_hash === "string" ? sp.token_hash : null;
  const type = typeof sp.type === "string" ? sp.type : null;
  const next = safeNext(sp.next, "/mi-ficha");
  const kind = linkKind(type, next);

  return (
    <AuthShell site brand={studioBrand(studio)} title={kind === "recovery" ? "Contraseña nueva" : "Confirmá tu cuenta"}>
      {tokenHash && type ? (
        <ConfirmLinkForm action={confirmClientEmailLinkAction} tokenHash={tokenHash} type={type} next={next} kind={kind} />
      ) : (
        <p className="text-sm text-muted-foreground">
          El link está incompleto. Si lo copiaste, copialo entero, o{" "}
          <Link href="/ingresar" className="text-foreground underline underline-offset-4">andá a ingresar</Link>.
        </p>
      )}
    </AuthShell>
  );
}
