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
    const circle = "flex size-[4.6rem] items-center justify-center overflow-hidden rounded-full border border-[#3a3633]";
    const item = "flex flex-col items-center gap-2 rounded-[3px] p-2 text-center hover:bg-white/[0.03] focus-visible:outline-2 focus-visible:outline-ring";
    return (
      <ScreenShell slug={studio.slug} title="Elegí tu barbero" subtitle={service.name} back="/reservar">
        {options.length === 0 ? (
          <p className="text-[var(--site-muted)]">Por ahora nadie atiende este servicio online.</p>
        ) : (
          <ul className="grid grid-cols-3 gap-x-2 gap-y-4">
            {(options.length > 1 || ctx.unassigned_enabled) && (
              <li>
                <Link href={stepUrl(service.id, { pro: "any" })} className={item}>
                  <span aria-hidden className={circle}>
                    <Users strokeWidth={1.2} className="size-7 text-primary" />
                  </span>
                  {/* Con turnos sin barbero, el turno queda sin asignar: lo atiende el que esté libre */}
                  <span className="text-[0.9rem] leading-tight text-foreground">
                    {ctx.unassigned_enabled ? "Cualquier barbero" : "Cualquiera disponible"}
                  </span>
                  <span className="text-[0.78rem] leading-tight text-[var(--site-muted)]">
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
                    <span className="text-[0.9rem] leading-tight [overflow-wrap:anywhere] text-foreground">{o.display_name}</span>
                    <span className="text-[0.78rem] leading-tight text-[var(--site-muted)]">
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

  // ---- Paso 3: día y horario (diseño A: días en texto con filete, horarios en grilla de casillas finas) -----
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
      title="Elegí tu horario"
      subtitle={`${service.name} · ${who}`}
      back={stepUrl(service.id)}
      nav={false}
      right={moreDays ? (
        <Link href={moreDays} aria-label="Ver más días" title="Más días" className={iconBtn}>
          <CalendarDays aria-hidden strokeWidth={1.5} className="size-6" />
        </Link>
      ) : undefined}
    >
      <nav aria-label="Días" className="-mx-8 flex items-end gap-1 overflow-x-auto border-b border-[var(--site-line)] px-8 [scrollbar-width:none]">
        {prevFrom && (
          <Link href={`/reservar/${service.id}?${new URLSearchParams({ p: pro, ...(prevFrom !== today ? { desde: prevFrom } : {}) }).toString()}`}
            aria-label="Días anteriores" className="flex h-[3.9rem] w-8 shrink-0 items-center justify-center text-[var(--site-muted)] hover:text-foreground">
            <ChevronLeft aria-hidden strokeWidth={1.3} className="size-5" />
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
              className={`-mb-px flex h-[3.9rem] w-[2.85rem] shrink-0 flex-col items-center justify-center gap-1.5 border-b tabular-nums ${
                isSel ? "border-primary text-primary" : empty ? "border-transparent text-foreground/35" : "border-transparent text-foreground hover:text-primary"
              }`}
            >
              <span className={`text-[0.7rem] leading-none tracking-[0.06em] ${isSel || empty ? "" : "text-[var(--site-muted)]"}`}>{chip.weekday}</span>
              <span className="text-[1.3rem] leading-none font-light">{chip.day}</span>
            </Link>
          );
        })}
        {moreDays && (
          <Link href={moreDays} className="flex h-[3.9rem] shrink-0 items-center px-2 text-[0.8rem] whitespace-nowrap text-[var(--site-muted)] hover:text-foreground">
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
            <p className="text-[0.8rem] text-[var(--site-muted)]">
              {formatDuration(chosen.duration_minutes)} · {formatPrice(chosen.price_minor, service.price_is_from, ctx.currency)} · {chosen.requires_deposit !== false ? `seña ${formatMoney(chosen.deposit_minor, ctx.currency)}` : "sin seña"}
            </p>
          )}
          <section aria-labelledby="horarios" className="mt-2 flex flex-col gap-4">
            <h2 id="horarios" className="site-label">{formatDayShort(selected)}</h2>
            <ul className="grid grid-cols-3 gap-2.5">
              {slots.map((s) => {
                const on = s === hora;
                return (
                  <li key={s}>
                    <Link
                      href={withFrom({ dia: selected, hora: s })}
                      aria-current={on ? "true" : undefined}
                      scroll={false}
                      className={`flex h-[2.9rem] items-center justify-center rounded-[3px] border text-[0.97rem] tabular-nums ${
                        on ? "champagne border-transparent font-medium" : "border-[#2a2725] text-foreground hover:border-primary"
                      }`}
                    >
                      {formatTime(s, ctx.timezone)}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
          <div className="sticky bottom-0 -mx-8 mt-auto bg-[#0b0b0a] px-8 pt-4 pb-[max(env(safe-area-inset-bottom),1.25rem)]">
            {hora ? (
              <Link href={confirmUrl(service.id, pro, hora)} className="champagne flex h-[3.4rem] items-center justify-center text-[0.92rem] font-medium tracking-[0.1em] uppercase hover:brightness-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                Confirmar turno · {formatTime(hora, ctx.timezone)}
              </Link>
            ) : (
              <span aria-disabled="true" className="flex h-[3.4rem] items-center justify-center rounded-[3px] border border-[#2a2725] text-[0.92rem] tracking-[0.1em] text-[var(--site-muted)] uppercase">
                Elegí un horario
              </span>
            )}
          </div>
        </>
      )}
    </ScreenShell>
  );
}
