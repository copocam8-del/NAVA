import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { ConfirmLinkForm } from "@/components/auth/confirm-link-form";
import { linkKind } from "@/lib/email-link-rules";
import { getStudioShell } from "@/lib/studio";
import { studioBrand } from "@/lib/studio-brand";
import { safeNext } from "@/lib/validation";
import { confirmStaffEmailLinkAction } from "../../../email-link-actions";

export const metadata: Metadata = { title: "Confirmar", robots: { index: false }, referrer: "no-referrer" };

/**
 * Pantalla intermedia de los links de email del equipo (viene de /admin/auth/confirm con
 * `token_hash`). No verifica nada al abrirse: lo hace el botón (ver `confirmScreenPath`).
 */
export default async function StaffConfirmLinkPage({ params, searchParams }: PageProps<"/sites/[site]/admin/confirmar-link">) {
  const { site } = await params;
  const sp = await searchParams;
  const studio = await getStudioShell(site);
  if (!studio) notFound();
  const tokenHash = typeof sp.token_hash === "string" ? sp.token_hash : null;
  const type = typeof sp.type === "string" ? sp.type : null;
  const next = safeNext(sp.next, "/admin");
  const kind = linkKind(type, next);

  return (
    <AuthShell brand={studioBrand(studio)} title={kind === "recovery" ? "Contraseña nueva" : "Confirmá tu cuenta"}>
      {tokenHash && type ? (
        <ConfirmLinkForm action={confirmStaffEmailLinkAction} tokenHash={tokenHash} type={type} next={next} kind={kind} />
      ) : (
        <p className="text-sm text-muted-foreground">
          El link está incompleto. Si lo copiaste, copialo entero, o{" "}
          <Link href="/admin/login" className="text-foreground underline underline-offset-4">andá a ingresar</Link>.
        </p>
      )}
    </AuthShell>
  );
}
