"use client";

import { useState } from "react";
import { WELCOME_ONCE_SCRIPT } from "@/lib/inline-scripts";

/**
 * Bienvenida (docs/referencias/pantallas-2.jpg): el logo sobre una foto oscura que se funde en negro
 * (`photo`: la foto de portada de la barbería, ver welcomeCover; sin foto, negro liso). La foto y el
 * degradé que la oscurece detrás del logo son decoración (`data-decor="foto"`): el logo o el nombre
 * encima tiene que tener contraste de 4,5:1 (scripts/decor-check.mjs). Dura menos de 2 segundos, se ve una sola vez por sesión del
 * navegador y se saltea tocando en cualquier lado. Se va sola aunque no cargue el
 * JavaScript (animación CSS) y no aparece con "reducir movimiento".
 *
 * El script es un texto FIJO (no lleva datos de la barbería): marca la sesión y, si ya se
 * vio, la oculta antes de pintar.
 */
const ONCE = WELCOME_ONCE_SCRIPT; // la CSP lo permite por su hash (inline-scripts.ts)

export function WelcomeSplash({ children, photo }: { children: React.ReactNode; photo: string | null }) {
  const [gone, setGone] = useState(false);
  if (gone) return null;
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: ONCE }} />
      <div
        className="cleo-welcome"
        role="presentation"
        onClick={() => setGone(true)}
        onAnimationEnd={(e) => {
          if (e.animationName === "cleo-welcome-out") setGone(true);
        }}
      >
        {photo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img data-decor="foto" src={photo} alt="" aria-hidden className="cleo-welcome-photo" />
        )}
        <div className="cleo-welcome-logo">
          {photo && <div data-decor="foto" aria-hidden className="cleo-welcome-scrim" />}
          {children}
        </div>
      </div>
    </>
  );
}
