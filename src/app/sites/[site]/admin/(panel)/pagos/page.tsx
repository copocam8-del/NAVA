import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/panel/panel-ui";
import { can, requireStaff } from "@/lib/auth";
import { formatDateTimeLong } from "@/lib/booking-format";
import { paymentsConfig } from "@/lib/payments/config";
import { serverSupabase } from "@/lib/supabase/server";
import { formatCbu, type TransferAccount } from "@/lib/transfer";
import { PaymentMethodsForm, TransferAccountForm } from "./methods-forms";
import { ConnectButton, DisconnectButton } from "./payments-buttons";

export const metadata: Metadata = { title: "Medios de pago" };

type Methods = {
  mercadopago_enabled: boolean;
  transfer_enabled: boolean;
  payments_connected: boolean;
  ready: boolean;
  online_booking_enabled: boolean;
  account: (TransferAccount & { updated_at: string }) | null;
};

type Status = {
  status: "connected" | "needs_reconnect" | null;
  mp_nickname: string | null;
  live_mode: boolean | null;
  connected_at: string | null;
  connected_by_name: string | null;
  token_expires_at: string | null;
  last_error: string | null;
  pending_online: number;
  online_booking_enabled: boolean;
};

const ERRORS: Record<string, string> = {
  cancelado: "No se completó la conexión en Mercado Pago. Podés probar de nuevo cuando quieras.",
  vencido: "La conexión venció o ya se usó. Tocá «Conectar Mercado Pago» de nuevo.",
  permiso: "Solo el dueño puede conectar Mercado Pago.",
  otra_cuenta: "Esa cuenta de Mercado Pago ya está conectada a otra barbería. Usá la cuenta de esta barbería.",
  pais: "La cuenta de Mercado Pago tiene que ser de Argentina.",
  sin_renovacion: "Mercado Pago no dio permiso para mantener la conexión activa. Probá de nuevo; si sigue, avisanos.",
  mercadopago: "Mercado Pago no respondió bien. Probá de nuevo en unos minutos.",
  no_configurado: "Mercado Pago todavía no está disponible. Avisanos y lo activamos.",
  error: "Algo salió mal al guardar la conexión. Probá de nuevo en unos minutos.",
};

export default async function PaymentsPage({ params, searchParams }: PageProps<"/sites/[site]/admin/pagos">) {
  const { site } = await params;
  const q = await searchParams;
  const ctx = await requireStaff(site, "/admin/pagos");
  const canManage = can(ctx, "payments.manage");
  if (!canManage && !can(ctx, "settings.manage")) notFound();

  const supabase = await serverSupabase();
  const [{ data, error }, { data: mdata, error: merror }] = await Promise.all([
    supabase.rpc("get_payments_status", { p_tenant: ctx.tenantId }),
    supabase.rpc("get_payment_methods", { p_tenant: ctx.tenantId }),
  ]);
  if (error || merror) throw new Error(`No se pudo leer el estado de pagos: ${(error ?? merror)?.code}`);
  const s = (data as Status[])[0];
  const m = mdata as Methods;
  const tz = ctx.studio.timezone;
  const available = Boolean(paymentsConfig());
  const errorMsg = typeof q.error === "string" ? (ERRORS[q.error] ?? ERRORS.error) : null;
  const okMsg = q.ok === "conectado" ? "¡Listo! Mercado Pago quedó conectado. Ya podés activar las reservas online en «Reservas»." : null;

  return (
    <>
      <PageHeader
        title="Medios de pago"
        description="Cómo te pagan los clientes la seña de las reservas online y las compras de la tienda."
        action={can(ctx, "cash.read") ? { href: "/admin/pagos/movimientos", label: "Ver pagos de Mercado Pago" } : undefined}
      />
      {errorMsg && <p role="alert" className="rounded-2xl border border-[#8d4d49] bg-status-cancel/70 p-3.5 text-status-cancel-foreground text-sm text-destructive">{errorMsg}</p>}
      {okMsg && <p role="status" className="rounded-2xl border border-border bg-[#1d1716]/85 p-3.5 text-sm text-foreground">{okMsg}</p>}

      <section aria-labelledby="medios" className="flex flex-col gap-4 glass rounded-[1.1rem] p-5">
        <h2 id="medios" className="font-semibold text-card-foreground">Qué medios ofrecés</h2>
        {canManage ? (
          <PaymentMethodsForm mercadopago={m.mercadopago_enabled} transfer={m.transfer_enabled}
            mpConnected={m.payments_connected} hasAccount={Boolean(m.account)} />
        ) : (
          <p className="text-sm text-card-foreground">
            {m.mercadopago_enabled && m.transfer_enabled ? "Mercado Pago y transferencia (el cliente elige)."
              : m.mercadopago_enabled ? "Solo Mercado Pago." : m.transfer_enabled ? "Solo transferencia." : "Ninguno: las reservas online y la tienda están apagadas."}
            {" "}Solo el dueño puede cambiarlos.
          </p>
        )}
        {!m.ready && (
          <p className="text-sm text-muted-foreground">
            Mientras no haya un medio listo (Mercado Pago conectado o transferencia con los datos cargados), las reservas online y la tienda
            quedan apagadas.
          </p>
        )}
      </section>

      <section aria-labelledby="mp" className="flex flex-col gap-4 glass rounded-[1.1rem] p-5">
        <h2 id="mp" className="font-semibold text-card-foreground">Mercado Pago</h2>
        {s?.status === "connected" && (
          <>
            <div className="flex flex-col gap-1">
              <p className="font-semibold text-card-foreground">
                Conectado{s.mp_nickname ? <> como <span className="break-all">{s.mp_nickname}</span></> : null}
              </p>
              {s.live_mode === false && (
                <p className="text-sm font-medium text-destructive">Cuenta de prueba: los pagos no son reales.</p>
              )}
              {s.connected_at && (
                <p className="text-sm text-muted-foreground">
                  Desde el {formatDateTimeLong(s.connected_at, tz)}{s.connected_by_name ? ` · lo conectó ${s.connected_by_name}` : ""}
                </p>
              )}
              <p className="text-sm text-muted-foreground">
                La conexión se renueva sola. Las reservas online están {s.online_booking_enabled ? "activadas" : "apagadas (se activan en «Reservas»)"}.
              </p>
            </div>
            {canManage && <DisconnectButton pendingOnline={s.pending_online} />}
          </>
        )}

        {s?.status === "needs_reconnect" && (
          <>
            <div className="flex flex-col gap-1">
              <p className="font-semibold text-destructive">Hay que volver a conectar Mercado Pago</p>
              <p className="text-sm text-muted-foreground">
                Mercado Pago dejó de darnos acceso a la cuenta{s.mp_nickname ? ` ${s.mp_nickname}` : ""} (por ejemplo, si se quitó
                el permiso desde Mercado Pago). Mientras tanto no se pueden cobrar señas y las reservas online están apagadas.
              </p>
            </div>
            {canManage && <ConnectButton disabled={!available} label="Volver a conectar" />}
            {canManage && <DisconnectButton pendingOnline={s.pending_online} />}
          </>
        )}

        {!s?.status && (
          <>
            <div className="flex flex-col gap-2 text-sm text-card-foreground">
              <p className="font-semibold">Mercado Pago no está conectado</p>
              <ul className="list-disc pl-5 text-muted-foreground">
                <li>La plata de cada seña va directo a la cuenta de Mercado Pago de la barbería.</li>
                <li>Mercado Pago cobra su comisión de cada pago, como en cualquier cobro con su cuenta.</li>
                <li>Las reservas se confirman solas cuando Mercado Pago aprueba el pago.</li>
                <li>Te va a pedir que inicies sesión con la cuenta de la barbería y que autorices la conexión.</li>
              </ul>
            </div>
            {canManage ? (
              <ConnectButton disabled={!available} label="Conectar Mercado Pago" />
            ) : (
              <p className="text-sm text-muted-foreground">Solo el dueño puede conectar la cuenta.</p>
            )}
            {canManage && !available && (
              <p className="text-sm text-muted-foreground">Mercado Pago todavía no está disponible. Avisanos y lo activamos.</p>
            )}
          </>
        )}
      </section>
      <section aria-labelledby="transferencia" className="flex flex-col gap-4 glass rounded-[1.1rem] p-5">
        <h2 id="transferencia" className="font-semibold text-card-foreground">Datos para transferencias</h2>
        {canManage ? (
          <TransferAccountForm account={m.account} />
        ) : m.account ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            {m.account.alias && (<><dt className="text-muted-foreground">Alias</dt><dd className="break-all font-mono">{m.account.alias}</dd></>)}
            {m.account.cbu && (<><dt className="text-muted-foreground">CBU/CVU</dt><dd className="break-all font-mono">{formatCbu(m.account.cbu)}</dd></>)}
            <dt className="text-muted-foreground">Titular</dt><dd>{m.account.holder_name}</dd>
            {m.account.bank_name && (<><dt className="text-muted-foreground">Banco</dt><dd>{m.account.bank_name}</dd></>)}
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">Todavía no se cargaron. Solo el dueño puede cargarlos.</p>
        )}
        <ul className="list-disc pl-5 text-sm text-muted-foreground">
          <li>El cliente ve el monto exacto y estos datos, transfiere y sube el comprobante (foto o PDF).</li>
          <li>Su horario queda apartado mientras verificás. Te avisamos en el inicio del panel y en Caja → Transferencias.</li>
          <li>Antes de confirmar, entrá a tu banco y fijate que la plata esté acreditada. El comprobante solo no alcanza.</li>
        </ul>
      </section>

      <p className="rounded-2xl border border-border bg-[#1d1716]/85 p-3.5 text-sm text-foreground">
        <strong className="font-semibold">Impuestos:</strong> cómo declarar lo que cobrás (facturación, impuestos, monotributo) depende de tu
        situación. Consultalo con tu contador.
      </p>
    </>
  );
}
