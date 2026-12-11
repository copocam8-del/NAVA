"use client";

import { useActionState, useEffect, useState } from "react";
import { ImageFileInput } from "@/components/form/image-file-input";
import { BrandLarge, CleoLogo, CleoMark } from "@/components/cleo/brand";
import { FormMessage, SubmitButton } from "@/components/form/form";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { type Brand, type BrandShow, brandCssVars, brandShows, checkBrand, NAVA_COVER, THEME } from "@/lib/brand";
import { saveBrandAction, type BrandState } from "./actions";

type ColorKey = "primary" | "accent" | "background";

const FIELDS: { key: ColorKey; label: string; hint: string; fallback: string }[] = [
  { key: "primary", label: "Color principal", hint: "Botones y elementos destacados.", fallback: THEME.primary },
  { key: "accent", label: "Color de acento", hint: "Detalles decorativos (líneas, íconos). No se usa para textos.", fallback: THEME.gold },
  { key: "background", label: "Fondo", hint: "Fondo del sitio y del panel. Tiene que ser oscuro (el texto es claro).", fallback: THEME.background },
];

export function BrandForm({
  initial,
  logoUrl,
  iconUrl,
  coverUrl,
  studioName,
}: {
  initial: Brand;
  logoUrl: string | null;
  iconUrl: string | null;
  coverUrl: string | null;
  studioName: string;
}) {
  const [state, action] = useActionState<BrandState, FormData>(saveBrandAction, undefined);
  const [colors, setColors] = useState<Record<ColorKey, string | null>>({
    primary: initial.primary ?? null,
    accent: initial.accent ?? null,
    background: initial.background ?? null,
  });

  const [enabled, setEnabled] = useState(initial.enabled === true);
  const [show, setShow] = useState<BrandShow>(brandShows(initial));
  const logo = usePicked(logoUrl);
  const icon = usePicked(iconUrl);
  const cover = usePicked(coverUrl);
  // «Logo» necesita un logo: el que está (si no lo quitan) o el que eligieron recién.
  const missingLogo = show === "logo" && !logo.src;
  const draft: Brand = { ...(Object.fromEntries(Object.entries(colors).filter(([, v]) => v)) as Brand), enabled: true };
  const issues = checkBrand(draft);
  const preview = brandCssVars(draft) as React.CSSProperties;

  return (
    <form action={action} className="flex flex-col gap-6">
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-2 text-[1.05rem] font-normal text-card-foreground">Marca que se ve</legend>
        <label className="flex min-h-11 items-start gap-3 text-sm text-foreground">
          <input type="checkbox" name="enabled" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="mt-0.5 size-5 accent-[#d0bdad]" />
          <span>
            Usar la marca propia de {studioName}
            <span className="block text-foreground/80">
              Apagado: el sitio y el panel se ven con la marca NAVA. Prendido: se ven tu logo o tu nombre (lo que elijas en
              «Qué se muestra») y los colores de tu barbería, con el logo de NAVA chiquito.
            </span>
          </span>
        </label>
      </fieldset>
      <fieldset className="flex min-w-0 flex-col gap-5">
        <legend className="mb-2 text-[1.05rem] font-normal text-card-foreground">Colores</legend>
        {FIELDS.map((f) => {
          const value = colors[f.key];
          const issue = issues.find((i) => i.field === f.key);
          return (
            <div key={f.key} className="flex flex-col gap-2">
              <Label htmlFor={f.key}>{f.label}</Label>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  id={f.key}
                  type="color"
                  value={value ?? f.fallback}
                  onChange={(e) => setColors((c) => ({ ...c, [f.key]: e.target.value }))}
                  aria-describedby={`${f.key}-hint`}
                  aria-invalid={issue ? true : undefined}
                  className="h-11 w-16 cursor-pointer rounded-xl border border-input/80 bg-[#121110]/80 p-1"
                />
                <span className="font-mono text-sm text-card-foreground">{value ?? "predeterminado"}</span>
                {value && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-9"
                    onClick={() => setColors((c) => ({ ...c, [f.key]: null }))}
                  >
                    Usar el predeterminado
                  </Button>
                )}
                <input type="hidden" name={f.key} value={value ?? ""} />
              </div>
              <p id={`${f.key}-hint`} className="text-sm text-muted-foreground">
                {f.hint}
              </p>
              {issue && (
                <p role="alert" className="text-sm text-destructive">
                  {issue.message}
                </p>
              )}
            </div>
          );
        })}
      </fieldset>

      <section aria-label="Vista previa" style={enabled ? preview : undefined} className="flex flex-col gap-3 rounded-[1.1rem] border border-border bg-background p-5 text-foreground">
        <span className="text-sm text-muted-foreground">Vista previa</span>
        {enabled ? (
          <BrandLarge brand={{ name: studioName, ownBrand: true, logoSrc: show === "logo" ? logo.src : null }} />
        ) : (
          <CleoLogo className="h-auto w-[12rem] self-start" />
        )}
        <p className="text-muted-foreground">Así se ven los textos sobre tu fondo.</p>
        <span className="champagne inline-flex h-11 w-fit items-center rounded-full px-5 font-medium">
          Reservar turno
        </span>
        <div className="mt-2 flex items-center gap-4">
          <AppIconPreview src={enabled ? icon.src : null} background={enabled && !issues.length ? (colors.background ?? THEME.background) : THEME.background} />
          <p className="text-sm text-muted-foreground">
            {!enabled
              ? "Ícono de la app en el celular: el de NAVA (la marca propia está apagada)."
              : icon.src
                ? "Ícono de la app en el celular."
                : "Ícono de la app en el celular: el de NAVA (no cargaste uno)."}
          </p>
        </div>
      </section>

      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-2 text-[1.05rem] font-normal text-card-foreground">Qué se muestra</legend>
        <p className="text-sm text-muted-foreground">Con la marca propia se ve tu logo o el nombre de la barbería en letra grande, no los dos.</p>
        <div className="flex flex-wrap gap-3">
          {(["logo", "name"] as const).map((v) => (
            <label key={v} className="flex min-h-11 items-center gap-2 rounded-xl border border-input/80 px-4 text-sm text-foreground has-[:checked]:border-primary">
              <input type="radio" name="show" value={v} checked={show === v} onChange={() => setShow(v)} className="size-4 accent-[#d0bdad]" />
              {v === "logo" ? "Logo" : "Nombre"}
            </label>
          ))}
        </div>
        {missingLogo && (
          <p role="alert" className="text-sm text-destructive">
            Para mostrar el logo, primero subí uno (abajo, en «Logo») o elegí «Nombre».
          </p>
        )}
      </fieldset>

      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend className="mb-2 text-[1.05rem] font-normal text-card-foreground">Logo</legend>
        {logoUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={logoUrl} alt={`Logo actual de ${studioName}`} className="h-16 w-auto max-w-[220px] object-contain" />
        )}
        <Label htmlFor="logo">{logoUrl ? "Reemplazar logo" : "Subir logo"}</Label>
        <ImageFileInput
          id="logo"
          name="logo"
          keepAlpha
          onPicked={logo.pick}
          aria-describedby="logo-hint"
          className="w-full min-w-0 text-sm text-card-foreground file:mr-3 file:h-11 file:rounded-lg file:border file:border-input file:bg-secondary file:px-4 file:text-secondary-foreground"
        />
        <p id="logo-hint" className="text-sm text-muted-foreground">
          PNG, JPG o WebP de hasta 10 MB (lo achicamos solo). Mejor con fondo transparente.
        </p>
        {logoUrl && (
          <label className="flex items-center gap-2 text-sm text-card-foreground">
            <input type="checkbox" name="remove_logo" checked={logo.removed} onChange={(e) => logo.setRemoved(e.target.checked)} className="size-4" />
            Quitar el logo
          </label>
        )}
      </fieldset>

      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend className="mb-2 text-[1.05rem] font-normal text-card-foreground">Ícono de la app (cuando la instalan en el celular)</legend>
        <Label htmlFor="icon">{iconUrl ? "Reemplazar ícono" : "Subir ícono"}</Label>
        <ImageFileInput
          id="icon"
          name="icon"
          keepAlpha
          onPicked={icon.pick}
          aria-describedby="icon-hint"
          className="w-full min-w-0 text-sm text-card-foreground file:mr-3 file:h-11 file:rounded-lg file:border file:border-input file:bg-secondary file:px-4 file:text-secondary-foreground"
        />
        <p id="icon-hint" className="text-sm text-muted-foreground">
          Imagen cuadrada, mejor de 512 × 512 px (PNG, JPG o WebP). Es el ícono que queda en el celular al instalar tu sitio o
          el panel. Sin ícono, va el de NAVA. Lo ves en la vista previa.
        </p>
        {iconUrl && (
          <label className="flex items-center gap-2 text-sm text-card-foreground">
            <input type="checkbox" name="remove_icon" checked={icon.removed} onChange={(e) => icon.setRemoved(e.target.checked)} className="size-4" />
            Quitar el ícono
          </label>
        )}
      </fieldset>

      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend className="mb-2 text-[1.05rem] font-normal text-card-foreground">Foto de portada (bienvenida)</legend>
        <div className="flex items-start gap-4">
          {/* Miniatura con la misma forma que la pantalla del celular */}
          <div className="relative aspect-[9/19.5] w-24 shrink-0 overflow-hidden rounded-xl border border-border bg-[#0b0b0a]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={(enabled && cover.src) || NAVA_COVER}
              alt={enabled && cover.src ? "Vista previa de tu foto de portada" : "Foto de portada de NAVA: un poste de barbería"}
              className="absolute inset-0 size-full object-cover object-right"
            />
          </div>
          <p className="text-sm text-muted-foreground">
            {!enabled
              ? "Es la foto de fondo de la bienvenida del sitio. Ahora va la de NAVA (la marca propia está apagada)."
              : cover.src
                ? "Es la foto de fondo de la bienvenida del sitio, detrás de tu logo o tu nombre."
                : "Es la foto de fondo de la bienvenida del sitio. Sin foto propia, va la de NAVA (un poste de barbería)."}
          </p>
        </div>
        <Label htmlFor="cover">{coverUrl ? "Reemplazar foto de portada" : "Subir foto de portada"}</Label>
        <ImageFileInput
          id="cover"
          name="cover"
          onPicked={cover.pick}
          aria-describedby="cover-hint"
          className="w-full min-w-0 text-sm text-card-foreground file:mr-3 file:h-11 file:rounded-lg file:border file:border-input file:bg-secondary file:px-4 file:text-secondary-foreground"
        />
        <p id="cover-hint" className="text-sm text-muted-foreground">
          Foto vertical y oscura, mejor con lo importante a la derecha (PNG, JPG o WebP de hasta 10 MB; la achicamos sola). La
          oscurecemos en el medio para que el logo o el nombre se lean bien.
        </p>
        {coverUrl && (
          <label className="flex items-center gap-2 text-sm text-card-foreground">
            <input type="checkbox" name="remove_cover" checked={cover.removed} onChange={(e) => cover.setRemoved(e.target.checked)} className="size-4" />
            Quitar la foto de portada (vuelve la de NAVA)
          </label>
        )}
      </fieldset>

      <FormMessage state={state} />
      <SubmitButton pendingText="Guardando…" disabled={missingLogo}>Guardar marca</SubmitButton>
    </form>
  );
}

/** Imagen guardada + la que eligieron recién (vista previa con una URL local) + «Quitar». */
function usePicked(saved: string | null) {
  const [picked, setPicked] = useState<string | null>(null);
  const [removed, setRemoved] = useState(false);
  useEffect(() => () => { if (picked) URL.revokeObjectURL(picked); }, [picked]);
  return {
    src: picked ?? (removed ? null : saved),
    removed,
    setRemoved,
    pick: (f: File | null) => setPicked(f ? URL.createObjectURL(f) : null),
  };
}

/** Cómo queda el ícono en el celular: cuadrado con esquinas redondeadas (como squareAppIcon). */
function AppIconPreview({ src, background }: { src: string | null; background: string }) {
  const [square, setSquare] = useState(true);
  return (
    <div
      data-app-icon-preview
      className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-[22%] shadow-[0_4px_14px_rgb(0_0_0/0.45)] ring-1 ring-white/10"
      style={{ background }}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt="Vista previa del ícono de la app"
          onLoad={(e) => setSquare(Math.abs(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight - 1) < 0.02)}
          className={square ? "size-full object-cover" : "size-[80%] object-contain"}
        />
      ) : (
        <CleoMark icon className="h-auto w-[62%]" />
      )}
    </div>
  );
}
