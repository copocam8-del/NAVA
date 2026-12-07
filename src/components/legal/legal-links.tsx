import Link from "next/link";

/** Links a términos y privacidad (en el sitio de un estudio o en el de Cleo). Sprint 10 · §9. */
export function LegalLinks({ studios = false, className = "" }: { studios?: boolean; className?: string }) {
  const link = "underline underline-offset-4 hover:text-foreground";
  return (
    <nav aria-label="Legales" className={`flex flex-wrap justify-center gap-x-4 gap-y-1 text-sm text-muted-foreground ${className}`}>
      <Link href="/terminos" className={link}>Términos y condiciones</Link>
      <Link href="/privacidad" className={link}>Privacidad</Link>
      {studios && <Link href="/terminos-estudios" className={link}>Términos para estudios</Link>}
    </nav>
  );
}
