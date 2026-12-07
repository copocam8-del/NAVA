"use client";

import { useEffect, useRef } from "react";

/**
 * Captcha de Cloudflare Turnstile (Sprint 10 · §4, D1). Casi siempre invisible: no hay que
 * elegir semáforos. Supabase Auth lo exige en todo login, registro y recuperación cuando se
 * activa en su panel; acá solo se muestra el widget y su token viaja en el formulario como
 * `captcha_token`.
 *
 * Sin `NEXT_PUBLIC_TURNSTILE_SITE_KEY` no se muestra nada (captcha apagado).
 * `resetKey`: el token sirve una sola vez, así que cada respuesta del formulario pide uno nuevo.
 */
type Turnstile = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
};
declare global {
  interface Window { turnstile?: Turnstile }
}

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let loading: Promise<void> | null = null;

function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SCRIPT;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => { loading = null; reject(new Error("turnstile")); };
    document.head.appendChild(s);
  });
  return loading;
}

export function Captcha({ resetKey }: { resetKey?: unknown }) {
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);

  useEffect(() => {
    if (!siteKey || !box.current) return;
    let cancelled = false;
    loadScript()
      .then(() => {
        if (cancelled || !box.current || !window.turnstile) return;
        widget.current = window.turnstile.render(box.current, {
          sitekey: siteKey, "response-field-name": "captcha_token", theme: "dark", language: "es", appearance: "interaction-only",
        });
      })
      .catch(() => { /* el servidor responde «recargá la página» si falta el token */ });
    return () => {
      cancelled = true;
      if (widget.current && window.turnstile) window.turnstile.remove(widget.current);
      widget.current = null;
    };
  }, [siteKey]);

  useEffect(() => {
    if (resetKey !== undefined && widget.current && window.turnstile) window.turnstile.reset(widget.current);
  }, [resetKey]);

  if (!siteKey) return null;
  return <div ref={box} className="min-h-0 empty:hidden" />;
}
