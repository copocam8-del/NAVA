/**
 * Versiones de los textos legales (Sprint 10 · §9). Si cambia un texto, se cambia su versión: la
 * app vuelve a pedir la aceptación (términos y privacidad) y los consentimientos nuevos quedan con
 * la versión nueva. Los textos son un BORRADOR para que los revise un abogado.
 */
export const LEGAL_VERSION = "2026-11-18";
export const LEGAL_UPDATED = "18 de noviembre de 2026";
export const HEALTH_CONSENT_VERSION = "salud-2026-11-18";

/** Texto del consentimiento para datos de salud (lo que acepta el cliente). */
export function healthConsentText(studioName: string): string {
  return `Autorizo a ${studioName} a guardar mis alergias o condiciones de salud para cuidarme durante los servicios. ` +
    "Solo las ve el equipo de la barbería. Puedo retirar esta autorización cuando quiera y se borran.";
}

/** Dirección de una página legal en el sitio de NAVA (dominio raíz). */
export function legalUrl(rootDomain: string, page: "privacidad" | "terminos" | "terminos-estudios"): string {
  const proto = /^localhost(:\d+)?$/.test(rootDomain) ? "http" : "https";
  return `${proto}://${rootDomain}/${page}`;
}
