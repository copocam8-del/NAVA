"use client";

import { useState } from "react";
import { shrinkInput } from "@/components/form/shrink-image";

const MAX = 10 * 1024 * 1024;

/**
 * Campo para elegir una foto (PNG, JPG o WebP de hasta 10 MB). Las de más de 3 MB se achican en
 * el navegador antes de subir; el servidor las comprime y les borra los metadatos (Sprint 10 · §12).
 */
export function ImageFileInput({
  keepAlpha = false,
  onPicked,
  ...props
}: React.ComponentProps<"input"> & { keepAlpha?: boolean; /** El archivo elegido (ya achicado), o null. */ onPicked?: (file: File | null) => void }) {
  const [note, setNote] = useState<string | null>(null);
  return (
    <>
      <input
        type="file"
        accept="image/png,image/jpeg,image/webp"
        {...props}
        onChange={async (e) => {
          const f = await shrinkInput(e.currentTarget, { keepAlpha });
          setNote(f && f.size > MAX ? "La foto pesa más de 10 MB: probá con otra." : null);
          onPicked?.(f && f.size <= MAX ? f : null);
        }}
      />
      {note && <p className="text-sm text-status-cancel-foreground">{note}</p>}
    </>
  );
}
