import type { Metadata } from "next";
import { PageHeader } from "@/components/panel/panel-ui";
import { can, requirePermission } from "@/lib/auth";
import { weekText } from "@/lib/fixed-times";
import { serverSupabase } from "@/lib/supabase/server";
import { FixedScheduleForm, ProfessionalFixedForm } from "./fixed-times-form";
import { CapacitySection } from "./capacity-form";
import { LoyaltyForm, type LoyaltyProgram } from "./loyalty-form";
import { BookingSettingsForm, type BookingSettings } from "./settings-form";
import { SurchargesSection, type Surcharge } from "./surcharges-form";
import { WinbackForm } from "./winback-form";

export const metadata: Metadata = { title: "Reglas de reservas" };

export default async function BookingSettingsPage({ params }: PageProps<"/sites/[site]/admin/reservas">) {
  const { site } = await params;
  const ctx = await requirePermission(site, "settings.manage", "/admin/reservas");
  const supabase = await serverSupabase();
  const { data, error } = await supabase
    .from("tenant_settings")
    .select("online_booking_enabled, emails_enabled, payments_connected, mercadopago_enabled, transfer_enabled, booking_min_notice_minutes, booking_horizon_days, slot_interval_minutes, booking_hold_minutes, deposit_percent, cancellation_window_hours, credit_expiry_days")
    .eq("tenant_id", ctx.tenantId)
    .single();
  if (error) throw new Error(`No se pudo cargar la configuración: ${error.message}`);
  // «Te extrañamos» va aparte: si la base todavía no tiene la migración, la sección no se muestra.
  const { data: winback } = await supabase.from("tenant_settings").select("winback_enabled, winback_days")
    .eq("tenant_id", ctx.tenantId).maybeSingle();
  // Horarios fijos: igual, si la base todavía no tiene la migración, la sección no se muestra.
  const [{ data: modeRow }, { data: fixedRows, error: fixedError }, { data: pros }] = await Promise.all([
    supabase.from("tenant_settings").select("slot_mode").eq("tenant_id", ctx.tenantId).maybeSingle(),
    supabase.from("fixed_start_times").select("professional_id, weekday, start_minute").eq("tenant_id", ctx.tenantId),
    supabase.from("professionals").select("id, display_name").eq("tenant_id", ctx.tenantId).eq("is_active", true)
      .is("archived_at", null).order("position").order("display_name"),
  ]);
  // Recargos: igual, sin la migración la sección no se muestra.
  const { data: surcharges, error: surchargesError } = await supabase.from("surcharges")
    .select("id, name, percent, weekdays, start_minute, end_minute").eq("tenant_id", ctx.tenantId)
    .is("archived_at", null).order("percent", { ascending: false });
  const { data: rsRow } = await supabase.from("tenant_settings").select("reschedule_surcharge").eq("tenant_id", ctx.tenantId).maybeSingle();
  // Tarjeta de fidelidad (20261202000200): sin la migración, la sección no se muestra.
  const { data: loyalty, error: loyaltyError } = await supabase.from("loyalty_programs")
    .select("enabled, stamps_required, reward_text, stamp_months").eq("tenant_id", ctx.tenantId).maybeSingle();
  // Máximo por horario y turnos sin profesional: sin la migración, la sección no se muestra.
  const [{ data: capRow, error: capError }, { data: capDays }] = await Promise.all([
    supabase.from("tenant_settings").select("max_concurrent, unassigned_enabled").eq("tenant_id", ctx.tenantId).maybeSingle(),
    supabase.from("studio_capacity_days").select("weekday, max_concurrent").eq("tenant_id", ctx.tenantId),
  ]);
  const fixed = modeRow && !fixedError ? {
    mode: (modeRow.slot_mode === "fixed" ? "fixed" : "interval") as "interval" | "fixed",
    rows: (fixedRows ?? []) as { professional_id: string | null; weekday: number; start_minute: number }[],
  } : null;
  return (
    <>
      <PageHeader title="Reglas de reservas" description="Cómo y cuándo pueden reservar las clientas." />
      <div className="glass rounded-[1.1rem] p-5">
        <BookingSettingsForm s={{
          ...(data as Omit<BookingSettings, "payments_ready">),
          payments_ready: (data.mercadopago_enabled && data.payments_connected) || data.transfer_enabled,
        }} fixedAvailable={Boolean(fixed)} />
      </div>
      {fixed && (
        <div className="glass flex flex-col gap-5 rounded-[1.1rem] p-5">
          <FixedScheduleForm mode={fixed.mode} interval={data.slot_interval_minutes}
            week={weekText(fixed.rows.filter((r) => r.professional_id === null))} />
          {fixed.mode === "fixed" && can(ctx, "agenda.manage") && (pros ?? []).length > 0 && (
            <section aria-labelledby="fijos-pro" className="flex flex-col gap-3">
              <h2 id="fijos-pro" className="font-semibold">Horarios fijos por profesional (opcional)</h2>
              {(pros ?? []).map((p) => (
                <ProfessionalFixedForm key={p.id} id={p.id} name={p.display_name}
                  week={weekText(fixed.rows.filter((r) => r.professional_id === p.id))} />
              ))}
            </section>
          )}
        </div>
      )}
      {!surchargesError && surcharges && (
        <div className="glass rounded-[1.1rem] p-5">
          <SurchargesSection items={surcharges as Surcharge[]} rescheduleMode={rsRow?.reschedule_surcharge === "in_studio" ? "in_studio" : "none"} />
        </div>
      )}
      {capRow && !capError && (
        <div className="glass rounded-[1.1rem] p-5">
          <CapacitySection max={capRow.max_concurrent ?? null} unassigned={Boolean(capRow.unassigned_enabled)}
            days={Object.fromEntries(((capDays ?? []) as { weekday: number; max_concurrent: number }[]).map((d) => [d.weekday, d.max_concurrent]))} />
        </div>
      )}
      {!loyaltyError && (
        <div className="glass rounded-[1.1rem] p-5">
          <LoyaltyForm program={(loyalty as LoyaltyProgram | null) ?? null} />
        </div>
      )}
      {winback && (
        <div className="glass rounded-[1.1rem] p-5">
          <WinbackForm enabled={winback.winback_enabled} days={winback.winback_days} />
        </div>
      )}
    </>
  );
}
