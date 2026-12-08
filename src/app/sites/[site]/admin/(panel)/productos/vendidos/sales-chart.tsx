"use client";

import { useState } from "react";
import { formatMoney } from "@/lib/money";

/**
 * Ventas por día (una sola serie: sin leyenda, el título la nombra). Línea de 2 px con
 * área suave, eje recesivo, cruz y globo al pasar el dedo o el mouse, y una tabla
 * equivalente para lectores de pantalla. Los días sin ventas valen 0 (dato real).
 */
export function SalesChart({ days, currency }: { days: { day: string; label: string; total: number }[]; currency: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const w = 640, h = 220, pl = 8, pr = 8, pt = 16, pb = 28;
  const max = Math.max(...days.map((d) => d.total), 1);
  const x = (i: number) => pl + (days.length === 1 ? 0 : (i / (days.length - 1)) * (w - pl - pr));
  const y = (v: number) => pt + (1 - v / max) * (h - pt - pb);
  const pts = days.map((d, i) => [x(i), y(d.total)] as const);
  const line = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  const area = `${line} L${x(days.length - 1)},${h - pb} L${x(0)},${h - pb} Z`;
  const ticks = [0, Math.floor(days.length / 2), days.length - 1].filter((v, i, a) => a.indexOf(v) === i);

  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const rel = ((e.clientX - r.left) / r.width) * w;
    let best = 0;
    for (let i = 1; i < days.length; i++) if (Math.abs(x(i) - rel) < Math.abs(x(best) - rel)) best = i;
    setHover(best);
  };
  const hd = hover !== null ? days[hover] : null;

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${w} ${h}`} className="h-[13rem] w-full" preserveAspectRatio="none" role="img"
        aria-label={`Ventas por día: máximo ${formatMoney(max, currency)}`}>
        <defs>
          <linearGradient id="sales-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#D2BBA9" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#D2BBA9" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.5, 1].map((f) => (
          <line key={f} x1={pl} x2={w - pr} y1={y(max * f)} y2={y(max * f)} stroke="#343231" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        ))}
        <line x1={pl} x2={w - pr} y1={h - pb} y2={h - pb} stroke="#434140" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        <path d={area} fill="url(#sales-fill)" />
        <path d={line} fill="none" stroke="#D2BBA9" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        {hover !== null && (
          <line x1={x(hover)} x2={x(hover)} y1={pt} y2={h - pb} stroke="#B0A59D" strokeWidth="1" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
        )}
        <rect x={0} y={0} width={w} height={h} fill="transparent" onPointerMove={onMove} onPointerLeave={() => setHover(null)} onPointerDown={onMove} />
      </svg>
      {hover !== null && (
        <span aria-hidden className="pointer-events-none absolute size-[9px] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background bg-[#D2BBA9]"
          style={{ left: `${(x(hover) / w) * 100}%`, top: `${(y(days[hover].total) / h) * 13}rem` }} />
      )}
      <div className="flex justify-between text-xs text-muted-foreground">
        {ticks.map((i) => <span key={i}>{days[i].label}</span>)}
      </div>
      {hd && (
        <div role="status" className="pointer-events-none absolute top-0 rounded-xl border border-border bg-[#1a1817]/95 px-3 py-2 text-sm shadow-lg"
          style={{ left: `clamp(0px, calc(${(x(hover!) / w) * 100}% - 4.5rem), calc(100% - 9rem))` }}>
          <span className="block text-muted-foreground">{hd.label}</span>
          <span className="font-semibold text-foreground tabular-nums">{formatMoney(hd.total, currency)}</span>
        </div>
      )}
      <table className="sr-only">
        <caption>Ventas por día</caption>
        <thead><tr><th>Día</th><th>Vendido</th></tr></thead>
        <tbody>{days.map((d) => <tr key={d.day}><td>{d.label}</td><td>{formatMoney(d.total, currency)}</td></tr>)}</tbody>
      </table>
    </div>
  );
}
