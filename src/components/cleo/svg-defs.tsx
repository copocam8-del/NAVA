/**
 * Degradados SVG compartidos (logo y gráfico chico). Van UNA vez en el layout raíz,
 * en un SVG sin tamaño pero visible: si se definieran dentro de cada ícono, el primero
 * que aparece puede estar oculto (display:none, como la barra del celular en escritorio)
 * y entonces ningún otro se pinta.
 */
export function CleoSvgDefs() {
  return (
    <svg aria-hidden width="0" height="0" style={{ position: "absolute", width: 0, height: 0, overflow: "hidden" }}>
      <defs>
        <linearGradient id="cleo-spark-fill" x1="0" y1="0" x2="0" y2="70" gradientUnits="userSpaceOnUse">
          <stop stopColor="#c0ac9b" stopOpacity=".55" />
          <stop offset="1" stopColor="#c0ac9b" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="cleo-spark-line" x1="0" y1="0" x2="150" y2="0" gradientUnits="userSpaceOnUse">
          <stop stopColor="#b39e8f" stopOpacity=".6" />
          <stop offset="1" stopColor="#efe1d6" />
        </linearGradient>
        {/* Relleno del logo: relativo a su caja, sirve para el logo completo y para el emblema */}
        <linearGradient id="cleo-logo-g" x1="0" y1="0" x2="1" y2="1">
          {/* Metálico, medido sobre docs/referencias/logo.jpg: claro arriba a la izquierda (#F6F0EB), una
              franja más oscura en diagonal (el reflejo), otra vez claro y gris cálido abajo (#AD9C8D). */}
          <stop stopColor="#f7f1ec" />
          <stop offset=".36" stopColor="#e7ddd3" />
          <stop offset=".52" stopColor="#bcab9c" />
          <stop offset=".66" stopColor="#e2d7cc" />
          <stop offset="1" stopColor="#ad9c8d" />
        </linearGradient>
        {/* Franjas del poste (esquina del inicio, pantallas-2): cobre oscuro abajo a la izquierda, champagne arriba
            a la derecha. Con marca propia, de sus colores (--decor-*). */}
        <linearGradient id="nava-stripe-g" x1="0" y1="1" x2="1" y2="0">
          <stop style={{ stopColor: "var(--decor-shade, #5e4433)", stopOpacity: 0.2 }} />
          <stop offset=".55" style={{ stopColor: "color-mix(in oklab, var(--decor-light, #e2c9b1) 62%, #3a2a20)", stopOpacity: 0.75 }} />
          <stop offset="1" style={{ stopColor: "var(--decor-light, #e2c9b1)", stopOpacity: 0.9 }} />
        </linearGradient>
      </defs>
    </svg>
  );
}
