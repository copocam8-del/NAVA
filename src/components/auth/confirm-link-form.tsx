import { buttonVariants } from "@/components/ui/button";
import type { LinkKind } from "@/lib/email-link-rules";

/**
 * Botón de la pantalla «Confirmar» de los links de email (ver `confirmScreenPath`). Es un
 * formulario común (funciona sin JavaScript): el link se verifica recién al tocar el botón, así
 * los antivirus de correo que abren los links solos no lo gastan.
 */
export function ConfirmLinkForm({
  action,
  tokenHash,
  type,
  next,
  kind,
}: {
  action: (formData: FormData) => Promise<void>;
  tokenHash: string;
  type: string;
  next: string;
  kind: LinkKind;
}) {
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="token_hash" value={tokenHash} />
      <input type="hidden" name="type" value={type} />
      <input type="hidden" name="next" value={next} />
      <p className="text-sm text-muted-foreground">
        {kind === "recovery"
          ? "Tocá el botón para seguir y elegir tu contraseña nueva."
          : "Tocá el botón para terminar de confirmar tu email."}
      </p>
      <button type="submit" className={buttonVariants({ size: "lg", className: "h-11" })}>
        {kind === "recovery" ? "Elegir contraseña nueva" : "Confirmar mi cuenta"}
      </button>
    </form>
  );
}
