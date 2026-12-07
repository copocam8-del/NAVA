"use client";

import { useEffect } from "react";

/** Manda al servidor el error que vio el navegador (Sprint 10 · §8); el servidor lo filtra y lo reenvía. */
export function useReportError(error: Error & { digest?: string }) {
  useEffect(() => {
    try {
      void fetch("/api/errores", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: error.message?.slice(0, 300), digest: error.digest, path: window.location.pathname }),
        keepalive: true,
      });
    } catch {
      // Sin conexión: no hay nada que hacer.
    }
  }, [error]);
}

/** Pantalla de error neutra (sin marca: puede verse en el sitio de cualquier barbería). */
export function ErrorScreen({ reset }: { reset: () => void }) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 px-4 py-16 text-center">
      <h1 className="font-sans text-[2.1rem] leading-tight font-light text-[#f6e6dc]">Algo salió mal</h1>
      <p className="text-muted-foreground">Ya nos avisaron del problema. Probá de nuevo en un momento.</p>
      <button type="button" onClick={reset}
        className="mx-auto min-h-11 rounded-full border border-[#4a3f3c] bg-[#1a1516]/85 px-6 text-foreground hover:bg-[#241d1c]">
        Probar de nuevo
      </button>
    </main>
  );
}
