/**
 * Arranque del servidor (Sprint 10).
 *   * §7 / D13: en producción, con algo de desarrollo prendido la app no arranca
 *     (instrumentation-node.ts).
 *   * §8: los errores del servidor van al monitoreo (Sentry, si está configurado).
 */
import type { Instrumentation } from "next";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./instrumentation-node");
  }
}

export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { reportRequestError } = await import("@/lib/monitoring");
    await reportRequestError(err, { path: request.path, method: request.method, routeType: context.routeType });
  }
};
