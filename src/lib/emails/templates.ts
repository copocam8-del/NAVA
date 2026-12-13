import { formatDateTimeLong, timezoneLabel } from "@/lib/booking-format";
import { contactItems } from "@/lib/contact";
import { formatMoney } from "@/lib/money";

/**
 * Textos de los emails automáticos (Sprint 10 · §10). Puros y testeables: todo dato viene de la
 * base y se ESCAPA antes de ir al HTML. Cada email lleva versión de texto plano.
 */
export type StudioInfo = { name: string; slug: string; timezone: string; contact: Record<string, unknown> | null; brand?: unknown };

export type BookingEmailJob = {
  id: string;
  kind: "booking_confirmed" | "booking_reminder";
  to: string;
  client_name: string;
  code: string;
  starts_at: string;
  ends_at: string;
  service: string;
  professional: string;
  price_minor: number;
  price_is_from: boolean;
  currency: string;
  deposit_minor: number;
  deposit_status: string;
  credit_applied_minor: number;
  cancellation_window_hours: number;
  // Recargo (20261201000500): con la base anterior no viene.
  surcharge_minor?: number;
  surcharge_label?: string | null;
  surcharge_due_in_studio_minor?: number;
  studio: StudioInfo;
};

/** «Te extrañamos»: de una ficha, no de un turno. Lleva el token para darse de baja. */
export type WinbackEmailJob = {
  id: string;
  kind: "winback";
  to: string;
  client_name: string;
  unsubscribe_token: string;
  studio: StudioInfo;
};

/** Lista de espera: se liberó un horario el día que esperaba. */
export type WaitlistEmailJob = {
  id: string;
  kind: "waitlist";
  to: string;
  client_name: string;
  day: string;
  service_id: string;
  service: string;
  professional_id: string | null;
  professional: string | null;
  studio: StudioInfo;
};

export type EmailJob = BookingEmailJob | WinbackEmailJob | WaitlistEmailJob;

export type RenderedEmail = {
  subject: string;
  html: string;
  text: string;
  replyTo: string | null;
  /** Encabezados extra (List-Unsubscribe en los emails que no son de un turno). */
  headers?: Record<string, string>;
};

const esc = (s: unknown) => String(s ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** Link al sitio de la barbería: {slug}.<dominio raíz>. */
export function studioUrl(slug: string, rootDomain: string, path = ""): string {
  const proto = /^localhost(:\d+)?$/.test(rootDomain) ? "http" : "https";
  return `${proto}://${slug}.${rootDomain}${path}`;
}

function firstName(full: string): string {
  return (full || "").trim().split(/\s+/)[0] || "";
}

export function renderEmail(job: EmailJob, rootDomain: string, now = new Date()): RenderedEmail {
  if (job.kind === "winback") return renderWinback(job, rootDomain);
  if (job.kind === "waitlist") return renderWaitlist(job, rootDomain);
  return renderBooking(job, rootDomain, now);
}

/** Link para dejar de recibir «Te extrañamos» (pantalla con botón: abrirlo no da de baja). */
export function unsubscribeUrl(slug: string, rootDomain: string, token: string): string {
  return studioUrl(slug, rootDomain, `/emails/baja?t=${encodeURIComponent(token)}`);
}

/** "lunes 7 de diciembre" (el día es una fecha de la barbería, sin hora). */
function dayLong(ymd: string): string {
  return new Intl.DateTimeFormat("es-AR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" })
    .format(new Date(`${ymd}T12:00:00Z`)).replace(",", "");
}

/** Link al paso «elegí horario» de ese servicio, barbero (o cualquiera) y día. */
export function waitlistBookUrl(job: Pick<WaitlistEmailJob, "studio" | "service_id" | "professional_id" | "day">, rootDomain: string): string {
  const q = new URLSearchParams({ p: job.professional_id ?? "any", dia: job.day });
  return studioUrl(job.studio.slug, rootDomain, `/reservar/${job.service_id}?${q.toString()}`);
}

function renderWaitlist(job: WaitlistEmailJob, rootDomain: string): RenderedEmail {
  const studio = job.studio.name;
  const name = firstName(job.client_name);
  const day = dayLong(job.day);
  const book = waitlistBookUrl(job, rootDomain);
  const leave = studioUrl(job.studio.slug, rootDomain, "/mis-turnos");
  const emailContact = contactItems(job.studio.contact).find((c) => c.key === "email");
  const subject = `Se liberó un horario en ${studio}`;
  const intro = `${name ? `Hola ${name}, se` : "Se"} liberó un horario para ${job.service}${job.professional ? ` con ${job.professional}` : ""} el ${day}.`;
  const body = "Los horarios que se liberan los toma la primera que reserva: si te sirve, reservalo ahora.";
  const text = [
    intro, "", body, "",
    `Reservar: ${book}`, "",
    `Te escribimos porque te anotaste en la lista de espera. Para salir de la lista: ${leave} («Mis turnos»).`,
    "Este es un email automático de NAVA, la plataforma de reservas de la barbería.",
  ].join("\n");
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;background:#0b0b0a;color:#f0e8e1;font-family:Outfit,Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0b0b0a"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#1a1817;border:1px solid #343231;border-radius:16px">
<tr><td style="padding:24px">
<p style="margin:0 0 6px;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#ceb7a4">${esc(studio)}</p>
<h1 style="margin:0 0 16px;font-size:22px;font-weight:normal;color:#f3e7de">Se liberó un horario</h1>
<p style="margin:0 0 12px;font-size:15px;line-height:1.5">${esc(intro)}</p>
<p style="margin:0 0 16px;font-size:15px;line-height:1.5">${esc(body)}</p>
<p style="margin:20px 0"><a href="${esc(book)}" style="display:inline-block;background:#d3bba6;color:#201e1d;text-decoration:none;padding:12px 20px;border-radius:999px;font-weight:bold">Reservar</a></p>
<p style="margin:16px 0 0;font-size:12px;color:#988d84">Te escribimos porque te anotaste en la lista de espera de ${esc(studio)}. <a href="${esc(leave)}" style="color:#988d84">Salir de la lista</a> desde «Mis turnos». Email automático de NAVA.</p>
</td></tr></table></td></tr></table></body></html>`;
  return { subject, html, text, replyTo: emailContact?.value ?? null };
}

function renderWinback(job: WinbackEmailJob, rootDomain: string): RenderedEmail {
  const studio = job.studio.name;
  const name = firstName(job.client_name);
  const book = studioUrl(job.studio.slug, rootDomain, "/reservar");
  const unsubscribe = unsubscribeUrl(job.studio.slug, rootDomain, job.unsubscribe_token);
  const contact = contactItems(job.studio.contact);
  const wa = contact.find((c) => c.key === "whatsapp");
  const emailContact = contact.find((c) => c.key === "email");
  const subject = `Te extrañamos en ${studio}`;
  const intro = `${name ? `Hola ${name}, hace` : "Hace"} un tiempo que no te vemos por ${studio} y queríamos saludarte.`;
  const body = "Cuando quieras darte un mimo, tenemos turnos disponibles. Reservás en un minuto desde nuestro sitio.";

  const text = [
    intro, "", body, "",
    `Reservar un turno: ${book}`,
    ...(wa ? [`WhatsApp de la barbería: ${wa.value}`] : []),
    "",
    `Si no querés recibir más estos emails de ${studio}: ${unsubscribe}`,
    "Este es un email automático de NAVA, la plataforma de reservas de la barbería.",
  ].join("\n");

  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;background:#0b0b0a;color:#f0e8e1;font-family:Outfit,Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0b0b0a"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#1a1817;border:1px solid #343231;border-radius:16px">
<tr><td style="padding:24px">
<p style="margin:0 0 6px;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#ceb7a4">${esc(studio)}</p>
<h1 style="margin:0 0 16px;font-size:22px;font-weight:normal;color:#f3e7de">Te extrañamos</h1>
<p style="margin:0 0 12px;font-size:15px;line-height:1.5">${esc(intro)}</p>
<p style="margin:0 0 16px;font-size:15px;line-height:1.5">${esc(body)}</p>
<p style="margin:20px 0"><a href="${esc(book)}" style="display:inline-block;background:#d3bba6;color:#201e1d;text-decoration:none;padding:12px 20px;border-radius:999px;font-weight:bold">Reservar un turno</a></p>
${wa?.href ? `<p style="margin:0 0 8px;font-size:14px"><a href="${esc(wa.href)}" style="color:#f0e8e1">WhatsApp de la barbería: ${esc(wa.value)}</a></p>` : ""}
<p style="margin:16px 0 0;font-size:12px;color:#988d84">Email automático de NAVA, la plataforma de reservas de ${esc(studio)}. <a href="${esc(unsubscribe)}" style="color:#988d84">No quiero recibir más estos emails</a>.</p>
</td></tr></table></td></tr></table></body></html>`;

  return { subject, html, text, replyTo: emailContact?.value ?? null, headers: { "List-Unsubscribe": `<${unsubscribe}>` } };
}

function renderBooking(job: BookingEmailJob, rootDomain: string, now: Date): RenderedEmail {
  const tz = job.studio.timezone;
  const when = formatDateTimeLong(job.starts_at, tz);
  const money = (m: number) => formatMoney(Number(m), job.currency);
  const contact = contactItems(job.studio.contact);
  const address = contact.find((c) => c.key === "address");
  const wa = contact.find((c) => c.key === "whatsapp");
  const emailContact = contact.find((c) => c.key === "email");
  const link = studioUrl(job.studio.slug, rootDomain, `/reserva/${job.code}`);
  const paidDeposit = job.deposit_status === "paid" || job.deposit_status === "paid_offline" ? Number(job.deposit_minor) : 0;
  const noDeposit = job.deposit_status === "not_required";
  const balance = Math.max(0, Number(job.price_minor) - paidDeposit);
  const deadline = new Date(new Date(job.starts_at).getTime() - Number(job.cancellation_window_hours) * 3_600_000);
  const canStillCancel = deadline > now;

  const name = firstName(job.client_name);
  const reminder = job.kind === "booking_reminder";
  const subject = reminder
    ? `Mañana: tu turno en ${job.studio.name}`
    : `Turno confirmado en ${job.studio.name}`;
  const intro = reminder
    ? `${name ? `Hola ${name}, te` : "Te"} recordamos tu turno en ${job.studio.name}.`
    : `${name ? `Hola ${name}, tu` : "Tu"} turno en ${job.studio.name} está confirmado.`;

  const rows: [string, string][] = [
    ["Servicio", job.service],
    ["Con", job.professional],
    ["Cuándo", `${when} (${timezoneLabel(tz)})`],
    ...(address ? [["Dónde", address.value] as [string, string]] : []),
    ["Seña", noDeposit ? "No pide seña" : paidDeposit > 0 ? `${money(paidDeposit)} pagada` : "—"],
    ...(Number(job.surcharge_due_in_studio_minor ?? 0) > 0
      ? [["Recargo", `${money(Number(job.surcharge_due_in_studio_minor))}${job.surcharge_label ? ` (${job.surcharge_label})` : ""}, se abona en la barbería`] as [string, string]]
      : Number(job.surcharge_minor ?? 0) > 0
      ? [["Recargo", `${money(Number(job.surcharge_minor))}${job.surcharge_label ? ` (${job.surcharge_label})` : ""}, incluido en el precio`] as [string, string]]
      : []),
    ["Saldo en la barbería", `${job.price_is_from ? "desde " : ""}${money(balance)}`],
  ];
  const policy = noDeposit
    ? "Este turno no pide seña: si no podés venir, cancelalo o cambiá el día desde tu reserva, sin costo."
    : Number(job.cancellation_window_hours) > 0
    ? canStillCancel
      ? `Si no podés venir, cancelá o reprogramá antes del ${formatDateTimeLong(deadline, tz)} y conservás la seña. Después de ese momento, la seña se pierde.`
      : "Ya pasó el plazo para cancelar conservando la seña. Si no podés venir, avisale a la barbería."
    : "Si no podés venir, avisale a la barbería.";

  const text = [
    intro, "",
    ...rows.map(([k, v]) => `${k}: ${v}`), "",
    policy, "",
    `Ver mi turno: ${link}`,
    ...(wa ? [`WhatsApp de la barbería: ${wa.value}`] : []),
    "", `Código de reserva: ${job.code}`,
    "Este es un email automático de NAVA, la plataforma de reservas de la barbería.",
  ].join("\n");

  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;background:#0b0b0a;color:#f0e8e1;font-family:Outfit,Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0b0b0a"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#1a1817;border:1px solid #343231;border-radius:16px">
<tr><td style="padding:24px">
<p style="margin:0 0 6px;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#ceb7a4">${esc(job.studio.name)}</p>
<h1 style="margin:0 0 16px;font-size:22px;font-weight:normal;color:#f3e7de">${esc(reminder ? "Te esperamos" : "Turno confirmado")}</h1>
<p style="margin:0 0 16px;font-size:15px;line-height:1.5">${esc(intro)}</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;font-size:15px;line-height:1.5">
${rows.map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#b5a89e;vertical-align:top;white-space:nowrap">${esc(k)}</td><td style="padding:4px 0">${esc(v)}</td></tr>`).join("\n")}
</table>
<p style="margin:16px 0;font-size:14px;line-height:1.5;color:#e4d9d1">${esc(policy)}</p>
<p style="margin:20px 0"><a href="${esc(link)}" style="display:inline-block;background:#d3bba6;color:#201e1d;text-decoration:none;padding:12px 20px;border-radius:999px;font-weight:bold">Ver mi turno</a></p>
${wa?.href ? `<p style="margin:0 0 8px;font-size:14px"><a href="${esc(wa.href)}" style="color:#f0e8e1">WhatsApp de la barbería: ${esc(wa.value)}</a></p>` : ""}
<p style="margin:16px 0 0;font-size:12px;color:#988d84">Código de reserva: ${esc(job.code)}. Email automático de NAVA, la plataforma de reservas de ${esc(job.studio.name)}.</p>
</td></tr></table></td></tr></table></body></html>`;

  return { subject, html, text, replyTo: emailContact?.value ?? null };
}
