"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useMemo, useState } from "react";
import { Field, FormMessage, type FormState, SubmitButton } from "@/components/form/form";
import { ReceiptInput } from "@/components/form/receipt-input";
import { useOnline } from "@/components/form/use-online";
import { Button } from "@/components/ui/button";
import { changeFor, DENOMINATIONS, METHOD_LABEL, METHOD_SHORT, STUDIO_METHODS, sumDenominations } from "@/lib/cash-labels";
import { formatMoney, minorToInput, parseMoneyToMinor } from "@/lib/money";
import {
  adjustSessionAction, attachReceiptAction, chargeAction, closeCashAction, markDepositPaidAction, openCashAction,
  recordMovementAction, reverseMovementAction, saveCategoryAction,
} from "./actions";

const chipOn = "champagne border-transparent font-semibold text-primary-foreground";
const chipOff = "border-[#4a3f3c] bg-[#1a1516]/85 text-foreground hover:bg-[#241d1c]";
const box = "rounded-2xl border border-border bg-[#1d1716]/85 p-3.5 text-sm";

/** Monto escrito → centavos (o null si todavía no es un número válido). */
function toMinor(raw: string): number | null {
  if (!raw.trim()) return null;
  if (raw.trim() === "0") return 0;
  const p = parseMoneyToMinor(raw);
  return p.ok ? p.minor : null;
}

function OfflineNote() {
  return <p role="alert" className="rounded-2xl border border-[#8d4d49] bg-status-cancel/70 p-3.5 text-sm text-status-cancel-foreground">Necesitás conexión para cobrar o registrar movimientos.</p>;
}

function Chips<T extends string>({ name, options, value, onChange, label }: {
  name: string; options: readonly { value: T; label: string }[]; value: T; onChange: (v: T) => void; label: string;
}) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label key={o.value} className={`flex min-h-11 cursor-pointer items-center rounded-full border px-4 text-sm ${value === o.value ? chipOn : chipOff}`}>
            <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} className="sr-only" />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

// ---------------------------------------------------------------------------
// Abrir la caja
// ---------------------------------------------------------------------------
export function OpenCashForm({ suggestedMinor, hasPrevious, next }: { suggestedMinor: number; hasPrevious: boolean; next?: string }) {
  const [state, action] = useActionState<FormState, FormData>(openCashAction, undefined);
  const [amount, setAmount] = useState(minorToInput(suggestedMinor));
  const online = useOnline();
  const differs = hasPrevious && toMinor(amount) !== null && toMinor(amount) !== suggestedMinor;
  return (
    <form action={action} className="flex flex-col gap-3">
      {next && <input type="hidden" name="next" value={next} />}
      <Field label="Efectivo en la caja al abrir ($)" name="opening" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)}
        hint={hasPrevious ? `En el último cierre quedaron ${formatMoney(suggestedMinor)}. Contalo y confirmá o corregí.` : "Contá el efectivo con el que arrancás el día."} />
      {differs && <Field label="¿Por qué no coincide? (queda registrado)" name="note" required minLength={3} maxLength={200} />}
      <FormMessage state={state} />
      {online ? <SubmitButton pendingText="Abriendo…">Abrir la caja</SubmitButton> : <OfflineNote />}
    </form>
  );
}

// ---------------------------------------------------------------------------
// Cobrar el turno (K3–K7)
// ---------------------------------------------------------------------------
type Line = { method: string; amount: string };

export function ChargeForm({
  id, dueMinor, depositPendingMinor, creditAvailableMinor, canDiscount, currency, next,
}: {
  id: string; dueMinor: number; depositPendingMinor: number; creditAvailableMinor: number; canDiscount: boolean; currency: string; next?: string;
}) {
  const [state, action] = useActionState<FormState, FormData>(chargeAction, undefined);
  const router = useRouter();
  useEffect(() => { if (state?.error?.includes("recién")) router.refresh(); }, [state, router]);
  const online = useOnline();
  const fmt = (m: number) => formatMoney(m, currency);

  const [extra, setExtra] = useState({ amount: "", desc: "", open: false });
  const [discount, setDiscount] = useState({ amount: "", reason: "", open: false });
  const newDue = dueMinor + (toMinor(extra.amount) ?? 0) - (toMinor(discount.amount) ?? 0);
  const [lines, setLines] = useState<Line[]>([{ method: "cash", amount: dueMinor > 0 ? minorToInput(dueMinor) : "" }]);
  const [received, setReceived] = useState("");

  // Si cambia el total (adicional o descuento) y hay una sola línea, la línea acompaña.
  const [lastDue, setLastDue] = useState(newDue);
  if (lastDue !== newDue) {
    setLastDue(newDue);
    if (lines.length === 1) setLines([{ ...lines[0], amount: newDue > 0 ? minorToInput(newDue) : "" }]);
  }

  const total = lines.reduce((s, l) => s + (toMinor(l.amount) ?? 0), 0);
  const left = newDue - total;
  const cashLine = lines.find((l) => l.method === "cash");
  const change = cashLine ? changeFor(toMinor(received), toMinor(cashLine.amount) ?? 0) : null;
  const methods = [
    ...STUDIO_METHODS.map((m) => ({ value: m as string, label: METHOD_SHORT[m] })),
    ...(creditAvailableMinor > 0 ? [{ value: "client_credit", label: `Saldo a favor (${fmt(creditAvailableMinor)})` }] : []),
  ];
  const setLine = (i: number, patch: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const addLine = () => {
    const used = new Set(lines.map((l) => l.method));
    const method = methods.find((m) => !used.has(m.value))?.value ?? "transfer";
    setLines([...lines, { method, amount: left > 0 ? minorToInput(left) : "" }]);
  };

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="expected_due" value={dueMinor} />
      {next && <input type="hidden" name="next" value={next} />}

      <div className="flex flex-wrap gap-2">
        {!extra.open && <Button type="button" variant="outline" className="h-11" onClick={() => setExtra({ ...extra, open: true })}>+ Agregar adicional</Button>}
        {canDiscount && !discount.open && <Button type="button" variant="outline" className="h-11" onClick={() => setDiscount({ ...discount, open: true })}>− Descuento</Button>}
      </div>
      {extra.open && (
        <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
          <Field label="Adicional (qué es)" name="extra_desc" maxLength={80} value={extra.desc} onChange={(e) => setExtra({ ...extra, desc: e.target.value })} />
          <Field label="Monto ($)" name="extra_amount" inputMode="decimal" value={extra.amount} onChange={(e) => setExtra({ ...extra, amount: e.target.value })} />
        </div>
      )}
      {discount.open && (
        <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
          <Field label="Motivo del descuento" name="discount_reason" maxLength={200} value={discount.reason} onChange={(e) => setDiscount({ ...discount, reason: e.target.value })} />
          <Field label="Monto ($)" name="discount_amount" inputMode="decimal" value={discount.amount} onChange={(e) => setDiscount({ ...discount, amount: e.target.value })} />
        </div>
      )}

      <p className="flex items-baseline justify-between gap-3 rounded-2xl border border-[#d4b59d]/60 bg-[#1d1716]/85 p-4">
        <span className="text-foreground">Saldo a cobrar</span>
        <span className="text-[1.6rem] font-semibold text-foreground tabular-nums">{fmt(Math.max(newDue, 0))}</span>
      </p>
      {depositPendingMinor > 0 && (
        <p className={box}>Incluye la seña pendiente ({fmt(depositPendingMinor)}): va con el primer medio y el turno queda confirmado.</p>
      )}

      {lines.map((l, i) => (
        <div key={i} className="flex flex-col gap-3 rounded-2xl border border-border p-3.5">
          <Chips name={`method_${i}`} label={lines.length > 1 ? `Medio ${i + 1}` : "Medio de pago"} value={l.method}
            options={methods.filter((m) => m.value === l.method || !lines.some((o) => o.method === m.value))}
            onChange={(v) => setLine(i, { method: v })} />
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <Field label="Monto ($)" name={`amount_${i}`} inputMode="decimal" value={l.amount} onChange={(e) => setLine(i, { amount: e.target.value })} />
            </div>
            {i > 0 && <Button type="button" variant="outline" className="h-11" onClick={() => setLines(lines.filter((_, j) => j !== i))}>Quitar</Button>}
          </div>
          {l.method === "cash" && (
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-40"><Field label="Recibí ($)" name={`received_${i}`} inputMode="decimal" value={received} onChange={(e) => setReceived(e.target.value)} /></div>
              {change !== null && <p className="min-h-11 py-2.5 text-foreground">Vuelto: <strong className="tabular-nums">{fmt(change)}</strong></p>}
            </div>
          )}
        </div>
      ))}
      {lines.length < 4 && left > 0 && <Button type="button" variant="outline" className="h-11 w-fit" onClick={addLine}>Dividir en otro medio</Button>}
      {left > 0 && total > 0 && <p className={box}>Cobro parcial: queda debiendo <strong>{fmt(left)}</strong>.</p>}
      {left < 0 && <p role="alert" className="rounded-2xl border border-[#8d4d49] bg-status-cancel/70 p-3.5 text-sm text-status-cancel-foreground">El monto supera el saldo del turno.</p>}

      <FormMessage state={state} />
      {online ? <SubmitButton pendingText="Cobrando…">{total > 0 ? `Cobrar ${fmt(total)}` : "Guardar"}</SubmitButton> : <OfflineNote />}
    </form>
  );
}

/** Seña cobrada en la barbería (turno esperando pago). */
export function MarkDepositPaidForm({ id, amountLabel }: { id: string; amountLabel: string }) {
  const [state, action] = useActionState<FormState, FormData>(markDepositPaidAction, undefined);
  const [method, setMethod] = useState<string>("transfer");
  const online = useOnline();
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="id" value={id} />
      <Chips name="method" label={`El cliente pagó la seña (${amountLabel}) con`} value={method}
        options={STUDIO_METHODS.map((m) => ({ value: m, label: METHOD_SHORT[m] }))} onChange={setMethod} />
      <FormMessage state={state} />
      {state?.error?.startsWith("Abrí la caja") && <a href="/admin/caja" className="text-sm underline underline-offset-4">Ir a la caja</a>}
      {online ? <SubmitButton pendingText="Guardando…">Marcar cobrada</SubmitButton> : <OfflineNote />}
    </form>
  );
}

// ---------------------------------------------------------------------------
// Gasto, ingreso o retiro (K16–K18)
// ---------------------------------------------------------------------------
export function MovementForm({
  kind, categories, today, buttonLabel,
}: {
  kind: "expense" | "income" | "withdrawal"; categories: { id: string; name: string }[]; today: string; buttonLabel: string;
}) {
  const [state, action] = useActionState<FormState, FormData>(recordMovementAction, undefined);
  const [category, setCategory] = useState(categories[0]?.id ?? "");
  const [method, setMethod] = useState<string>("cash");
  const [amount, setAmount] = useState("");
  const online = useOnline();
  const shown = toMinor(amount);
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="kind" value={kind} />
      <Chips name="category" label="Categoría" value={category} options={categories.map((c) => ({ value: c.id, label: c.name }))} onChange={setCategory} />
      <Field label="Monto ($)" name="amount" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)}
        hint={shown ? `Se registra: ${formatMoney(shown)}` : undefined} />
      <Chips name="method" label={kind === "income" ? "¿Cómo entró?" : "¿Cómo se pagó?"} value={method}
        options={STUDIO_METHODS.map((m) => ({ value: m, label: METHOD_SHORT[m] }))} onChange={setMethod} />
      {method === "cash" && kind !== "income" && <p className={box}>Sale del efectivo de la caja.</p>}
      <Field label={kind === "withdrawal" ? "Descripción (opcional)" : "Descripción"} name="description" maxLength={200} required={kind !== "withdrawal"}
        placeholder={kind === "expense" ? "Algodón y acetona" : kind === "income" ? "Cambio para la caja" : "Lo lleva el dueño"} />
      {kind !== "withdrawal" && <Field label="Fecha del comprobante (opcional)" name="receipt_date" type="date" max={today} />}
      <ReceiptInput />
      <FormMessage state={state} />
      {online ? <SubmitButton pendingText="Guardando…">{buttonLabel}</SubmitButton> : <OfflineNote />}
    </form>
  );
}

export function AttachReceiptForm({ id }: { id: string }) {
  const [state, action] = useActionState<FormState, FormData>(attachReceiptAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="id" value={id} />
      <ReceiptInput />
      <FormMessage state={state} />
      <SubmitButton pendingText="Subiendo…">Agregar comprobante</SubmitButton>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Anular y ajustar (cash.close)
// ---------------------------------------------------------------------------
export function ReverseForm({ id }: { id: string }) {
  const [state, action] = useActionState<FormState, FormData>(reverseMovementAction, undefined);
  if (state?.ok) return <FormMessage state={state} />;
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="id" value={id} />
      <p className={box}>No se borra: queda el movimiento y otro igual al revés, en la caja de hoy.</p>
      <Field label="Motivo" name="reason" required minLength={3} maxLength={200} />
      <FormMessage state={state} />
      <SubmitButton variant="destructive" pendingText="Anulando…">Anular</SubmitButton>
    </form>
  );
}

export function AdjustForm({ id }: { id: string }) {
  const [state, action] = useActionState<FormState, FormData>(adjustSessionAction, undefined);
  const [method, setMethod] = useState<string>("cash");
  const [dir, setDir] = useState<"in" | "out">("in");
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="id" value={id} />
      <p className={box}>El cierre no cambia: el ajuste entra en la caja de hoy y queda atado a este cierre.</p>
      <Chips name="method" label="Medio" value={method} options={STUDIO_METHODS.map((m) => ({ value: m, label: METHOD_SHORT[m] }))} onChange={setMethod} />
      <Chips name="direction" label="¿Qué pasó?" value={dir}
        options={[{ value: "in", label: "Apareció plata (suma)" }, { value: "out", label: "Faltaba plata (resta)" }] as const} onChange={setDir} />
      <Field label="Monto ($)" name="amount" inputMode="decimal" required />
      <Field label="Motivo" name="reason" required minLength={3} maxLength={200} />
      <FormMessage state={state} />
      <SubmitButton pendingText="Guardando…">Registrar el ajuste</SubmitButton>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Cerrar la caja (K10–K13): efectivo a ciegas
// ---------------------------------------------------------------------------
export function CloseCashForm({
  expected, currency,
}: {
  expected: { method: string; expected_minor: number }[]; currency: string;
}) {
  const [state, action] = useActionState<FormState, FormData>(closeCashAction, undefined);
  const online = useOnline();
  const fmt = (m: number) => formatMoney(m, currency);
  const [useCounter, setUseCounter] = useState(false);
  const [bills, setBills] = useState<Record<string, string>>({});
  const [cash, setCash] = useState("");
  const counted = useCounter ? sumDenominations(bills) : toMinor(cash);
  const [others, setOthers] = useState<Record<string, string>>({});
  const [withdrawn, setWithdrawn] = useState("");
  const [extra, setExtra] = useState<string[]>([]);
  const w = toMinor(withdrawn) ?? 0;
  const needsNote = useMemo(() => Boolean(state?.error?.includes("diferencia")), [state]);
  const methods = [...expected.map((e) => e.method), ...extra];
  const unused = STUDIO_METHODS.filter((m) => m !== "cash" && !methods.includes(m));

  return (
    <form action={action} className="flex flex-col gap-5">
      <section className="flex flex-col gap-3">
        <h2 className="font-semibold">1. Efectivo</h2>
        <p className={box}>Contá los billetes sin mirar el sistema: después se compara con lo esperado.</p>
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <input type="checkbox" checked={useCounter} onChange={(e) => setUseCounter(e.target.checked)} className="size-5" />
          Contar por billete
        </label>
        {useCounter ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {DENOMINATIONS.map((d) => (
              <Field key={d} label={`$ ${d.toLocaleString("es-AR")}`} name={`bill_${d}`} inputMode="numeric" value={bills[String(d)] ?? ""}
                onChange={(e) => setBills({ ...bills, [String(d)]: e.target.value.replace(/\D/g, "") })} />
            ))}
          </div>
        ) : (
          <Field label="Efectivo contado ($)" name="cash_typed" inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} />
        )}
        <input type="hidden" name="count_cash" value={counted == null ? "" : minorToInput(counted)} />
        {counted != null && <p className="text-foreground">Contaste <strong className="tabular-nums">{fmt(counted)}</strong></p>}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="font-semibold">2. Los otros medios</h2>
        {methods.length === 0 && <p className="text-sm text-muted-foreground">Hoy no hubo cobros con otros medios.</p>}
        {methods.map((m) => {
          const exp = expected.find((e) => e.method === m)?.expected_minor ?? 0;
          return (
            <div key={m} className="flex flex-col gap-2 rounded-2xl border border-border p-3.5">
              <span className="flex flex-wrap justify-between gap-2 text-sm">
                <span className="font-medium">{METHOD_LABEL[m]}</span>
                <span className="text-muted-foreground">Según la caja: <span className="tabular-nums text-foreground">{fmt(exp)}</span></span>
              </span>
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <Field label={m === "transfer" ? "Lo que ves en el banco ($)" : m === "mercadopago_studio" ? "Lo que ves en Mercado Pago ($)" : "Cierre de lote del posnet ($)"}
                    name={`count_${m}`} inputMode="decimal" required value={others[m] ?? ""} onChange={(e) => setOthers({ ...others, [m]: e.target.value })} />
                </div>
                {exp >= 0 && <Button type="button" variant="outline" className="h-11" onClick={() => setOthers({ ...others, [m]: exp === 0 ? "0" : minorToInput(exp) })}>Coincide</Button>}
              </div>
            </div>
          );
        })}
        {unused.length > 0 && (
          <details>
            <summary className="flex min-h-11 cursor-pointer items-center text-sm underline underline-offset-4">Contar otro medio</summary>
            <div className="mt-2 flex flex-wrap gap-2">
              {unused.map((m) => <Button key={m} type="button" variant="outline" className="h-11" onClick={() => setExtra([...extra, m])}>{METHOD_SHORT[m]}</Button>)}
            </div>
          </details>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="font-semibold">3. Retiro y cierre</h2>
        <Field label="Efectivo que se retira ($)" name="withdrawn" inputMode="decimal" value={withdrawn} onChange={(e) => setWithdrawn(e.target.value)}
          hint="Lo que lleva el dueño o va al banco. Lo demás queda para mañana." />
        {counted != null && w <= counted && <p className="text-foreground">Retirás <strong className="tabular-nums">{fmt(w)}</strong> · quedan <strong className="tabular-nums">{fmt(counted - w)}</strong> para mañana</p>}
        <Field label={needsNote ? "Motivo de la diferencia" : "Nota (obligatoria si hay diferencia)"} name="note" maxLength={200} required={needsNote} />
        <p className={box}>Después de cerrar no se puede editar: las correcciones van como ajuste en la caja del día.</p>
      </section>

      <FormMessage state={state} />
      {online ? <SubmitButton pendingText="Cerrando…">Cerrar la caja</SubmitButton> : <OfflineNote />}
    </form>
  );
}

// ---------------------------------------------------------------------------
// Categorías
// ---------------------------------------------------------------------------
export function CategoryForm({ id, kind, name }: { id?: string; kind?: string; name?: string }) {
  const [state, action] = useActionState<FormState, FormData>(saveCategoryAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-2">
      {id && <input type="hidden" name="id" value={id} />}
      {kind && <input type="hidden" name="kind" value={kind} />}
      <div className="flex items-end gap-2">
        <div className="flex-1"><Field label={id ? "Nombre" : "Nueva categoría"} name="name" defaultValue={name} required minLength={2} maxLength={40} /></div>
        <Button type="submit" className="h-11">{id ? "Guardar" : "Agregar"}</Button>
      </div>
      <FormMessage state={state} />
    </form>
  );
}
