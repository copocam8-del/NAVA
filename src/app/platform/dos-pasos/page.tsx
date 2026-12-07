import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { MfaScreen, mfaScreenTitle } from "@/components/auth/mfa-screen";
import { getUser, isPlatformAdmin } from "@/lib/auth";
import { sessionMfa } from "@/lib/mfa";

export const metadata: Metadata = { title: "Verificación en dos pasos · Cleo Admin", robots: { index: false } };

/** Dos pasos de Cleo Admin (Sprint 10 · §5): siempre obligatorios. */
export default async function PlatformMfaPage() {
  const user = await getUser();
  if (!user) redirect("/login");
  if (!(await isPlatformAdmin())) notFound();
  if ((await sessionMfa()).fresh) redirect("/");
  const { title, description } = await mfaScreenTitle();
  return (
    <AuthShell brand="platform" title={title} description={description}>
      <MfaScreen next="/" />
    </AuthShell>
  );
}
