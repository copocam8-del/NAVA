"use client";

import "./globals.css";
import { ErrorScreen, useReportError } from "@/components/error-report";

/** Error en el layout principal (Sprint 10 · §8): reemplaza toda la página. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useReportError(error);
  return (
    <html lang="es-AR">
      <body className="flex min-h-full flex-col bg-background text-foreground">
        <ErrorScreen reset={reset} />
      </body>
    </html>
  );
}
