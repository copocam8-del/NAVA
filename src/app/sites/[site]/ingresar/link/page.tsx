import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { buttonVariants } from "@/components/ui/button";
import { linkErrorMessage } from "@/lib/email-link-rules";
import { getStudio } from "@/lib/studio";
import { studioBrand } from "@/lib/studio-brand";
import { safeNext } from "@/lib/validation";
import { ResendLinkForm } from "../email-forms";

export const metadata: Metadata = { title: "El link no sirve", robots: { index: false } };

/**
 * Link de email vencido, inválido o ya usado (viene de /auth/confirm, que ya cerró cualquier
 * sesión). Dice qué pasó y ofrece «Reenviarme el link». No redirige aunque haya sesión.
 */
export default async function LinkErrorPage({ params, searchParams }: PageProps<"/sites/[site]/ingresar/link">) {
  const { site } = await params;
  const sp = await searchParams;
  const studio = await getStudio(site);
  if (!studio) notFound();
  const recovery = sp.tipo === "recovery";
  const next = safeNext(sp.next, "/mi-ficha");
  const motivo = typeof sp.motivo === "string" ? sp.motivo : null;
  // Link por defecto de Supabase abierto en otro navegador: la cuenta ya quedó confirmada.
  const confirmedElsewhere = motivo === "otro_navegador" && !recovery;
  return (
    <AuthShell site brand={studioBrand(studio)} title={recovery ? "El link para cambiar la contraseña no sirve" : "El link de confirmación no sirve"}>
      <p role="alert" className="rounded-2xl border border-[#8d4d49] bg-status-cancel/70 p-3.5 text-sm text-status-cancel-foreground">
        {linkErrorMessage(motivo, recovery ? "recovery" : "signup")}
        {!confirmedElsewhere && " Pedí uno nuevo: te lo mandamos a tu email."}
      </p>
      {confirmedElsewhere && (
        <Link href={next === "/mi-ficha" ? "/ingresar" : `/ingresar?next=${encodeURIComponent(next)}`}
          className={buttonVariants({ size: "lg", className: "h-11" })}>Ingresar</Link>
      )}
      {confirmedElsewhere && <p className="text-sm text-muted-foreground">¿No podés ingresar? Pedí el link de nuevo:</p>}
      <ResendLinkForm kind={recovery ? "recovery" : "signup"} next={next} />
      <Link href="/ingresar" className="text-center text-sm text-foreground underline underline-offset-4">Ir a ingresar</Link>
    </AuthShell>
  );
}
