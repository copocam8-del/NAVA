"use client";

import { useState } from "react";
import { shrinkInput } from "@/components/form/shrink-image";
import { Label } from "@/components/ui/label";

/** Foto (cámara o galería) o PDF de un comprobante. */
export function ReceiptInput({
  name = "receipt",
  label = "Comprobante (opcional): foto o PDF (el PDF hasta 2 MB)",
  maxBytes = 2 * 1024 * 1024,
  required = false,
}: {
  name?: string; label?: string; maxBytes?: number; required?: boolean;
}) {
  const [note, setNote] = useState<string | null>(null);
  const mb = Math.round(maxBytes / (1024 * 1024));
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={name}>{label}</Label>
      <input id={name} name={name} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" required={required}
        className="text-sm file:mr-3 file:h-11 file:rounded-full file:border file:border-border file:bg-[#1a1516] file:px-4 file:text-foreground"
        onChange={async (e) => {
          // Fotos: se achican en el navegador si pasan 3 MB y el servidor las comprime (hasta 10 MB).
          // PDF: tal cual, con su tope (`maxBytes`).
          const small = await shrinkInput(e.currentTarget, { maxSide: 2400 });
          if (!small) return setNote(null);
          const limit = small.type === "application/pdf" ? maxBytes : 10 * 1024 * 1024;
          setNote(small.size > limit ? `Pesa más de ${small.type === "application/pdf" ? mb : 10} MB: probá con otro archivo.` : null);
        }} />
      {note && <p className="text-sm text-status-cancel-foreground">{note}</p>}
    </div>
  );
}
