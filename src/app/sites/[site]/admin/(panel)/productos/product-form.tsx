"use client";

import { X } from "lucide-react";
import { useActionState, useMemo, useState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/form/form";
import { PhotoField } from "@/components/panel/photo-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMoney, formatPrice, minorToInput, parseMoneyToMinor } from "@/lib/money";
import { saveProductAction, type ShopFormState } from "./actions";

type ExistingVariant = {
  id: string; option1_value: string | null; option2_value: string | null; price_minor: number | null;
  sku: string | null; photo_path: string | null; stock_on_hand: number;
};
type Row = { id: string | null; price: string; sku: string; photo_path: string; stock: string; on_hand: number | null };

const key = (a: string | null, b: string | null) => `${(a ?? "").toLowerCase()}|${(b ?? "").toLowerCase()}`;
const uniq = (xs: (string | null)[]) => {
  const out: string[] = [];
  for (const x of xs) if (x && !out.some((o) => o.toLowerCase() === x.toLowerCase())) out.push(x);
  return out;
};

/** Valores de una característica como chips (escribir + Agregar o Enter). */
function ValuesInput({ id, label, values, onChange }: { id: string; label: string; values: string[]; onChange: (v: string[]) => void }) {
  const [text, setText] = useState("");
  const add = () => {
    const v = text.trim().slice(0, 30);
    if (v && !values.some((x) => x.toLowerCase() === v.toLowerCase())) onChange([...values, v]);
    setText("");
  };
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex gap-2">
        <Input id={id} value={text} maxLength={30} onChange={(e) => setText(e.target.value)} className="h-11 flex-1 text-base"
          placeholder="Por ejemplo: S, M, L" onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
        <Button type="button" variant="outline" className="h-11" onClick={add}>Agregar</Button>
      </div>
      {values.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {values.map((v) => (
            <li key={v} className="flex h-10 items-center gap-1 rounded-full border border-[#4a3f3c] bg-[#1a1516]/85 pl-4 text-sm text-foreground">
              {v}
              <button type="button" onClick={() => onChange(values.filter((x) => x !== v))} aria-label={`Quitar ${v}`}
                className="flex size-10 items-center justify-center rounded-full">
                <X aria-hidden className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ProductForm({
  initial,
  variants,
  categories,
  currency,
  photos,
}: {
  initial: {
    id?: string; name: string; category_id: string | null; description: string | null; price_minor: number | null;
    low_stock_threshold: number; is_visible: boolean; option1_name: string | null; option2_name: string | null;
  };
  variants: ExistingVariant[];
  categories: { id: string; name: string }[];
  currency: string;
  photos: { path: string; url: string }[];
}) {
  const [state, action] = useActionState<ShopFormState, FormData>(saveProductAction, undefined);
  const [price, setPrice] = useState(initial.price_minor === null ? "" : minorToInput(initial.price_minor));
  const [hasOptions, setHasOptions] = useState(Boolean(initial.option1_name));
  const [opt1, setOpt1] = useState(initial.option1_name ?? "Talle");
  const [opt2, setOpt2] = useState(initial.option2_name ?? "");
  const [values1, setValues1] = useState<string[]>(uniq(variants.map((v) => v.option1_value)));
  const [values2, setValues2] = useState<string[]>(uniq(variants.map((v) => v.option2_value)));
  const [rows, setRows] = useState<Record<string, Row>>(() => {
    const r: Record<string, Row> = {};
    for (const v of variants) {
      r[key(v.option1_value, v.option2_value)] = {
        id: v.id, price: v.price_minor === null ? "" : minorToInput(v.price_minor), sku: v.sku ?? "",
        photo_path: v.photo_path ?? "", stock: "", on_hand: v.stock_on_hand,
      };
    }
    return r;
  });

  const parsedPrice = price ? parseMoneyToMinor(price) : null;
  const useOpt2 = hasOptions && opt2.trim() !== "";
  const combos = useMemo(() => {
    if (!hasOptions) return [{ a: null as string | null, b: null as string | null }];
    return values1.flatMap((a) => (useOpt2 ? values2.map((b) => ({ a, b: b as string | null })) : [{ a, b: null as string | null }]));
  }, [hasOptions, values1, values2, useOpt2]);

  // Sin características: la variante única es la que ya existía (conserva su stock).
  const single = variants[0] ?? null;
  const rowFor = (a: string | null, b: string | null): Row => {
    if (!hasOptions) {
      return single ? (rows[key(single.option1_value, single.option2_value)] ?? { id: single.id, price: "", sku: "", photo_path: "", stock: "", on_hand: single.stock_on_hand })
        : (rows["|"] ?? { id: null, price: "", sku: "", photo_path: "", stock: "", on_hand: null });
    }
    const existing = rows[key(a, b)];
    if (existing) return existing;
    // Al pasar de "sin opciones" a "con opciones", la primera combinación conserva la
    // variante que ya existía (y su stock e historial).
    const first = combos[0];
    if (!initial.option1_name && single && first && first.a === a && first.b === b) {
      return { id: single.id, price: "", sku: single.sku ?? "", photo_path: "", stock: "", on_hand: single.stock_on_hand };
    }
    return { id: null, price: "", sku: "", photo_path: "", stock: "", on_hand: null };
  };
  const setRow = (a: string | null, b: string | null, patch: Partial<Row>) => {
    const k = !hasOptions && single ? key(single.option1_value, single.option2_value) : hasOptions ? key(a, b) : "|";
    setRows((r) => ({ ...r, [k]: { ...rowFor(a, b), ...patch } }));
  };

  const payload = combos.map(({ a, b }) => {
    const r = rowFor(a, b);
    return {
      ...(r.id ? { id: r.id } : {}), option1_value: a, option2_value: b, price: hasOptions ? r.price : "",
      sku: r.sku, photo_path: r.photo_path || null, ...(r.id ? {} : { stock: r.stock || "0" }),
    };
  });
  const usedIds = new Set(payload.map((p) => ("id" in p ? p.id : null)).filter(Boolean));
  const willArchive = variants.filter((v) => !usedIds.has(v.id));

  return (
    <form action={action} className="flex flex-col gap-6">
      {initial.id && <input type="hidden" name="id" value={initial.id} />}
      <input type="hidden" name="variants_json" value={JSON.stringify(payload)} />
      <input type="hidden" name="option1_name" value={hasOptions ? opt1 : ""} />
      <input type="hidden" name="option2_name" value={useOpt2 ? opt2 : ""} />

      <Field label="Nombre" name="name" defaultValue={initial.name} required maxLength={80} />
      <div className="flex flex-col gap-2">
        <Label htmlFor="category_id">Categoría</Label>
        <select id="category_id" name="category_id" defaultValue={initial.category_id ?? ""}
          className="h-11 w-full rounded-xl border border-input/80 bg-[#141010]/80 px-3 text-base text-foreground">
          <option value="">Sin categoría</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="description">Descripción</Label>
        <textarea id="description" name="description" defaultValue={initial.description ?? ""} maxLength={2000} rows={4}
          className="w-full rounded-xl border border-input/80 bg-[#141010]/80 px-3 py-2 text-base text-foreground" />
      </div>
      <Field label="Precio" name="price" inputMode="decimal" required value={price} onChange={(e) => setPrice(e.target.value)} placeholder="24.990"
        hint={parsedPrice?.ok ? `Se muestra: ${formatPrice(parsedPrice.minor, false, currency)}` : parsedPrice ? parsedPrice.error : "Por ejemplo 24.990"} />

      {!initial.id && <PhotoField currentUrl={null} label="Foto principal" note="Después podés sumar hasta 8 fotos." />}

      <fieldset className="flex flex-col gap-4 rounded-[1.1rem] border border-border p-4">
        <legend className="px-1 text-sm font-medium text-card-foreground">Opciones</legend>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={hasOptions} onChange={(e) => setHasOptions(e.target.checked)} className="size-5" />
          Este producto tiene talles, colores u otras opciones
        </label>
        {hasOptions && (
          <>
            <Field label="Primera característica" name="opt1_ui" value={opt1} onChange={(e) => setOpt1(e.target.value)} maxLength={20}
              hint="Por ejemplo Talle, Tono o Tamaño." />
            <ValuesInput id="values1" label={`Valores de ${opt1 || "la característica"}`} values={values1} onChange={setValues1} />
            <Field label="Segunda característica (opcional)" name="opt2_ui" value={opt2} onChange={(e) => setOpt2(e.target.value)} maxLength={20}
              hint="Por ejemplo Color. Dejala vacía si no hace falta." />
            {useOpt2 && <ValuesInput id="values2" label={`Valores de ${opt2}`} values={values2} onChange={setValues2} />}
          </>
        )}

        {(!hasOptions || combos.length > 0) && (
          <ul className="flex flex-col gap-3" aria-label="Combinaciones">
            {combos.map(({ a, b }) => {
              const r = rowFor(a, b);
              const label = hasOptions ? [a, b].filter(Boolean).join(" · ") : "Producto";
              const p = r.price ? parseMoneyToMinor(r.price) : null;
              const idBase = `v-${key(a, b).replace(/[^a-z0-9]+/gi, "-")}`;
              return (
                <li key={key(a, b)} className="flex flex-col gap-3 rounded-2xl border border-[#3a302e] bg-[#141010]/60 p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-medium text-foreground">{label}</span>
                    {r.on_hand !== null ? <span className="text-sm text-muted-foreground">Stock: {r.on_hand} (se cambia en «Stock»)</span>
                      : <span className="text-sm text-muted-foreground">Nueva</span>}
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    {hasOptions && (
                      <div className="flex flex-col gap-1">
                        <Label htmlFor={`${idBase}-price`}>Precio propio (opcional)</Label>
                        <Input id={`${idBase}-price`} inputMode="decimal" value={r.price} placeholder={parsedPrice?.ok ? minorToInput(parsedPrice.minor) : ""}
                          onChange={(e) => setRow(a, b, { price: e.target.value })} className="h-11 text-base" />
                        {p && <span className="text-xs text-muted-foreground">{p.ok ? formatMoney(p.minor, currency) : p.error}</span>}
                      </div>
                    )}
                    {r.id === null && (
                      <div className="flex flex-col gap-1">
                        <Label htmlFor={`${idBase}-stock`}>Stock inicial</Label>
                        <Input id={`${idBase}-stock`} type="number" inputMode="numeric" min={0} max={100000} value={r.stock}
                          onChange={(e) => setRow(a, b, { stock: e.target.value })} className="h-11 text-base" placeholder="0" />
                      </div>
                    )}
                    <div className="flex flex-col gap-1">
                      <Label htmlFor={`${idBase}-sku`}>Código / SKU (opcional)</Label>
                      <Input id={`${idBase}-sku`} value={r.sku} maxLength={40} onChange={(e) => setRow(a, b, { sku: e.target.value })} className="h-11 text-base" />
                    </div>
                    {hasOptions && photos.length > 0 && (
                      <div className="flex flex-col gap-1">
                        <Label htmlFor={`${idBase}-photo`}>Foto de esta opción</Label>
                        <select id={`${idBase}-photo`} value={r.photo_path} onChange={(e) => setRow(a, b, { photo_path: e.target.value })}
                          className="h-11 rounded-xl border border-input/80 bg-[#141010]/80 px-3 text-base text-foreground">
                          <option value="">La principal</option>
                          {photos.map((ph, i) => <option key={ph.path} value={ph.path}>Foto {i + 1}</option>)}
                        </select>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {hasOptions && combos.length === 0 && <p className="text-sm text-muted-foreground">Agregá al menos un valor.</p>}
        {hasOptions && combos.some(({ a, b }) => rowFor(a, b).id === null) && variants.length > 0 && (
          <p className="text-sm text-muted-foreground">
            Las combinaciones marcadas «Nueva» se crean al guardar (con el stock inicial que pongas; en 0 se ven «Sin stock» en la tienda).
          </p>
        )}
        {willArchive.length > 0 && (
          <p className="text-sm text-foreground">
            Al guardar se archivan {willArchive.length === 1 ? "esta opción" : "estas opciones"}:{" "}
            {willArchive.map((v) => [v.option1_value, v.option2_value].filter(Boolean).join(" · ") || "la anterior").join(", ")}.
            No se borran: sus ventas y su historial de stock quedan.
          </p>
        )}
      </fieldset>

      <Field label="Aviso de stock bajo (unidades)" name="low_stock_threshold" type="number" inputMode="numeric" min={0} max={999}
        defaultValue={initial.low_stock_threshold} hint="Con esta cantidad o menos, la opción aparece en «Stock bajo» y el cliente ve «Últimas unidades»." />
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" name="is_visible" defaultChecked={initial.is_visible} className="size-5" />
        Visible en la tienda
      </label>

      <FormMessage state={state} />
      <SubmitButton pendingText="Guardando…">{initial.id ? "Guardar cambios" : "Crear producto"}</SubmitButton>
    </form>
  );
}
