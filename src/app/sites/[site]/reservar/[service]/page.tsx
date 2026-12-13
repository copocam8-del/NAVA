import type { Metadata } from "next";
import { CalendarDays, ChevronLeft, Users } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { InitialsAvatar } from "@/components/cleo/ui";
import { ScreenShell } from "@/components/site/screen-shell";
import { TimezoneNote } from "@/components/site/timezone-note";
import { WaitlistOffer } from "@/components/site/waitlist-offer";
import { getUser } from "@/lib/auth";
import { getAvailableDays, getAvailableSlots, getBookingContext, getServiceOptions } from "@/lib/booking-data";
import {
  addDays,
  confirmUrl,
  formatDayChip,
  formatDayShort,
  formatTime,
  isYmd,
  parseProChoice,
  stepUrl,
  timezoneLabel,
  ymdIn,
} from "@/lib/booking-format";
import { catalogPhotoUrl } from "@/lib/catalog-photo";
import { formatMoney, formatPrice } from "@/lib/money";
import { getPublicCatalog, getStudio } from "@/lib/studio";
import { formatDuration } from "@/lib/time";

export const metadata: Metadata = { title: "Reservar" };

const DAYS_PER_PAGE = 14;

// Paso 2 (barbero) y paso 3 (día y horario), según los parámetros de la URL.
export default async function BookStep2and3({ params, searchParams }: PageProps<"/sites/[site]/reservar/[service]">) {
  const { site, service: serviceParam } = await params;
  const sp = await searchParams;
  const studio = await getStudio(site);
  if (!studio) notFound();
  const serviceId = z.uuid().safeParse(serviceParam);
  if (!serviceId.success) notFound();

  const [ctx, catalog] = await Promise.all([getBookingContext(studio.slug), getPublicCatalog(studio.slug)]);
  if (!ctx?.online_booking_enabled) redirect("/reservar");
  const service = catalog?.services.find((s) => s.id === serviceId.data);
  if (!service) notFound();

  const options = await getServiceOptions(studio.slug, service.id);
  const pro = parseProChoice(sp.p);

  // ---- Paso 2: barbero (como la primera referencia: fotos redondas o iniciales, nombre debajo) ----------
  if (!pro) {
    const minPrice = Math.min(...options.map((o) => o.price_minor));
    const varies = new Set(options.map((o) => o.price_minor)).size > 1;
    const circle = "flex size-[4.6rem] items-center justify-center overflow-hidden rounded-full border border-[#3a3633] bg-[#151413]";
    const item = "flex flex-col items-center gap-2 rounded-[0.8rem] p-2 text-center hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-ring";
    return (
      <ScreenShell slug={studio.slug} title="Elegí tu barbero" subtitle={service.name} back="/reservar">
        {options.length === 0 ? (
          <p className="glass rounded-[0.8rem] p-5 text-foreground">Por ahora nadie atiende este servicio online.</p>
        ) : (
          <ul className="grid grid-cols-3 gap-x-2 gap-y-4">
            {(options.length > 1 || ctx.unassigned_enabled) && (
              <li>
                <Link href={stepUrl(service.id, { pro: "any" })} className={item}>
                  <span aria-hidden className={circle}>
                    <Users strokeWidth={1.3} className="size-8 text-[var(--decor-icon,#eee2d9)]" />
                  </span>
                  {/* Con turnos sin barbero, el turno queda sin asignar: lo atiende el que esté libre */}
                  <span className="text-[0.9rem] leading-tight font-semibold text-foreground">
                    {ctx.unassigned_enabled ? "Cualquier barbero" : "Cualquiera disponible"}
                  </span>
                  <span className="text-[0.78rem] leading-tight text-[#aaa29b]">
                    {ctx.unassigned_enabled
                      ? formatPrice(service.price_minor, service.price_is_from, ctx.currency)
                      : formatPrice(minPrice, varies || service.price_is_from, ctx.currency)}
                  </span>
                </Link>
              </li>
            )}
            {options.map((o) => {
              const photo = catalogPhotoUrl(o.photo_path);
              return (
                <li key={o.professional_id}>
                  <Link href={stepUrl(service.id, { pro: o.professional_id })} className={item}>
                    {photo ? (
                      // eslint-disable-next-line @next/next/no-img-element -- foto del Storage público, ya comprimida
                      <img src={photo} alt="" className={`${circle} object-cover`} />
                    ) : (
                      <InitialsAvatar name={o.display_name} className="size-[4.6rem] text-xl" />
                    )}
                    <span className="text-[0.9rem] leading-tight font-semibold [overflow-wrap:anywhere] text-foreground">{o.display_name}</span>
                    <span className="text-[0.78rem] leading-tight text-[#aaa29b]">
                      {formatPrice(o.price_minor, service.price_is_from, ctx.currency)} · {formatDuration(o.duration_minutes)}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </ScreenShell>
    );
  }

  // ---- Paso 3: día y horario (como «Turnos» de pantallas-2) -------------------------------------------
  const proId = pro === "any" ? null : pro;
  const chosen = options.find((o) => o.professional_id === proId);
  if (proId && !chosen) notFound();

  const today = ymdIn(new Date(), ctx.timezone);
  const from = isYmd(sp.desde) && sp.desde >= today ? sp.desde : today;
  const days = await getAvailableDays(studio.slug, service.id, proId, from, DAYS_PER_PAGE);
  const selected = isYmd(sp.dia) ? sp.dia : days.find((d) => d.slots > 0)?.day;
  const [slots, user] = await Promise.all([selected ? getAvailableSlots(studio.slug, service.id, proId, selected) : Promise.resolve([]), getUser()]);
  const horizonEnd = addDays(today, ctx.booking_horizon_days);
  const nextFrom = addDays(from, DAYS_PER_PAGE);
  const prevFrom = from > today ? (addDays(from, -DAYS_PER_PAGE) < today ? today : addDays(from, -DAYS_PER_PAGE)) : null;
  const withFrom = (extra: Record<string, string>) => {
    const q = new URLSearchParams({ p: pro, ...extra });
    if (from !== today) q.set("desde", from);
    return `/reservar/${service.id}?${q.toString()}`;
  };
  // Horario elegido: solo uno de los libres de ese día (si no, ninguno). Confirmar va al paso 4 de siempre.
  const hora = typeof sp.hora === "string" && slots.includes(sp.hora) ? sp.hora : null;
  const who = chosen ? chosen.display_name : ctx.unassigned_enabled ? "Cualquier barbero" : "Cualquiera disponible";
  const moreDays = nextFrom < horizonEnd
    ? `/reservar/${service.id}?${new URLSearchParams({ p: pro, desde: nextFrom }).toString()}`
    : null;
  const iconBtn = "flex size-11 items-center justify-center rounded-full text-foreground hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-ring";

  return (
    <ScreenShell
      slug={studio.slug}
      title="Turnos"
      subtitle={`${service.name} · ${who}`}
      back={stepUrl(service.id)}
      nav={false}
      right={moreDays ? (
        <Link href={moreDays} aria-label="Ver más días" title="Más días" className={iconBtn}>
          <CalendarDays aria-hidden strokeWidth={1.5} className="size-6" />
        </Link>
      ) : undefined}
    >
      <nav aria-label="Días" className="-mx-[1.7rem] flex gap-[0.45rem] overflow-x-auto px-[1.7rem] pb-1 [scrollbar-width:none]">
        {prevFrom && (
          <Link href={`/reservar/${service.id}?${new URLSearchParams({ p: pro, ...(prevFrom !== today ? { desde: prevFrom } : {}) }).toString()}`}
            aria-label="Días anteriores" className="flex h-[3.9rem] w-9 shrink-0 items-center justify-center rounded-[0.55rem] bg-[#141312] text-foreground hover:bg-[#1c1b19]">
            <ChevronLeft aria-hidden strokeWidth={1.8} className="size-5" />
          </Link>
        )}
        {days.map((d) => {
          const isSel = d.day === selected;
          const empty = d.slots === 0;
          const chip = formatDayChip(d.day);
          return (
            <Link
              key={d.day}
              href={withFrom({ dia: d.day })}
              aria-current={isSel ? "date" : undefined}
              aria-label={`${formatDayShort(d.day)}${empty ? " (sin lugar)" : ` (${d.slots} horarios)`}`}
              className={`flex h-[3.9rem] w-[2.6rem] shrink-0 flex-col items-center justify-center gap-0.5 rounded-[0.55rem] tabular-nums ${
                isSel ? "champagne font-semibold" : empty ? "bg-[#100f0e] text-foreground/40" : "bg-[#141312] text-foreground hover:bg-[#1c1b19]"
              }`}
            >
              <span className={`text-[0.72rem] leading-none ${isSel ? "" : empty ? "" : "text-[#aaa29b]"}`}>{chip.weekday}</span>
              <span className="text-[1rem] leading-none font-semibold">{chip.day}</span>
            </Link>
          );
        })}
        {moreDays && (
          <Link href={moreDays} className="flex h-[3.9rem] shrink-0 items-center rounded-[0.55rem] bg-[#141312] px-3 text-[0.8rem] text-foreground hover:bg-[#1c1b19]">
            Más días
          </Link>
        )}
      </nav>
      <TimezoneNote timezone={ctx.timezone} label={timezoneLabel(ctx.timezone)} />

      {!selected ? (
        <p className="text-foreground">No hay horarios libres en estos días. Probá con «Más días» o con otro barbero.</p>
      ) : slots.length === 0 ? (
        <div className="flex flex-col gap-3">
          <p className="text-foreground">Ese día no quedan horarios libres.</p>
          {user ? (
            <WaitlistOffer serviceId={service.id} professionalId={proId} day={selected} dayLabel={formatDayShort(selected)} />
          ) : (
            <p className="text-sm text-muted-foreground">
              <Link href={`/ingresar?next=${encodeURIComponent(withFrom({ dia: selected }))}`} className="text-foreground underline underline-offset-4">Ingresá</Link>{" "}
              para anotarte en la lista de espera de ese día.
            </p>
          )}
        </div>
      ) : (
        <>
          {chosen && (
            <p className="text-[0.8rem] text-[#aaa29b]">
              {formatDuration(chosen.duration_minutes)} · {formatPrice(chosen.price_minor, service.price_is_from, ctx.currency)} · {chosen.requires_deposit !== false ? `seña ${formatMoney(chosen.deposit_minor, ctx.currency)}` : "sin seña"}
            </p>
          )}
          {/* Horarios en columna a la izquierda y el sillón a la derecha (sin texto encima) */}
          <section aria-labelledby="horarios" className="relative mt-1 min-h-[29.9rem]">
            {/* eslint-disable-next-line @next/next/no-img-element -- foto fija de public/ */}
            <img data-decor="foto" src="/fondos/turnos.webp" alt="" aria-hidden className="nava-turnos-photo" />
            <h2 id="horarios" className="sr-only">Horarios del {formatDayShort(selected)}</h2>
            <ul className="relative flex w-[50%] flex-col gap-[0.45rem]">
              {slots.map((s) => {
                const on = s === hora;
                return (
                  <li key={s}>
                    <Link
                      href={withFrom({ dia: selected, hora: s })}
                      aria-current={on ? "true" : undefined}
                      scroll={false}
                      className={`flex h-[2.8rem] items-center justify-center rounded-[0.6rem] text-[0.97rem] font-medium tabular-nums ${
                        on ? "champagne" : "bg-[#141312] text-foreground hover:bg-[#1c1b19]"
                      }`}
                    >
                      {formatTime(s, ctx.timezone)}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
          <div className="sticky bottom-0 -mx-[1.7rem] mt-2 bg-background px-[1.7rem] pt-3 pb-[max(env(safe-area-inset-bottom),0.75rem)]">
            {hora ? (
              <Link href={confirmUrl(service.id, pro, hora)} className="champagne flex h-[3.3rem] items-center justify-center rounded-full text-[1.06rem] font-medium hover:brightness-105 focus-visible:outline-2 focus-visible:outline-ring">
                Confirmar turno
              </Link>
            ) : (
              <span aria-disabled="true" className="champagne flex h-[3.3rem] items-center justify-center rounded-full text-[1.06rem] font-medium opacity-45">
                Elegí un horario
              </span>
            )}
          </div>
        </>
      )}
    </ScreenShell>
  );
}
