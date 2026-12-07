/**
 * Arranque del servidor en Node (Sprint 10 · §7, D13): en producción, si hay algo de desarrollo
 * prendido (pago simulado, Mercado Pago simulado, contraseña del seed, dominio localhost, clave
 * de prueba del captcha) la app NO arranca y lo dice en el log.
 */
import { productionBlockers, productionWarnings } from "@/lib/app-env";
import { initMonitoring } from "@/lib/monitoring";

const blockers = productionBlockers();
if (blockers.length > 0) {
  console.error(`\nNO ARRANCA: la configuración de producción tiene cosas de desarrollo:\n  - ${blockers.join("\n  - ")}\nSacalas de las variables de Render y volvé a desplegar.\n`);
  process.exit(1);
}
for (const w of productionWarnings()) console.warn(`Producción: ${w}`);
await initMonitoring();
