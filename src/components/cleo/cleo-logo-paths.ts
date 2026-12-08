// Logo de NAVA redibujado a partir de docs/referencias/logo.jpg: cada letra es un polígono con las
// esquinas medidas sobre la captura (contorno por brillo + simplificación), con las A y la V
// simétricas y los bordes de la diagonal de la N paralelos. Unidades: píxeles de la captura
// (alto de las mayúsculas ≈ 92). Los nombres de las constantes son los heredados de Cleo.

const N = "M 0 0 L 101 57 L 101 5 L 125 5 L 125 97 L 24.5 40.2 L 24.5 94 L 0 94 Z";
// Las A no tienen barra: son Λ con la punta apenas más alta que las otras letras.
const A1 = "M 208 2 L 283 94 L 253 94 L 208 37 L 163 94 L 133 94 Z";
const V = "M 258 5 L 288.5 5 L 332.5 64 L 376.5 5 L 407 5 L 332.5 99 Z";
const A2 = "M 451.5 2 L 526.5 94 L 496.5 94 L 451.5 37 L 406.5 94 L 376.5 94 Z";

/** Las cuatro letras por separado: cada una lleva su propio degradé con el reflejo diagonal. */
export const CLEO_LOGO_LETTERS = [N, A1, V, A2] as const;
/** Logo completo: «NAVA», en un solo trazo. */
export const CLEO_LOGO_D = CLEO_LOGO_LETTERS.join(" ");
export const CLEO_LOGO_VIEWBOX = "0 0 526.5 99";

/** Solo la N, para lugares chicos. */
export const CLEO_MARK_D = N;
export const CLEO_MARK_VIEWBOX = "0 0 125 97";
