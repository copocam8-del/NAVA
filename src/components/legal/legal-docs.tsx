import { LEGAL_UPDATED, LEGAL_VERSION } from "@/lib/legal";

/**
 * Textos base de las páginas legales (Sprint 10 · §9). BORRADOR para revisión de un abogado: no
 * reemplaza asesoramiento legal. Se muestran escapados (sin HTML de nadie).
 */

function Draft() {
  return (
    <p role="note" className="rounded-2xl border border-[#ceb7a4] bg-status-pending/15 p-3.5 text-sm text-foreground">
      <strong>Borrador para revisión de un abogado.</strong> Versión {LEGAL_VERSION}, actualizada el {LEGAL_UPDATED}.
    </p>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-sans text-xl font-normal text-[#f3e7de]">{title}</h2>
      <div className="flex flex-col gap-2 text-[0.95rem] leading-relaxed text-foreground/90">{children}</div>
    </section>
  );
}

export function LegalShell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10">
      <h1 className="font-sans text-[2.1rem] leading-tight font-light text-[#f3e7de]">{title}</h1>
      <Draft />
      {children}
    </main>
  );
}

/** Política de privacidad. `studioName`: en el sitio de una barbería, nombra a la barbería como responsable. */
export function PrivacyText({ studioName }: { studioName?: string }) {
  const studio = studioName ?? "la barbería donde reservás";
  return (
    <>
      <Section title="Quién es responsable de tus datos">
        <p>
          Tus datos como cliente los usa <strong>{studio}</strong> para darte turnos, cobrarte y atenderte: es el
          responsable de esa base de datos. <strong>NAVA</strong> es la plataforma que la barbería usa para hacerlo y
          trata tus datos solo por cuenta de la barbería y según sus instrucciones (encargado del tratamiento).
        </p>
        <p>La cuenta con la que entrás (email o Google) es de NAVA y te sirve en todas las barberías que usan NAVA; cada barbería tiene su propia ficha tuya y no ve las de otros.</p>
      </Section>
      <Section title="Qué datos guardamos y para qué">
        <ul className="list-disc pl-5">
          <li><strong>Identificación y contacto:</strong> nombre, email y WhatsApp, para tu cuenta, confirmarte turnos y avisarte cambios.</li>
          <li><strong>Turnos y compras:</strong> servicios, fechas, señas, pagos, cancelaciones y pedidos de la tienda, para gestionar tus reservas y la caja de la barbería.</li>
          <li><strong>Pagos:</strong> los pagos con Mercado Pago los procesa Mercado Pago; nosotros guardamos el resultado (aprobado, monto, número de operación), nunca los datos de tu tarjeta. Si pagás por transferencia, guardamos el comprobante que subís.</li>
          <li><strong>Datos de salud (alergias o cuidados):</strong> solo si das tu consentimiento expreso (ver más abajo).</li>
          <li><strong>Datos técnicos:</strong> registros de seguridad (por ejemplo, intentos de ingreso, guardados de forma que no te identifican) y errores de la aplicación sin datos personales.</li>
        </ul>
      </Section>
      <Section title="Datos de salud">
        <p>
          Las alergias o condiciones de salud son datos sensibles (Ley 25.326). Se guardan solo si vos lo autorizás desde
          «Mis datos», o si firmaste el consentimiento en papel en la barbería. Las ve solo el equipo de la barbería, para
          cuidarte durante los servicios. Podés retirar la autorización cuando quieras y se borran.
        </p>
      </Section>
      <Section title="Con quién se comparten">
        <p>No vendemos ni cedemos tus datos. Usamos estos proveedores para que el servicio funcione:</p>
        <ul className="list-disc pl-5">
          <li>Supabase (base de datos y archivos) y Render (servidores de la aplicación), en Estados Unidos.</li>
          <li>Resend (envío de emails), Google (si entrás con Google) y Mercado Pago (si pagás con Mercado Pago).</li>
          <li>Sentry (registro de errores, sin datos personales) y copias de seguridad cifradas con contraseña guardadas en Google Drive y Telegram.</li>
        </ul>
        <p>Por eso tus datos se alojan fuera de Argentina, con proveedores que aplican medidas de seguridad equivalentes.</p>
      </Section>
      <Section title="Cuánto tiempo">
        <p>Mientras tengas cuenta o la barbería te atienda, y después el tiempo que exijan las obligaciones contables e impositivas de la barbería. Las copias de seguridad se borran solas después de 12 meses.</p>
      </Section>
      <Section title="Tus derechos">
        <p>
          Podés pedir acceso, rectificación, actualización o supresión de tus datos (Ley 25.326), escribiéndole a la barbería
          o a NAVA. Respondemos en los plazos de la ley. La Agencia de Acceso a la Información Pública (AAIP) es el órgano de
          control y recibe denuncias por incumplimientos.
        </p>
      </Section>
      <Section title="Menores de edad">
        <p>Para crear una cuenta hay que tener 18 años o más. Los turnos de menores los reserva una persona adulta responsable.</p>
      </Section>
      <Section title="Seguridad">
        <p>Las contraseñas no se guardan en texto; el equipo de las barberías entra con verificación en dos pasos; la comunicación va cifrada (HTTPS) y los comprobantes se guardan en un espacio privado.</p>
      </Section>
    </>
  );
}

/** Términos y condiciones para clientes. */
export function TermsText({ studioName }: { studioName?: string }) {
  const studio = studioName ?? "cada barbería";
  return (
    <>
      <Section title="El servicio">
        <p>NAVA es una plataforma para reservar turnos y comprar productos en barberías. Cada barbería es quien presta sus servicios, fija sus precios, sus señas y su política de cancelación, y vende sus productos; NAVA provee la herramienta.</p>
      </Section>
      <Section title="Tu cuenta">
        <p>Tenés que dar datos verdaderos y cuidar tu contraseña. Podés cerrar tu sesión en otros dispositivos desde «Mis datos». Si detectamos uso indebido (por ejemplo, reservas falsas en cantidad) podemos limitar la cuenta.</p>
      </Section>
      <Section title="Reservas, señas y cancelaciones">
        <p>Toda reserva online lleva seña. La reserva queda confirmada cuando el pago se verifica (Mercado Pago) o cuando la barbería confirma que recibió la transferencia. Antes de reservar se te muestran el precio, la seña y la política de cancelación de {studio}, y esa política (la que aceptaste) es la que se aplica a tu turno.</p>
        <p>Si cancela la barbería, nunca perdés la seña. Los saldos a favor vencen en el plazo que se te informa.</p>
      </Section>
      <Section title="Pagos por transferencia">
        <p>Subir un comprobante no confirma el pago: la barbería confirma después de ver la plata en su cuenta. Subir comprobantes falsos es un delito y puede denunciarse.</p>
      </Section>
      <Section title="Tienda">
        <p>Los productos los vende la barbería. El stock se reserva mientras el pago se verifica. Las devoluciones y cambios se acuerdan con la barbería según la ley de defensa del consumidor.</p>
      </Section>
      <Section title="Responsabilidad">
        <p>NAVA no presta los servicios de barbería ni es parte de la relación de consumo entre vos y la barbería, salvo en lo que hace al funcionamiento de la plataforma. Hacemos lo razonable para que el servicio funcione sin interrupciones, pero puede haber cortes por mantenimiento o fallas de proveedores.</p>
      </Section>
      <Section title="Cambios y contacto">
        <p>Si cambiamos estos términos, te vamos a pedir que los aceptes de nuevo. Rigen las leyes de la República Argentina.</p>
      </Section>
    </>
  );
}

/** Términos para barberías (contrato del servicio de NAVA y acuerdo de encargado del tratamiento). */
export function StudioTermsText() {
  return (
    <>
      <Section title="El servicio de NAVA">
        <p>NAVA provee a cada barbería un sitio público, un panel de gestión (agenda, clientes, caja, tienda, pagos) y la infraestructura para operarlo. La barbería es responsable de la información que carga, de sus precios, políticas y de los servicios que presta.</p>
      </Section>
      <Section title="Plan, pagos y suspensión">
        <p>La barbería paga el plan contratado. Si no se paga, la barbería pasa a solo lectura (puede consultar y exportar, no operar) y después puede suspenderse. Las barberías no se borran sin aviso.</p>
      </Section>
      <Section title="Datos de los clientes (encargado del tratamiento)">
        <ul className="list-disc pl-5">
          <li>La barbería es responsable de los datos de sus clientes; NAVA los trata solo por su cuenta, para prestar el servicio, y no los usa para otros fines.</li>
          <li>NAVA aplica medidas de seguridad (aislamiento entre barberías, verificación en dos pasos, cifrado, copias de seguridad cifradas) y avisa a la barbería de incidentes que afecten sus datos.</li>
          <li>Los datos de salud se guardan solo con el consentimiento expreso del cliente. La barbería se compromete a pedirlo y a guardar el consentimiento en papel cuando lo marca en el panel.</li>
          <li>Al terminar el contrato, la barbería puede pedir la exportación de sus datos; después se borran, salvo lo que la ley obligue a conservar.</li>
          <li>Subencargados: los proveedores listados en la política de privacidad.</li>
        </ul>
      </Section>
      <Section title="Cobros a clientes">
        <p>Con Mercado Pago, la barbería cobra en su propia cuenta y NAVA nunca toca esa plata. Con transferencia, la barbería verifica cada pago en su banco antes de confirmarlo. Los temas impositivos (facturación, comisiones) los consulta la barbería con su contador.</p>
      </Section>
      <Section title="Uso aceptable y responsabilidad">
        <p>No se puede usar NAVA para actividades ilegales, para enviar comunicaciones no deseadas ni para intentar acceder a datos de otras barberías. La responsabilidad de NAVA se limita a lo que la barbería pagó en los últimos 12 meses, salvo dolo o culpa grave.</p>
      </Section>
    </>
  );
}

/** Lista para el abogado (va al final de las tres páginas). */
export function LawyerChecklist() {
  return (
    <Section title="Para revisar con el abogado">
      <ul className="list-disc pl-5">
        <li>Inscripción de las bases de datos en el Registro Nacional de Bases de Datos (AAIP), de NAVA y de cada barbería.</li>
        <li>Si el consentimiento digital para datos de salud alcanza o hace falta por escrito en algunos casos.</li>
        <li>Plazo de conservación de comprobantes y datos contables.</li>
        <li>Contrato de encargado del tratamiento con cada barbería y transferencia internacional de datos.</li>
        <li>Datos de contacto de NAVA (razón social, CUIT, domicilio, email) que faltan en estas páginas.</li>
      </ul>
    </Section>
  );
}
