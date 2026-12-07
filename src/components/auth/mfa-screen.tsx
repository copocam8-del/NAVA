import { MfaEnroll, MfaVerify } from "@/components/auth/mfa-forms";
import { verifiedFactors } from "@/lib/mfa";

/**
 * Contenido de la pantalla de los dos pasos (Sprint 10 · §5): si todavía no registró un
 * celular, lo registra; si ya tiene, pide el código. Mismo para el panel y NAVA Admin.
 */
export async function MfaScreen({ next }: { next: string }) {
  const factors = await verifiedFactors();
  if (factors.length === 0) return <MfaEnroll next={next} first />;
  return <MfaVerify next={next} />;
}

export async function mfaScreenTitle(): Promise<{ title: string; description: string }> {
  const factors = await verifiedFactors();
  return factors.length === 0
    ? { title: "Protegé tu cuenta", description: "Tu cuenta maneja la plata y los datos de la barbería: además de la contraseña, vas a confirmar con un código de tu celular." }
    : { title: "Código de verificación", description: "Escribí el código de 6 números de tu app de códigos." };
}
