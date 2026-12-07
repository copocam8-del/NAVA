/**
 * Scripts en línea FIJOS de la app (sin datos de nadie). La CSP los permite por su hash
 * (`security-headers.ts`); `security-headers.test.ts` controla que el hash coincida, así que
 * si se cambia el texto hay que actualizar el hash.
 */

/** Bienvenida: marca la sesión y, si ya se vio, la oculta antes de pintar (welcome.tsx). */
export const WELCOME_ONCE_SCRIPT = `try{if(sessionStorage.getItem("cleo-welcome")){document.documentElement.dataset.welcomeSeen="1"}else{sessionStorage.setItem("cleo-welcome","1")}}catch(e){}`;

/** sha256 en base64 de cada script de arriba, para `script-src`. */
export const INLINE_SCRIPT_HASHES = ["sha256-3fIhUWPhvm2tjtftfJhNCeFxJDWdpA2iA3GFUdEOSQA="] as const;
