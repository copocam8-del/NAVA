"use client";

import { useActionState, useState } from "react";
import { ImageFileInput } from "@/components/form/image-file-input";
import { FormMessage, SubmitButton } from "@/components/form/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { addProductPhotoAction, adjustStockAction, type ShopFormState } from "./actions";

const KINDS = [
  { key: "restock", label: "Sumar mercadería", qty: "¿Cuántas entraron?" },
  { key: "count", label: "Conteo", qty: "¿Cuántas contaste?" },
  { key: "internal_use", label: "Uso interno", qty: "¿Cuántas usaron?" },
  { key: "loss", label: "Pérdida", qty: "¿Cuántas se perdieron?" },
] as const;

/** Mover el stock de una opción (mercadería, conteo, uso interno o pérdida). */
export function StockForm({ variantId, label }: { variantId: string; label: string }) {
  const [state, action] = useActionState<ShopFormState, FormData>(adjustStockAction, undefined);
  const [kind, setKind] = useState<(typeof KINDS)[number]["key"]>("restock");
  const k = KINDS.find((x) => x.key === kind)!;
  const idBase = `stock-${variantId}`;
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="variant_id" value={variantId} />
      <input type="hidden" name="kind" value={kind} />
      <div role="group" aria-label={`Movimiento de stock de ${label}`} className="flex flex-wrap gap-2">
        {KINDS.map((x) => (
          <button key={x.key} type="button" aria-pressed={kind === x.key} onClick={() => setKind(x.key)}
            className={kind === x.key ? "champagne h-10 rounded-full px-4 text-sm font-medium" : "h-10 rounded-full border border-[#4a3f3c] bg-[#1a1516]/85 px-4 text-sm text-foreground"}>
            {x.label}
          </button>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr_auto] sm:items-end">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${idBase}-q`}>{k.qty}</Label>
          <Input id={`${idBase}-q`} name="quantity" type="number" inputMode="numeric" min={0} max={100000} required className="h-11 text-base" />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${idBase}-r`}>{kind === "restock" ? "Nota (opcional)" : "Motivo"}</Label>
          <Input id={`${idBase}-r`} name="reason" maxLength={200} required={kind !== "restock"} className="h-11 text-base"
            placeholder={kind === "internal_use" ? "Por ejemplo: usado en un tratamiento" : kind === "loss" ? "Por ejemplo: se rompió" : ""} />
        </div>
        <div className="sm:w-36"><SubmitButton pendingText="Guardando…">Guardar</SubmitButton></div>
      </div>
      <FormMessage state={state} />
    </form>
  );
}

/** Sumar una foto (de a una: cada envío tiene un tope de tamaño). */
export function AddPhotoForm({ productId, disabled }: { productId: string; disabled: boolean }) {
  const [state, action] = useActionState<ShopFormState, FormData>(addProductPhotoAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="id" value={productId} />
      <Label htmlFor="photo">Agregar una foto</Label>
      <ImageFileInput id="photo" name="photo" disabled={disabled} required
        className="text-sm text-card-foreground file:mr-3 file:h-11 file:rounded-lg file:border file:border-input file:bg-secondary file:px-4 file:text-secondary-foreground" />
      <p className="text-sm text-muted-foreground">{disabled ? "Ya tiene 8 fotos: quitá una para agregar otra." : "PNG, JPG o WebP de hasta 10 MB (la achicamos sola). Hasta 8 fotos."}</p>
      {!disabled && <div className="sm:w-48"><SubmitButton pendingText="Subiendo…" variant="outline">Subir foto</SubmitButton></div>}
      <FormMessage state={state} />
    </form>
  );
}
