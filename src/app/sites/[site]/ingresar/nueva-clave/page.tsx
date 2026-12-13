import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { getUser } from "@/lib/auth";
import { getStudio } from "@/lib/studio";
import { studioBrand } from "@/lib/studio-brand";
import { NewPasswordForm } from "../email-forms";

export const metadata: Metadata = { title: "Contraseña nueva", robots: { index: false } };

/** Llega desde el link de «Olvidé mi contraseña» (que abrió la sesión en /auth/confirm). */
export default async function ClientNewPasswordPage({ params }: PageProps<"/sites/[site]/ingresar/nueva-clave">) {
  const { site } = await params;
  const studio = await getStudio(site);
  if (!studio) notFound();
  const user = await getUser();
  return (
    <AuthShell site brand={studioBrand(studio)} title="Contraseña nueva">
      {user ? (
        <NewPasswordForm />
      ) : (
        <p className="text-sm text-foreground">
          El link venció o ya se usó. <Link href="/ingresar/recuperar" className="underline underline-offset-4">Pedí uno nuevo</Link>.
        </p>
      )}
    </AuthShell>
  );
}
