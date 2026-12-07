import { cn } from "cn";

/*
 * Seda de las referencias (docs/diseno/ref-*.png): cintas oscuras con bordes de brillo
 * champagne y medias lunas claras. SVG propio, decorativo (aria-hidden), detrás del
 * contenido. Los ids de los degradados llevan prefijo para no chocar entre sí.
 */

/*
 * Colores: los de Cleo, salvo que el estudio tenga marca propia (brandCssVars define las
 * --decor-*; sin marca propia no existen y se usa el color de Cleo de cada lugar). Van en `style`
 * (no en atributos) porque las variables CSS no valen en los atributos de presentación de SVG.
 */
const EDGE = "var(--decor-edge, #f1dfd3)"; // brillo del borde
const LIGHT = "var(--decor-light, #d9bfae)"; // champagne claro
const mid = (cleo: string) => `var(--decor-mid, ${cleo})`; // tonos medios
const shade = (cleo: string) => `var(--decor-shade, ${cleo})`; // tonos oscuros con color

/** Estrella de cuatro puntas (las de las referencias). */
export function Sparkle({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg data-decor viewBox="0 0 40 40" aria-hidden className={className} style={style} fill="none">
      <path d="M20 0c1.3 11.6 6.8 17.6 20 20-13.2 2.4-18.7 8.4-20 20-1.3-11.6-6.8-17.6-20-20C13.2 17.6 18.7 11.6 20 0Z" fill="url(#cleo-spk)" />
    </svg>
  );
}

/** Seda de arriba a la derecha del inicio de la clienta (celular). */
export function SilkHero({ className }: { className?: string }) {
  return (
    <svg data-decor viewBox="0 0 426 300" aria-hidden
      className={cn("pointer-events-none absolute top-0 right-0 h-[300px] w-[426px] max-w-none", className)} fill="none">
      <defs>
        {/* Cara satinada de la cinta: el degradé corre de borde a borde (perpendicular) */}
        <linearGradient id="h-face" x1="318" y1="52" x2="262" y2="128" gradientUnits="userSpaceOnUse">
          <stop stopColor="#1a1514" />
          <stop offset=".3" style={{ stopColor: shade("#4d3f39") }} />
          <stop offset=".55" style={{ stopColor: mid("#a58c7e") }} />
          <stop offset=".72" style={{ stopColor: shade("#5c4b44") }} />
          <stop offset="1" stopColor="#171212" />
        </linearGradient>
        <linearGradient id="h-back" x1="330" y1="0" x2="426" y2="120" gradientUnits="userSpaceOnUse">
          <stop stopColor="#1c1615" />
          <stop offset="1" stopColor="#0f0c0c" />
        </linearGradient>
        <linearGradient id="h-moon" x1="335" y1="170" x2="400" y2="290" gradientUnits="userSpaceOnUse">
          <stop style={{ stopColor: EDGE }} />
          <stop offset=".16" style={{ stopColor: LIGHT }} />
          <stop offset=".42" style={{ stopColor: mid("#8b7366") }} />
          <stop offset=".75" stopColor="#2e2522" />
          <stop offset="1" stopColor="#120e0e" />
        </linearGradient>
        <radialGradient id="h-glow" cx="380" cy="110" r="190" gradientUnits="userSpaceOnUse">
          <stop style={{ stopColor: "var(--decor-light, #c9ab98)" }} stopOpacity=".14" />
          <stop offset="1" style={{ stopColor: "var(--decor-light, #c9ab98)" }} stopOpacity="0" />
        </radialGradient>
        <filter id="h-blur" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="3" /></filter>
      </defs>
      <rect x="160" y="0" width="266" height="300" fill="url(#h-glow)" />
      {/* Parte de atrás de la cinta (oscura) */}
      <path d="M298 0C306 44 344 82 426 104V0H298Z" fill="url(#h-back)" />
      {/* Cinta: cara iluminada entre dos bordes brillantes */}
      <path d="M238 0C244 72 290 140 426 178V104C344 82 306 44 298 0H238Z" fill="url(#h-face)" />
      <path d="M238 0C244 72 290 140 426 178" style={{ stroke: EDGE }} strokeOpacity=".35" strokeWidth="7" filter="url(#h-blur)" />
      <path d="M238 0C244 72 290 140 426 178" style={{ stroke: EDGE }} strokeWidth="1.5" />
      <path d="M298 0C306 44 344 82 426 104" style={{ stroke: LIGHT }} strokeOpacity=".8" strokeWidth="1.1" />
      {/* Media luna clara de abajo a la derecha */}
      <path d="M300 300C306 238 348 190 426 168V300H300Z" fill="url(#h-moon)" />
      <path d="M300 300C306 238 348 190 426 168" style={{ stroke: EDGE }} strokeOpacity=".45" strokeWidth="7" filter="url(#h-blur)" />
      <path d="M300 300C306 238 348 190 426 168" style={{ stroke: EDGE }} strokeWidth="1.3" />
    </svg>
  );
}

/**
 * Seda del encabezado de las pantallas de la clienta, del login y de cleosuite.com.ar.
 * La decoración nunca pasa por debajo de un texto (CLAUDE.md, Diseño): debajo de lg la seda se
 * corre a la derecha y queda recortada a la esquina de arriba (la cinta arranca a ~88 px del borde
 * derecho y no baja de 5,5 rem); el contenido de esa franja reserva ese lugar (marca con
 * `max-w-[calc(100%-5.6rem)]` si va a la izquierda o `max-w-[calc(100vw-13.5rem)]` si va
 * centrada). Desde lg el contenido es angosto y centrado, y la seda se ve completa.
 */
export function SilkCorner({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn(
      "pointer-events-none absolute inset-x-0 top-0 -z-10 h-[5.5rem] overflow-hidden [mask-image:linear-gradient(to_bottom,black_70%,transparent)]",
      "lg:h-[300px] lg:[mask-image:linear-gradient(to_bottom,black_72%,transparent)]",
      className,
    )}>
      <SilkHero className="translate-x-[100px] lg:translate-x-0" />
    </div>
  );
}

/**
 * Media luna chica de abajo a la derecha del menú lateral: va en la esquina, a la derecha del
 * texto de «Cerrar sesión» (el menú con ítems no lleva seda en el medio: pasaría debajo de ellos).
 */
export function SidebarMoon() {
  return (
    <svg data-decor viewBox="0 0 44 90" aria-hidden className="pointer-events-none absolute right-0 bottom-0 h-[90px] w-[44px]" fill="none">
      <defs>
        <linearGradient id="sm-moon" x1="44" y1="10" x2="8" y2="90" gradientUnits="userSpaceOnUse">
          <stop style={{ stopColor: EDGE }} />
          <stop offset=".15" style={{ stopColor: LIGHT }} />
          <stop offset=".5" style={{ stopColor: mid("#6e5a50") }} />
          <stop offset="1" stopColor="#1d1715" />
        </linearGradient>
      </defs>
      <path d="M6 90C12 52 26 26 44 10V90H6Z" fill="url(#sm-moon)" />
      <path d="M6 90C12 52 26 26 44 10" style={{ stroke: EDGE }} strokeWidth="1.2" />
    </svg>
  );
}

/** Esquina de seda de arriba a la izquierda del menú lateral (tamaño fijo: no se estira). */
export function SidebarCorner() {
  return (
    <svg data-decor viewBox="0 0 64 96" aria-hidden className="pointer-events-none absolute top-0 left-0 h-[72px] w-[48px]" fill="none">
      <defs>
        <linearGradient id="sc-top" x1="0" y1="0" x2="64" y2="96" gradientUnits="userSpaceOnUse">
          <stop style={{ stopColor: mid("#b59a8b") }} stopOpacity=".75" />
          <stop offset=".45" style={{ stopColor: shade("#5a4840") }} stopOpacity=".5" />
          <stop offset="1" stopColor="#1c1614" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d="M0 0H64C42 26 22 58 0 96V0Z" fill="url(#sc-top)" />
      <path d="M64 0C42 26 22 58 0 96" style={{ stroke: EDGE }} strokeOpacity=".8" strokeWidth="1.2" />
    </svg>
  );
}

/** Seda del costado (arriba a la izquierda, en el medio y abajo): login y cleosuite.com.ar, abajo a la izquierda. */
export function SilkSidebar() {
  return (
    <svg data-decor viewBox="0 0 236 1024" preserveAspectRatio="none" aria-hidden
      className="pointer-events-none absolute inset-0 h-full w-full" fill="none">
      <defs>
        <linearGradient id="s-top" x1="0" y1="0" x2="110" y2="160" gradientUnits="userSpaceOnUse">
          <stop style={{ stopColor: mid("#b59a8b") }} stopOpacity=".75" />
          <stop offset=".35" style={{ stopColor: shade("#5a4840") }} stopOpacity=".55" />
          <stop offset="1" stopColor="#1c1614" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="s-mid" x1="120" y1="640" x2="120" y2="860" gradientUnits="userSpaceOnUse">
          <stop style={{ stopColor: shade("#4a3b35") }} stopOpacity=".9" />
          <stop offset="1" stopColor="#1a1412" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="s-bot" x1="236" y1="850" x2="90" y2="1024" gradientUnits="userSpaceOnUse">
          <stop style={{ stopColor: EDGE }} />
          <stop offset=".12" style={{ stopColor: LIGHT }} />
          <stop offset=".45" style={{ stopColor: mid("#6e5a50") }} />
          <stop offset="1" stopColor="#1d1715" />
        </linearGradient>
        <linearGradient id="s-lens" x1="236" y1="300" x2="150" y2="440" gradientUnits="userSpaceOnUse">
          <stop stopColor="#3a2e2a" stopOpacity=".9" />
          <stop offset="1" stopColor="#1a1412" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d="M0 0H64C42 26 22 58 0 96V0Z" fill="url(#s-top)" />
      <path d="M64 0C42 26 22 58 0 96" style={{ stroke: EDGE }} strokeOpacity=".8" strokeWidth="1.2" />
      <path d="M236 290C190 330 172 390 236 440Z" fill="url(#s-lens)" />
      <path d="M0 785C70 760 160 730 236 690V860H0Z" fill="url(#s-mid)" />
      <path d="M0 785C70 760 160 730 236 690" style={{ stroke: EDGE }} strokeOpacity=".7" strokeWidth="1.3" />
      <path d="M96 1024C124 950 174 892 236 850V1024H96Z" fill="url(#s-bot)" />
      <path d="M96 1024C124 950 174 892 236 850" style={{ stroke: EDGE }} strokeWidth="1.3" />
      <path d="M0 920C40 930 70 960 84 1024" style={{ stroke: LIGHT }} strokeOpacity=".35" strokeWidth="1" />
    </svg>
  );
}

/** Cinta brillante de arriba del panel (área principal; recortada a la barra superior). */
export function SilkPanelTop({ className }: { className?: string }) {
  return (
    <svg data-decor viewBox="0 0 1300 300" preserveAspectRatio="xMaxYMin slice" aria-hidden
      className={cn("pointer-events-none absolute top-0 right-0 h-[300px] w-full", className)} fill="none">
      <defs>
        <linearGradient id="p-face" x1="700" y1="70" x2="790" y2="160" gradientUnits="userSpaceOnUse">
          <stop stopColor="#1a1514" />
          <stop offset=".3" style={{ stopColor: shade("#4a3c36") }} />
          <stop offset=".55" style={{ stopColor: mid("#9d8577") }} />
          <stop offset=".75" style={{ stopColor: shade("#4a3c36") }} />
          <stop offset="1" stopColor="#120e0e" />
        </linearGradient>
        <linearGradient id="p-fade" x1="420" y1="0" x2="900" y2="0" gradientUnits="userSpaceOnUse">
          <stop stopColor="#fff" stopOpacity="0" />
          <stop offset=".45" stopColor="#fff" stopOpacity=".9" />
          <stop offset="1" stopColor="#fff" />
        </linearGradient>
        <mask id="p-mask"><rect width="1300" height="300" fill="url(#p-fade)" /></mask>
        <filter id="p-blur" x="-10%" y="-30%" width="120%" height="160%"><feGaussianBlur stdDeviation="3.5" /></filter>
      </defs>
      <g mask="url(#p-mask)">
        <path d="M760 0C730 110 620 180 380 214C640 236 830 150 960 0H760Z" fill="url(#p-face)" />
        <path d="M760 0C730 110 620 180 380 214" style={{ stroke: EDGE }} strokeOpacity=".35" strokeWidth="8" filter="url(#p-blur)" />
        <path d="M760 0C730 110 620 180 380 214" style={{ stroke: EDGE }} strokeWidth="1.5" />
        <path d="M960 0C830 150 640 236 380 214" style={{ stroke: LIGHT }} strokeOpacity=".6" strokeWidth="1.1" />
      </g>
    </svg>
  );
}

/** Reflejos de seda dentro de una tile o tarjeta (esquinas). */
export function TileSheen({ variant = 0 }: { variant?: 0 | 1 | 2 | 3 }) {
  const id = `ts${variant}`;
  return (
    <svg data-decor viewBox="0 0 184 132" preserveAspectRatio="none" aria-hidden
      className="pointer-events-none absolute inset-0 h-full w-full" fill="none">
      <defs>
        <linearGradient id={`${id}a`} x1="0" y1="0" x2="40" y2="40" gradientUnits="userSpaceOnUse">
          <stop style={{ stopColor: LIGHT }} stopOpacity=".85" />
          <stop offset=".5" style={{ stopColor: mid("#7d685d") }} stopOpacity=".35" />
          <stop offset="1" style={{ stopColor: mid("#7d685d") }} stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${id}b`} x1="184" y1="132" x2="120" y2="70" gradientUnits="userSpaceOnUse">
          <stop style={{ stopColor: EDGE }} stopOpacity=".9" />
          <stop offset=".2" style={{ stopColor: mid("#9a8174") }} stopOpacity=".6" />
          <stop offset=".6" stopColor="#3a2e2a" stopOpacity=".5" />
          <stop offset="1" stopColor="#2a211f" stopOpacity="0" />
        </linearGradient>
      </defs>
      {variant !== 0 && <path d="M0 26C10 14 24 4 38 0H0Z" fill={`url(#${id}a)`} />}
      {variant === 0 && (
        <>
          <path d="M146 132C150 108 164 92 184 86V132Z" fill="#100c0c" opacity=".85" />
          <path d="M146 132C150 108 164 92 184 86" style={{ stroke: EDGE }} strokeOpacity=".75" strokeWidth=".9" />
          <path d="M164 132C168 118 174 110 184 106" style={{ stroke: LIGHT }} strokeOpacity=".4" strokeWidth=".8" />
        </>
      )}
      {(variant === 1 || variant === 3) && (
        <path d="M150 132C160 112 172 102 184 98V132Z" fill={`url(#${id}b)`} />
      )}
      {variant === 2 && (
        <path d="M160 132C168 118 176 110 184 106V132Z" fill={`url(#${id}b)`} />
      )}
    </svg>
  );
}

/** Seda brillante para el costado derecho de una tarjeta ancha (como "Todo en un solo lugar"). */
export function BannerSilk() {
  return (
    <svg data-decor viewBox="0 0 400 140" preserveAspectRatio="xMaxYMid slice" aria-hidden
      className="pointer-events-none absolute inset-y-0 right-0 h-full w-[42%]" fill="none">
      <defs>
        <linearGradient id="bn-face" x1="250" y1="40" x2="290" y2="120" gradientUnits="userSpaceOnUse">
          <stop style={{ stopColor: EDGE }} />
          <stop offset=".18" style={{ stopColor: LIGHT }} />
          <stop offset=".5" style={{ stopColor: mid("#7b655a") }} />
          <stop offset="1" stopColor="#1a1414" />
        </linearGradient>
        <linearGradient id="bn-fade" x1="120" y1="0" x2="260" y2="0" gradientUnits="userSpaceOnUse">
          <stop stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#fff" />
        </linearGradient>
        <mask id="bn-mask"><rect width="400" height="140" fill="url(#bn-fade)" /></mask>
      </defs>
      <g mask="url(#bn-mask)">
        <path d="M120 140C190 128 214 84 282 58C330 40 368 22 400 6V140H120Z" fill="url(#bn-face)" />
        <path d="M120 140C190 128 214 84 282 58C330 40 368 22 400 6" style={{ stroke: EDGE }} strokeWidth="1.3" />
        <path d="M250 140C300 116 344 96 400 80V140H250Z" fill="#110d0d" opacity=".92" />
        <path d="M250 140C300 116 344 96 400 80" style={{ stroke: LIGHT }} strokeOpacity=".7" strokeWidth="1" />
      </g>
    </svg>
  );
}
