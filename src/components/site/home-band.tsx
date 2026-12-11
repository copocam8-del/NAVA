/**
 * Franja de decoración del inicio (`pantallas-2`): la foto del cliente fundida en negro y las franjas del poste
 * en las esquinas. Va SIN texto encima (las franjas nunca pasan por debajo de un texto). Las franjas tienen
 * tamaño fijo y van pegadas a cada borde: en pantallas anchas no se estiran.
 */
export function HomeBand() {
  return (
    <div aria-hidden className="relative -mx-[1.875rem] h-[16.5rem] overflow-hidden">
      <svg data-decor viewBox="0 0 128 214" className="absolute bottom-[3.125rem] left-0 h-[13.375rem] w-[8rem]">
        <path d="M0 196 L128 92 L128 112 L0 214Z" fill="url(#nava-stripe-g)" opacity=".55" />
        <path d="M0 160 L104 76 L104 90 L0 174Z" fill="url(#nava-stripe-g)" opacity=".35" />
      </svg>
      <svg data-decor viewBox="262 100 113 114" className="absolute right-0 bottom-[3.125rem] h-[7.125rem] w-[7.0625rem]">
        <path d="M262 214 L375 100 L375 122 L284 214Z" fill="url(#nava-stripe-g)" />
        <path d="M300 214 L375 139 L375 158 L319 214Z" fill="url(#nava-stripe-g)" opacity=".7" />
      </svg>
      {/* eslint-disable-next-line @next/next/no-img-element -- foto fija de public/, sin optimizador */}
      <img data-decor="foto" src="/fondos/inicio.webp" alt="" className="nava-home-photo" />
    </div>
  );
}
