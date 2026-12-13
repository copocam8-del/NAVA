import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { getStudio } from "@/lib/studio";
import { studioBrand } from "@/lib/studio-brand";
import { RecoverForm } from "../email-forms";

export const metadata: Metadata = { title: "Olvidé mi contraseña" };

export default async function ClientRecoverPage({ params }: PageProps<"/sites/[site]/ingresar/recuperar">) {
  const { site } = await params;
  const studio = await getStudio(site);
  if (!studio) notFound();
  return (
    <AuthShell site brand={studioBrand(studio)} title="Olvidé mi contraseña"
      description="Te mandamos un link para crear una contraseña nueva. Si entrás con Google, no hace falta.">
      <RecoverForm />
    </AuthShell>
  );
}
