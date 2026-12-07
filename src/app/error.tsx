"use client";

import { ErrorScreen, useReportError } from "@/components/error-report";

/** Error en una página (Sprint 10 · §8): pantalla en español y aviso al monitoreo. */
export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useReportError(error);
  return <ErrorScreen reset={reset} />;
}
