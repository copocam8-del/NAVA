"use client";

import { Minus, Plus, ShoppingBag } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { cn } from "cn";
import { useCart } from "@/components/shop/cart-store";
import { Button, buttonVariants } from "@/components/ui/button";
import { addToCart } from "@/lib/cart";
import { formatMoney, formatPrice } from "@/lib/money";
import { availabilityText, type Availability } from "@/lib/shop-labels";

export type PurchaseVariant = {
  id: string;
  option1_value: string | null;
  option2_value: string | null;
  price_minor: number;
  photo_url: string | null;
  availability: Availability;
  max_quantity: number;
};

/**
 * Fotos, opciones (talle, color u otra), cantidad y "Agregar al carrito". Lo que se
 * muestra sale de la base; agregar al carrito no reserva nada (T6).
 */
export function ProductPurchase({
  name,
  currency,
  photos,
  option1Name,
  option2Name,
  variants,
  priceMinor,
  priceIsFrom,
}: {
  name: string;
  currency: string;
  photos: string[];
  option1Name: string | null;
  option2Name: string | null;
  variants: PurchaseVariant[];
  priceMinor: number;
  priceIsFrom: boolean;
}) {
  const [cart, setCart] = useCart();
  const values1 = useMemo(() => [...new Set(variants.map((v) => v.option1_value).filter((x): x is string => !!x))], [variants]);
  const values2 = useMemo(() => [...new Set(variants.map((v) => v.option2_value).filter((x): x is string => !!x))], [variants]);
  const single = !option1Name ? variants[0] ?? null : null;

  const [o1, setO1] = useState<string | null>(values1.length === 1 ? values1[0] : null);
  const [o2, setO2] = useState<string | null>(values2.length === 1 ? values2[0] : null);
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);
  const [photoIdx, setPhotoIdx] = useState(0);

  const selected = single ?? variants.find((v) => v.option1_value === o1 && (option2Name ? v.option2_value === o2 : true)) ?? null;
  const inStock = (v: PurchaseVariant | undefined) => !!v && v.availability.state !== "out";
  const combo = (a: string | null, b: string | null) =>
    variants.find((v) => v.option1_value === a && (option2Name ? v.option2_value === b : true));
  // Un valor se ve tachado si con la otra elección no hay stock de esa combinación.
  const available1 = (val: string) => variants.some((v) => v.option1_value === val && (!option2Name || !o2 || v.option2_value === o2) && inStock(v));
  const available2 = (val: string) => variants.some((v) => v.option2_value === val && (!o1 || v.option1_value === o1) && inStock(v));

  const mainPhoto = selected?.photo_url ?? photos[photoIdx] ?? null;
  const max = selected ? Math.max(1, selected.max_quantity) : 1;
  const tag = selected ? availabilityText(selected.availability) : null;
  const canAdd = !!selected && selected.availability.state !== "out";

  const chip = (on: boolean, disabled: boolean) =>
    cn("flex min-h-11 min-w-11 items-center justify-center rounded-full border px-4 text-sm",
      on ? "champagne border-transparent font-medium" : "border-[#4a3f3c] bg-[#1a1516]/85 text-foreground hover:bg-[#241d1c]",
      disabled && !on && "text-muted-foreground line-through decoration-1");

  return (
    <div className="flex flex-col gap-5">
      <div className="glass overflow-hidden rounded-[1.25rem]">
        <div className="relative aspect-square w-full bg-[radial-gradient(circle_at_30%_25%,#3a2e2a,#171213)]">
          {mainPhoto ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={mainPhoto} alt={name} className="size-full object-cover" />
          ) : (
            <ShoppingBag aria-hidden strokeWidth={1} className="absolute inset-0 m-auto size-16 text-gold/70" />
          )}
        </div>
        {photos.length > 1 && (
          <div className="flex gap-2 overflow-x-auto p-3">
            {photos.map((src, i) => (
              <button key={src} type="button" onClick={() => setPhotoIdx(i)} aria-label={`Ver foto ${i + 1}`}
                aria-pressed={!selected?.photo_url && i === photoIdx}
                className={cn("size-16 shrink-0 overflow-hidden rounded-xl border", i === photoIdx && !selected?.photo_url ? "border-[#d4b59d]" : "border-transparent")}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={src} alt="" className="size-full object-cover" />
              </button>
            ))}
          </div>
        )}
      </div>

      <p className="text-[1.6rem] font-semibold text-foreground tabular-nums">
        {selected ? formatMoney(selected.price_minor, currency) : formatPrice(priceMinor, priceIsFrom, currency)}
      </p>

      {option1Name && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm text-muted-foreground">{option1Name}{o1 ? `: ${o1}` : ""}</legend>
          <div className="flex flex-wrap gap-2">
            {values1.map((v) => (
              <button key={v} type="button" aria-pressed={o1 === v} onClick={() => { setO1(v); setQty(1); setAdded(false); }}
                className={chip(o1 === v, !available1(v))}>
                {v}{!available1(v) && <span className="sr-only"> (sin stock)</span>}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      {option2Name && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm text-muted-foreground">{option2Name}{o2 ? `: ${o2}` : ""}</legend>
          <div className="flex flex-wrap gap-2">
            {values2.map((v) => (
              <button key={v} type="button" aria-pressed={o2 === v} onClick={() => { setO2(v); setQty(1); setAdded(false); }}
                className={chip(o2 === v, !available2(v))}>
                {v}{!available2(v) && <span className="sr-only"> (sin stock)</span>}
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {option1Name && !selected && (
        <p className="text-sm text-muted-foreground">
          Elegí {[!o1 ? option1Name.toLowerCase() : null, option2Name && !o2 ? option2Name.toLowerCase() : null].filter(Boolean).join(" y ")}.
        </p>
      )}
      {option1Name && o1 && (!option2Name || o2) && !combo(o1, o2) && (
        <p className="text-sm text-muted-foreground">Esa combinación no está disponible.</p>
      )}
      {tag && (
        <p className={selected?.availability.state === "out" ? "text-sm font-medium text-destructive" : "text-sm font-medium text-foreground"}>{tag}</p>
      )}

      {canAdd && (
        <div className="flex items-center gap-3">
          <span className="text-sm text-muted-foreground">Cantidad</span>
          <div className="flex items-center gap-1 rounded-full border border-[#4a3f3c] bg-[#1a1516]/85">
            <button type="button" onClick={() => setQty((q) => Math.max(1, q - 1))} disabled={qty <= 1} aria-label="Una menos"
              className="flex size-11 items-center justify-center rounded-full disabled:opacity-40">
              <Minus aria-hidden className="size-4" />
            </button>
            <span aria-live="polite" className="w-6 text-center tabular-nums">{qty}</span>
            <button type="button" onClick={() => setQty((q) => Math.min(max, q + 1))} disabled={qty >= max} aria-label="Una más"
              className="flex size-11 items-center justify-center rounded-full disabled:opacity-40">
              <Plus aria-hidden className="size-4" />
            </button>
          </div>
        </div>
      )}

      <Button type="button" size="lg" className="h-12 w-full text-base" disabled={!canAdd}
        onClick={() => { if (selected) { setCart(addToCart(cart, selected.id, qty)); setAdded(true); } }}>
        {!selected && option1Name ? "Elegí una opción" : canAdd ? "Agregar al carrito" : "Sin stock"}
      </Button>
      {added && (
        <p role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-[#1d1716]/85 p-3.5 text-sm text-foreground">
          Agregamos {qty} al carrito.
          <Link href="/tienda/carrito" className={buttonVariants({ variant: "outline", size: "sm", className: "h-10" })}>Ver carrito</Link>
        </p>
      )}
    </div>
  );
}
