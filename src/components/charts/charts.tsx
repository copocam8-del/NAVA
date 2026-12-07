"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { compactNumber, linePoints, niceScale } from "@/lib/chart-scale";

/**
 * Gráficos del tablero de Cleo Admin (Sprint 12 · B8). SVG propio, sin librerías.
 * - Una serie: champagne de la marca, sin leyenda (el título dice qué es).
 * - Dos series: cobre #c47f4f y azul #4d90d0 (validados para el fondo oscuro: CVD ΔE 18,8),
 *   con leyenda siempre visible.
 * - Línea de 2px, barras de ≤24px con punta redondeada, grilla de 1px recesiva.
 * - Tooltip al pasar el mouse o tocar; tabla accesible («Ver como tabla»).
 */
export type Series = { name: string; values: number[] };
type Kind = "count" | "money";

const SINGLE = "#d9b99f";
const PAIR = ["#c47f4f", "#4d90d0"];
const GRID = "#3a302d";
const H = 220;

/**
 * Ancho real de la tarjeta: el gráfico se dibuja a ese ancho (no se estira), así el texto de los
 * ejes queda siempre a 11px, también en el celular.
 */
function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [w, setW] = useState(640);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}
const PAD = { l: 62, r: 12, t: 12, b: 26 }; // izquierda: entra «$ 150 mil»

function fmt(v: number, kind: Kind): string {
  return kind === "money" ? `$ ${Math.round(v / 100).toLocaleString("es-AR")}` : v.toLocaleString("es-AR");
}
function axis(v: number, kind: Kind): string {
  return kind === "money" ? `$ ${compactNumber(Math.round(v / 100))}` : compactNumber(v);
}

function Legend({ series }: { series: Series[] }) {
  if (series.length < 2) return null;
  return (
    <ul className="flex flex-wrap gap-4 text-sm text-foreground">
      {series.map((s, i) => (
        <li key={s.name} className="flex items-center gap-2">
          <span aria-hidden className="inline-block size-3 rounded-sm" style={{ background: PAIR[i] }} />{s.name}
        </li>
      ))}
    </ul>
  );
}

function DataTable({ labels, series, kind, caption }: { labels: string[]; series: Series[]; kind: Kind; caption: string }) {
  return (
    <details className="text-sm">
      <summary className="min-h-11 cursor-pointer py-2 text-muted-foreground">Ver como tabla</summary>
      <div className="max-h-64 overflow-auto">
        <table className="w-full text-left">
          <caption className="sr-only">{caption}</caption>
          <thead><tr><th className="py-1 pr-3 font-medium">Fecha</th>{series.map((s) => <th key={s.name} className="py-1 pr-3 font-medium">{s.name}</th>)}</tr></thead>
          <tbody>
            {labels.map((l, i) => (
              <tr key={l} className="border-t border-border"><td className="py-1 pr-3">{l}</td>
                {series.map((s) => <td key={s.name} className="py-1 pr-3 tabular-nums">{fmt(s.values[i] ?? 0, kind)}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function Grid({ ticks, max, kind, w }: { ticks: number[]; max: number; kind: Kind; w: number }) {
  const ih = H - PAD.t - PAD.b;
  return (
    <g>
      {ticks.map((t) => {
        const y = PAD.t + ih - (t / max) * ih;
        return (
          <g key={t}>
            <line x1={PAD.l} x2={w - PAD.r} y1={y} y2={y} stroke={GRID} strokeWidth={1} />
            <text x={PAD.l - 6} y={y + 4} textAnchor="end" className="fill-muted-foreground" fontSize={11}>{axis(t, kind)}</text>
          </g>
        );
      })}
    </g>
  );
}

function XLabels({ labels, x, w }: { labels: string[]; x: (i: number) => number; w: number }) {
  // Una etiqueta cada ~56px como mucho, para que no se pisen.
  const fit = Math.max(2, Math.floor((w - PAD.l - PAD.r) / 56));
  const every = Math.max(1, Math.ceil(labels.length / fit));
  return (
    <g>
      {labels.map((l, i) => (i % every === 0 || i === labels.length - 1) && (
        <text key={i} x={x(i)} y={H - 6} textAnchor="middle" className="fill-muted-foreground" fontSize={11}>{l}</text>
      ))}
    </g>
  );
}

/** Línea (una o dos series de la misma unidad: un solo eje). */
export function LineChart({ title, labels, series, kind = "count" }: { title: string; labels: string[]; series: Series[]; kind?: Kind }) {
  const id = useId();
  const [box, W] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const max = niceScale(Math.max(1, ...series.flatMap((s) => s.values)));
  const iw = W - PAD.l - PAD.r, ih = H - PAD.t - PAD.b;
  const n = labels.length;
  const x = (i: number) => PAD.l + (n > 1 ? (i / (n - 1)) * iw : iw / 2);
  const colors = series.length > 1 ? PAIR : [SINGLE];
  return (
    <figure className="flex flex-col gap-2" aria-labelledby={id}>
      <figcaption id={id} className="sr-only">{title}</figcaption>
      <Legend series={series} />
      <div ref={box} className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block max-w-full touch-none" role="img" aria-label={title}
          onPointerLeave={() => setHover(null)}
          onPointerMove={(e) => {
            const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
            const px = ((e.clientX - r.left) / r.width) * W;
            const i = Math.round(((px - PAD.l) / iw) * (n - 1));
            setHover(Math.min(n - 1, Math.max(0, i)));
          }}>
          <Grid ticks={max.ticks} max={max.max} kind={kind} w={W} />
          {series.map((s, si) => {
            const pts = linePoints(s.values, iw, ih, max.max).map(([px, py]) => [px + PAD.l, py + PAD.t]);
            const d = pts.map(([px, py], i) => `${i ? "L" : "M"}${px.toFixed(1)},${py.toFixed(1)}`).join(" ");
            const area = `${d} L${pts[pts.length - 1]?.[0] ?? 0},${PAD.t + ih} L${pts[0]?.[0] ?? 0},${PAD.t + ih} Z`;
            return (
              <g key={s.name}>
                {series.length === 1 && <path d={area} fill={colors[si]} opacity={0.1} />}
                <path d={d} fill="none" stroke={colors[si]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                {hover !== null && pts[hover] && (
                  <circle cx={pts[hover][0]} cy={pts[hover][1]} r={4.5} fill={colors[si]} stroke="#1d1716" strokeWidth={2} />
                )}
              </g>
            );
          })}
          {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={PAD.t + ih} stroke="#6b5d58" strokeWidth={1} />}
          <XLabels labels={labels} x={x} w={W} />
        </svg>
        {hover !== null && (
          <div role="status" className="pointer-events-none absolute top-0 rounded-xl border border-border bg-[#141010]/95 px-3 py-2 text-sm text-foreground shadow"
            style={{ left: `${Math.min(70, Math.max(0, (x(hover) / W) * 100 - 10))}%` }}>
            <p className="text-muted-foreground">{labels[hover]}</p>
            {series.map((s, si) => (
              <p key={s.name} className="flex items-center gap-2 tabular-nums">
                {series.length > 1 && <span aria-hidden className="inline-block size-2.5 rounded-sm" style={{ background: colors[si] }} />}
                {series.length > 1 ? `${s.name}: ` : ""}{fmt(s.values[hover] ?? 0, kind)}
              </p>
            ))}
          </div>
        )}
      </div>
      <DataTable labels={labels} series={series} kind={kind} caption={title} />
    </figure>
  );
}

/** Columnas (una o dos series agrupadas, mismo eje). */
export function BarChart({ title, labels, series, kind = "count" }: { title: string; labels: string[]; series: Series[]; kind?: Kind }) {
  const id = useId();
  const [box, W] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const max = niceScale(Math.max(1, ...series.flatMap((s) => s.values.map((v) => Math.max(0, v)))));
  const iw = W - PAD.l - PAD.r, ih = H - PAD.t - PAD.b;
  const n = labels.length;
  const band = iw / Math.max(1, n);
  const bw = Math.min(24, (band - 6) / series.length - 2);
  const colors = series.length > 1 ? PAIR : [SINGLE];
  const cx = (i: number) => PAD.l + band * i + band / 2;
  return (
    <figure className="flex flex-col gap-2" aria-labelledby={id}>
      <figcaption id={id} className="sr-only">{title}</figcaption>
      <Legend series={series} />
      <div ref={box} className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block max-w-full" role="img" aria-label={title} onPointerLeave={() => setHover(null)}>
          <Grid ticks={max.ticks} max={max.max} kind={kind} w={W} />
          {labels.map((_, i) => (
            <g key={i} onPointerEnter={() => setHover(i)}>
              <rect x={PAD.l + band * i} y={PAD.t} width={band} height={ih} fill="transparent" />
              {series.map((s, si) => {
                const v = Math.max(0, s.values[i] ?? 0);
                const h = (v / max.max) * ih;
                const x0 = cx(i) - (series.length * (bw + 2)) / 2 + si * (bw + 2);
                const r = Math.min(4, h / 2, bw / 2);
                const y0 = PAD.t + ih - h;
                // Punta redondeada arriba, base recta.
                const d = h <= 0 ? "" : `M${x0},${PAD.t + ih} L${x0},${y0 + r} Q${x0},${y0} ${x0 + r},${y0} L${x0 + bw - r},${y0} Q${x0 + bw},${y0} ${x0 + bw},${y0 + r} L${x0 + bw},${PAD.t + ih} Z`;
                return d ? <path key={s.name} d={d} fill={colors[si]} opacity={hover === null || hover === i ? 1 : 0.55} /> : null;
              })}
            </g>
          ))}
          <XLabels labels={labels} x={cx} w={W} />
        </svg>
        {hover !== null && (
          <div role="status" className="pointer-events-none absolute top-0 rounded-xl border border-border bg-[#141010]/95 px-3 py-2 text-sm text-foreground shadow"
            style={{ left: `${Math.min(70, Math.max(0, (cx(hover) / W) * 100 - 10))}%` }}>
            <p className="text-muted-foreground">{labels[hover]}</p>
            {series.map((s, si) => (
              <p key={s.name} className="flex items-center gap-2 tabular-nums">
                {series.length > 1 && <span aria-hidden className="inline-block size-2.5 rounded-sm" style={{ background: colors[si] }} />}
                {series.length > 1 ? `${s.name}: ` : ""}{fmt(s.values[hover] ?? 0, kind)}
              </p>
            ))}
          </div>
        )}
      </div>
      <DataTable labels={labels} series={series} kind={kind} caption={title} />
    </figure>
  );
}

/** Embudo: barras horizontales que se van achicando, con el número y el % del total. */
export function FunnelBars({ steps, total }: { steps: { label: string; value: number }[]; total: number }) {
  return (
    <ol className="flex flex-col gap-3">
      {steps.map((s) => {
        const pct = total > 0 ? Math.round((s.value / total) * 100) : 0;
        return (
          <li key={s.label} className="flex flex-col gap-1">
            <div className="flex justify-between text-sm"><span className="text-foreground">{s.label}</span>
              <span className="tabular-nums text-muted-foreground">{s.value} de {total} · {pct}%</span></div>
            <div className="h-3 overflow-hidden rounded-full bg-[#2a2220]" aria-hidden>
              <div className="h-full rounded-full" style={{ width: `${pct}%`, background: SINGLE }} />
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** Proporción de dos partes (online contra manual) en una barra, con leyenda. */
export function SplitBar({ a, b }: { a: { label: string; value: number }; b: { label: string; value: number } }) {
  const total = a.value + b.value;
  const pa = total > 0 ? Math.round((a.value / total) * 100) : 0;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex h-3 gap-[2px] overflow-hidden rounded-full bg-[#2a2220]" aria-hidden>
        {a.value > 0 && <div style={{ width: `${pa}%`, background: PAIR[0] }} />}
        {b.value > 0 && <div style={{ width: `${100 - pa}%`, background: PAIR[1] }} />}
      </div>
      <ul className="flex flex-wrap gap-4 text-sm text-foreground">
        <li className="flex items-center gap-2"><span aria-hidden className="inline-block size-3 rounded-sm" style={{ background: PAIR[0] }} />{a.label}: {a.value} ({total ? pa : 0}%)</li>
        <li className="flex items-center gap-2"><span aria-hidden className="inline-block size-3 rounded-sm" style={{ background: PAIR[1] }} />{b.label}: {b.value} ({total ? 100 - pa : 0}%)</li>
      </ul>
    </div>
  );
}

/** Recarga los datos cada `seconds` mientras la pestaña está a la vista (actividad «en vivo», B5). */
export function AutoRefresh({ seconds = 60 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, seconds * 1000);
    return () => clearInterval(t);
  }, [router, seconds]);
  return null;
}
