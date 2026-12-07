@AGENTS.md

# Cleo — reglas del proyecto

**Cleo** es una plataforma SaaS **multi-tenant** para estudios de belleza (marca Cleo por defecto
y marca propia opcional por estudio, ver regla 1b):
sitio público de cada estudio, Cleo Manager (panel del estudio) y Cleo Admin
(superadministración). Barbería Lavalle es el primer estudio cliente. Contexto completo en
`README.md` y en `docs/` (brief y backlog técnico con IDs como ARC-01, BOOK-05, POL-03).

## Stack

- Next.js (App Router, `src/`), React, TypeScript estricto, Tailwind CSS v4, shadcn/ui
  (`components.json`, componentes en `src/components/ui`, alias `@/*`).
- Supabase: PostgreSQL + Auth + Storage. Migraciones en `supabase/migrations/`.
- Mercado Pago (OAuth por estudio), Resend, Render (ver "Infraestructura").
- Comandos: `npm run dev`, `npm run build`, `npm run lint`, `npm test` (Vitest),
  `./scripts/test-db.sh` (tests de BD; `ONLY="21 22"` para algunos archivos, `ONLY=race` para la
  concurrencia) y `npm run e2e` (contra `next start` y el Supabase LOCAL de `scripts/dev-local.mjs`;
  `E2E_PORT` si la app escucha en otro puerto).

## Infraestructura (así está hoy, 02/12/2026)

- **Producción = el proyecto de Supabase `bitfpryusoonfbgdtxkg`** (región Oregon, plan **Free**), con los
  datos REALES de Barbería Lavalle desde el 01/12/2026. Está marcada como producción en `app.environment_mark`
  (`app.environment()` = `production`): el seed y las funciones `dev_*` se niegan a correr ahí.
  - **Nunca** se le aplica el seed, ni tests, ni e2e, ni scripts de prueba. Nada de `--remote` ni
    `supabase link` contra ella.
  - Las migraciones se aplican **solo a mano** y con la dueña: backup completo con `pg_dump -Fc` en
    `Documentos\cleo-backup-AAAA-MM-DD` (más `pg_restore -l`, conteos y la foto CSV de los turnos), `npx
    supabase db push --db-url "<cadena del Session pooler, puerto 5432>" --dry-run` (tienen que aparecer
    SOLO las migraciones esperadas), `db push --db-url … --yes` y verificar (`app.environment()`, foto de
    los turnos idéntica, pg_cron activo). La cadena de conexión la pasa la dueña en el momento: nunca en el
    repo ni en archivos.
  - Render despliega cada push a `main` antes de que se apliquen las migraciones: el código tiene que
    funcionar con la base anterior hasta el `db push`.
  - Plan Free: Supabase no hace backups diarios; el backup es el de GitHub Actions (`backup.yml`, environment
    `production`), funcionando desde el 02/12/2026 junto con la prueba de restauración mensual.
- **Desarrollo = Supabase local en Docker** (`node scripts/dev-local.mjs`, ver «Desarrollo local»): base,
  Auth, Storage y API en `127.0.0.1:54321`, con las migraciones y el seed de prueba. Ahí corren
  `npm run e2e` y `npm run e2e:pagos`. Los tests de base usan su propio Postgres descartable
  (`./scripts/test-db.sh`).
- **Hosting: Render** (Web Service con `next start`), **no Vercel**: región **Oregon**, plan **Starter**
  (512 MB). Build `npm ci && npm run build`; **Start Command** `NODE_OPTIONS=--max-old-space-size=320 npm start`.
  `NODE_OPTIONS` va **solo en el Start Command, NUNCA como variable de entorno**: Render la aplica también al
  build y lo rompe. Health check `/api/salud`; Auto-Deploy después de que pasa la CI. Las variables y claves de
  servidor se cargan en el Web Service (lista en `docs/HOY.md`, paso 5).
- **Dominio `cleosuite.com.ar`** (DNS en Cloudflare, nube gris) funcionando: `cleosuite.com.ar`, `www`,
  `admin.cleosuite.com.ar` y el comodín `*.cleosuite.com.ar` (un subdominio por estudio). La dirección
  `*.onrender.com` del servicio se trata como el dominio raíz.
- **Ya configurados:** emails con **Resend** (dominio verificado, SMTP de Supabase Auth y plantillas),
  captcha **Cloudflare Turnstile** (clave del sitio en Render, secreta en Supabase Auth) y **entrar con Google**
  (Supabase Auth → Google).
- Tareas periódicas: `pg_cron` (+ `pg_net` para llamar a la app) en Supabase, no los cron jobs
  de Render.

## Desarrollo local

- `node scripts/dev-local.mjs` levanta Docker y el Supabase local, aplica las migraciones, carga el seed con
  las cuentas de prueba y arma el `.env.local` de desarrollo apuntando a `127.0.0.1` (si había otro, lo
  guarda como `.env.local.anterior`). Se niega a correr si algo apunta a `supabase.co` o al pooler.
- `node scripts/dev-local.mjs --stop` apaga el Supabase local y Docker (la compu tiene poca memoria).
- e2e: `npm run build`, `npx next start -p 3000` en otra terminal, `node scripts/e2e-mfa-setup.mjs` (una vez
  por base nueva) y `npm run e2e`.

## Regla 1 — Multi-tenant: ningún estudio ve datos de otro

- Toda tabla con datos de negocio lleva `tenant_id uuid not null references public.tenants(id)`.
- Las consultas del panel se resuelven siempre dentro del tenant activo de la usuaria
  (por membresía). En la página pública, el tenant sale del `slug` y solo se exponen datos
  a través de funciones como `get_public_studio(slug)`, sin ids internos.
- Nunca confiar en un `tenant_id` enviado por el navegador: el servidor lo deriva de la
  sesión/membresía y la base lo vuelve a validar con RLS.
- Cleo Admin **no** tiene acceso a clientas, turnos ni caja de los estudios. Tampoco por
  `audit_logs`: las tablas con datos personales usan auditoría sin valores (ver `client_profiles`).
- Los estudios no se borran: se suspenden o cancelan. Suspender = solo lectura.

## Regla 1b — Hosts, estudio actual y marca blanca

- El estudio sale **siempre del host** (`src/proxy.ts` + `src/lib/host.ts`): `{slug}.<raíz>` →
  `/sites/[site]/…`, `admin.<raíz>` → `/platform/…`. Las rutas internas no se piden directo.
- En Server Actions y Route Handlers, usar `currentStudio()` / `currentStaff()`
  (`src/lib/request.ts`, `src/lib/auth.ts`); nunca un slug o `tenant_id` del formulario.
- El proxy no autoriza: cada página del panel llama a `requireStaff` / `requirePermission`, y
  cada acción vuelve a verificar con `currentStaff()` + `can()`.
- **Marca (regla definitiva):** por defecto, el sitio y el panel de TODOS los estudios se ven con la
  marca Cleo (logo completo de Cleo y colores de Cleo). Solo si el estudio activa su **marca
  propia** en `/admin/marca` (`tenant_settings.brand.enabled = true`) se muestran sus colores y su logo O
  su nombre en letra grande, **nunca los dos** («Qué se muestra», `brand.show` = `logo` | `name`; sin elegir:
  el logo si hay, si no el nombre, ver `brandShows`), siempre con el logo de Cleo chiquito debajo ("by" +
  logo). «Logo» sin logo cargado no se guarda (acción y `app.validate_brand`). Lo decide `studioBrand()`
  (`src/lib/studio-brand.ts`: `logoSrc` solo con «Logo») y lo dibujan `BrandLarge` / `BrandCompact`
  (`src/components/cleo/brand.tsx`) en el sitio, los login, la bienvenida, el menú del panel y la vista previa
  de Marca. El título de la pestaña siempre lleva el nombre del estudio. En el seed, Lavalle va sin marca propia.
- **App instalable** (`src/lib/app-manifest.ts`): cada estudio tiene su manifest (`/app/manifest`, abre en `/`) y
  el de su panel (`/app/manifest-panel`, abre en `/admin`), con íconos en `/app/icono/180|192|512`. Rutas SIN
  extensión (el matcher del proxy saltea `.png`/`.webmanifest`) dentro de `/sites/[site]`: salen del host y
  llevan la CSP. Ícono: el **ícono de la app** del estudio (`brand.icon_path` = `<tenant>/icon-<uuid>`, campo
  propio en Marca, separado del logo; con la marca propia activada, pasa por `processImage` y `squareAppIcon`,
  PNG opaco sobre su color) o el de Cleo. El logo NO se usa para el ícono. Cambios acá: `npm test`,
  `node scripts/e2e-app-install.mjs` y `./scripts/test-db.sh` (`07`, `61`).
- Contenido cargado por un estudio se renderiza escapado (sin `dangerouslySetInnerHTML`): el
  sitio público y el panel comparten origen y cookies.
- Colores: solo hex validados (`src/lib/brand.ts`, y `app.validate_brand` en la base). El
  contraste se controla con tests (`theme.test.ts`); el dorado/acento nunca es texto chico.

## Diseño (tema de Cleo)

- Tema único **oscuro**: negro cálido, champagne / rosado dorado, seda y vidrio, medido sobre
  `docs/diseno/ref-*.png` (ver `docs/diseno-plan.md` y `docs/diseno/diferencias.md`). Tokens en
  `src/app/globals.css`; los colores propios de un estudio se validan para fondo oscuro.
- Componentes en `src/components/cleo/`: `GlassCard`, `StatCard` (con `Sparkline`), `StatusPill`,
  `ActionTile`, `PageTitle`, `InitialsAvatar`, seda (`silk.tsx`), logo (`cleo-logo.tsx`: el original
  `docs/diseno/logo.jpeg` vectorizado; trazos en `cleo-logo-paths.ts`, no editar a mano), menú y barra
  inferior (`nav.tsx`), calendario del mes y bienvenida (`welcome.tsx`, ≤ 2 s, una vez por sesión).
- Los degradados SVG compartidos se definen UNA vez (`svg-defs.tsx`): un id repetido dentro de un
  elemento oculto hace que no se pinte en ningún lado.
- Nada de números ni gráficos inventados: tarjetas, curvas, calendario y actividad salen de la base
  y no se muestran si no hay datos. Menús solo con secciones que existen.
- La decoración (seda, reflejos) nunca pasa por debajo de un texto. Toda decoración lleva `data-decor`;
  `node scripts/decor-check.mjs` saca cada pantalla con y sin ella (320 a 1440 px) y falla si cambia un
  píxel debajo de un texto. En el sitio y los login, la seda va con `SilkCorner` (debajo de lg queda en la
  esquina de arriba y la marca le reserva el lugar); en el menú del panel, solo en las esquinas.
- Con marca propia, la decoración (seda, reflejos, estrellas, íconos de `ActionTile`, ítem activo de la
  barra inferior) toma los colores del estudio: `brandCssVars` define `--decor-*` desde `--gold`/`--primary`
  y el layout del sitio las repite en `:root` (`brandRootCss`, para `svg-defs.tsx`). Cada color de
  decoración se escribe `var(--decor-x, <color de Cleo>)` (en SVG, en `style`): sin marca, igual que Cleo.
- Capturas para comparar con las referencias: `node scripts/screenshots.mjs p-` (y `cmp-`).
- Sitio de clientas en el celular: `node scripts/mobile-check.mjs` (375 px; `MOBILE_WIDTHS="320 375"`) falla si
  un texto se corta, se sale de su botón o tarjeta, queda tapado o encimado, o hay desplazamiento lateral.
- `mobile-check` y `decor-check` corren con tres marcas de Lavalle (`scripts/brand-variants.mjs`: `cleo`, `nombre`
  sin ícono, `logo` con ícono; `MARCAS="logo"` para elegir) y al final la dejan como estaba. Solo en el Supabase
  local. decor-check completo tarda más de 10 minutos: correrlo por marca (`MARCAS=…`).
  «Mis turnos» (`/mis-turnos`) y «Mis datos» (`/mi-ficha`) son pantallas separadas.

## Regla 2 — RLS obligatoria en cada tabla nueva

Cada migración que cree una tabla debe, en la misma migración:

1. `alter table ... enable row level security;`
2. Definir políticas explícitas por operación usando los helpers existentes del esquema
   `app` (`app.is_member`, `app.has_permission` / `app.can`, `app.tenant_is_writable`,
   `app.is_platform_admin`). No reinventar chequeos.
3. No otorgar nada a `anon`. Lo público se expone solo vía RPC.
4. Toda función `SECURITY DEFINER` lleva `set search_path` fijo y valida permisos adentro.
5. Agregar tests en `db/tests/` que prueben que el estudio A no lee ni modifica filas de B,
   y correr `./scripts/test-db.sh`. Los tests "meta" fallan si una tabla queda sin RLS.

Además:
- Referencias entre tablas de un estudio con **claves compuestas** `(tenant_id, x_id) →
  (tenant_id, id)`: la base impide mezclar estudios aunque falle la RLS.
- Lo que un turno pueda referenciar (servicios, profesionales) **no se borra: se archiva**.
- Comparaciones de texto sin mayúsculas con `lower(x collate "und-x-icu")` (en locale C,
  `lower()` no convierte letras con acento ni la Ñ).
- Escrituras de varias filas que tienen que ser "todo o nada" (por ejemplo, la semana de un
  horario): función `SECURITY INVOKER` (la RLS sigue aplicando), no varias llamadas sueltas.
- No modificar migraciones ya aplicadas: crear una nueva con timestamp posterior.
- Entornos: `bitfpryusoonfbgdtxkg` es **PRODUCCIÓN** (datos reales): migraciones solo a mano con backup,
  dry-run y `--db-url` (ver «Infraestructura»); nunca seed, tests ni e2e. **Desarrollo** es el Supabase
  local (`node scripts/dev-local.mjs`): migraciones y seed (`seed-dev.mjs --local`, con la contraseña de
  las cuentas de prueba de `SEED_PASSWORD` en `.env.local`; nunca escribirla en el repo). `seed.sql`
  **nunca** va a producción.
- La `service_role` key solo se usa en el servidor y nunca para saltear RLS en flujos de
  usuaria; jamás en código cliente ni en variables `NEXT_PUBLIC_*`.
- Auditar los cambios relevantes en `audit_logs` (es de solo agregado).

## Regla 3 — Nada de reglas financieras solo en el frontend

El frontend **muestra** importes y consecuencias; el servidor/base **decide**.

- Precios, totales, seña, saldos, créditos, comisiones, cierres de caja, stock y la regla de
  24 h (cancelación/reprogramación, `cancellation_window_hours`) se calculan en el servidor (RPC de Postgres o código
  server-only de Next) y se revalidan aunque el cliente mande valores.
- La disponibilidad y el anti doble-reserva se garantizan en PostgreSQL (transacciones,
  restricciones, holds con expiración), no en la UI.
- Una reserva se confirma solo por pago verificado desde el servidor (webhook idempotente
  de Mercado Pago o consulta a su API) o por una transferencia que confirma una persona con
  `payments.verify` después de ver la plata en su cuenta (`confirm_transfer`, regla 5b). Nunca por
  volver de la pantalla de pago ni por subir un comprobante.
- Dinero en unidades mínimas enteras (`bigint`), con moneda por tenant. Nada de `float`.
- Movimientos financieros inmutables: se corrigen con ajustes o reversas, nunca con
  `update`/`delete`.
- Guardar snapshot de precio, duración, servicio y versión de política aceptada en cada
  reserva. La anticipación se calcula con la zona horaria del estudio
  (exactamente 24 h = conserva; 23:59 = pierde). La seña es **por servicio** (`services.requires_deposit`,
  por defecto sí): si el servicio la pide, va del 1 al 100% (la del estudio o la propia del servicio); si no
  la pide, el turno queda confirmado al reservar, con 0% y $0 (`deposit_status = 'not_required'`), y
  cancelar, cambiar o faltar no tiene consecuencias de plata (`deposit_outcome = 'none'`; la falta queda en
  la ficha). Lo decide SOLO la base (`app.create_appointment`, `app.deposit_terms`) y cada reserva guarda la
  foto `appointments.requires_deposit`, que no cambia.
- Módulos y límites del plan se validan en el backend, no solo ocultando botones.
- Tokens OAuth de Mercado Pago cifrados y solo en servidor; nunca llegan al navegador.
- Sin conexión (PWA) no se confirman pagos ni reservas.

## Regla 4 — Reservas

- Nunca escribir `appointments` directo (no hay grants): crear con las RPC, que pasan por
  `app.create_appointment` (recalcula disponibilidad, precio, seña y política, y arma la foto de
  lo acordado). La restricción `appointments_no_overlap` es la garantía final contra la doble
  reserva; el chequeo previo del código no alcanza.
- Lo acordado en una reserva no se modifica (trigger). Reprogramar será una operación propia.
- Una seña se marca pagada solo por `app.confirm_deposit_payment` / `app.apply_mp_payment` (servidor,
  pago verificado), por `confirm_transfer` (transferencia verificada a mano, regla 5b) o como cobrada en
  el estudio (`mark_deposit_paid_offline`, permiso de caja). Ninguna migración
  puede crear simulaciones de pago (`no-fake-payments.test.ts`); la de desarrollo vive en el seed.
- Fechas y horas siempre en la zona del estudio (`src/lib/booking-format.ts`).
- Cambios en reservas: correr también el test de concurrencia (`./scripts/test-db.sh` lo incluye).
- Ocupan horario (restricción `appointments_no_overlap` y disponibilidad): esperando pago,
  confirmado y **atendido**. Una falta libera el horario.
- Turnos simultáneos: cada profesional atiende `max_parallel` clientas a la vez (1 a 3, solo con
  `set_professional_capacity`). Cada turno tiene un lugar (`lane`, no cambia) que asignan
  `app.create_appointment` y la reprogramación; la exclusión es por (estudio, profesional, lugar, horario)
  y la disponibilidad cuenta lugares libres (`app.free_lane`). Nunca insertar un turno sin pasar por ahí.
- Horarios: `tenant_settings.slot_mode` = `interval` (cada X minutos dentro del horario de atención) o
  `fixed` (solo las horas de `fixed_start_times`, del estudio o propias de una profesional, sin mirar el
  horario de atención; bloqueos, turnos y capacidad siguen valiendo). Lo deciden `app.free_slots` y
  `app.staff_slot_ok`; se cambia solo con `set_slot_mode` / `set_fixed_start_times`.
- Recargos (`surcharges`, días + franja + %): si un turno EMPIEZA en varios, el mayor. Los aplica SOLO
  `app.create_appointment`: `price_minor` es el TOTAL (`base_price_minor + surcharge_minor`, restricción) y
  la seña sale del total; la foto guarda %, monto y texto. La clienta lo ve en `preview_booking` y reserva
  con `create_online_booking_checked` (recibe el total mostrado). Al reprogramar decide
  `tenant_settings.reschedule_surcharge`: `none` conserva lo acordado; `in_studio` suma la diferencia en
  `surcharge_due_in_studio_minor` (se paga en el estudio, la seña no cambia; `appointments_deposit` la
  descuenta) y `app.reschedule_appointment` recibe el recargo mostrado.
- Turnos sin profesional y máximo por horario: con `unassigned_enabled`, «cualquiera» crea el turno con
  `professional_id` null («Cualquier profesional», precio y duración del servicio). Se asigna SOLO con
  `assign_appointment` (libre, sin bloqueo; el trigger de lo acordado solo deja «sin → con»). Toda reserva o
  reprogramación toma `app.lock_studio_capacity` (siempre primero) y cumple `app.studio_capacity_ok`
  (`max_concurrent` y `studio_capacity_days`, con y sin profesional). Marcar asistencia o cerrar como atendido
  exige profesional. Nunca insertar un turno sin pasar por `app.create_appointment`.
- Reprogramar: `app.reschedule_appointment` recibe `p_by` (`client` | `studio`); con `studio` la seña pasa entera
  (`transferred`) aunque falte menos que la ventana. Desde el sitio siempre `client`.
- Tarjeta de fidelidad: sellos SOLO por el trigger al pasar a «atendido» (`loyalty_stamps`, solo agregado); con N
  sellos la base arma un premio (`loyalty_rewards`, texto de la dueña). El premio lo reserva SOLO
  `app.create_appointment` con la ficha bloqueada (turno sin seña, `requires_deposit = false`); el trigger del turno
  lo marca usado (atendido), lo devuelve (cancelado/falta/vencido) o lo pasa (reprogramado). La dueña lo aplica
  en la caja como descuento o adicional.
- Cambiar servicio: `change_appointment_service(turno, servicio, p_expected_total)` (cancela como estudio con saldo
  a favor + `create_appointment` en el mismo horario), todo o nada; vista previa con `preview_change_service`.
- Días cerrados (panel → «Días cerrados»): bloqueos de día completo en `schedule_blocks`, guardados por mes
  con `set_closed_days` (todo o nada, recibe los turnos que se mostraron; nunca cancela turnos).

## Regla 4b — Cancelaciones, saldo a favor y asistencia (Sprint 6)

- La regla de la seña sale SOLO de `app.deposit_terms(reserva, momento)`: plazo en el reloj del
  estudio con la ventana guardada en la reserva. Nunca calcularla en la pantalla.
- Toda acción con consecuencias de seña (cancelar, reprogramar) recibe la consecuencia que mostró
  la pantalla (`p_expected`) y la base la recalcula: si no coincide, no hace nada.
- Si cancela el estudio, la clienta nunca pierde la seña (saldo o devolución). En el panel siempre
  se pregunta quién cancela.
- Saldo a favor: `client_credit_entries` es de solo agregado y por lotes que vencen; se escribe
  solo con las funciones `app.*_credit*` (bloqueando la ficha de la clienta). Se usa en la seña
  de una reserva que queda por pagar (nunca si la seña se cobró en el estudio) o, **si la clienta lo
  pide**, como medio de pago al cobrar el turno en la caja (`charge_appointment`). Ese uso queda en el
  libro de caja como «saldo a favor usado» y no suma a lo que entró (esa plata ya entró con la seña).
- El resultado de la seña (`deposit_outcome`) se fija una sola vez al cerrar el turno.
- Faltas: solo `agenda.manage`; la profesional marca llegó/empezó/terminó en sus turnos
  (`agenda.mark_own`) y ve solo sus clientas (`clients.read_own`, sin pagos ni saldo).
- Notas internas (`client_notes`): la clienta nunca las ve; no se editan ni borran (se ocultan).
  Alergias: dato de salud, la auditoría guarda solo qué campo cambió.

## Regla 1c — Acceso de clientas (Google o email y contraseña)

- Una cuenta de Cleo (Supabase Auth) sirve en todos los estudios; la ficha es por estudio y se crea o
  vincula SIEMPRE con `ensure_client_profile` (estudio del host) después de abrir la sesión: login con
  email, vuelta de Google (`/auth/callback`) y links de email (`/auth/confirm`).
- Registro: nombre, email, WhatsApp (obligatorio, va a la ficha) y contraseña de 10 a 72
  (`clientSignUpSchema`), con confirmación por email. «Ya tenés cuenta» se dice sin mostrar datos de
  la cuenta ni de otros estudios. El error de login es genérico; «olvidé mi contraseña» y reenviar
  confirmación responden siempre lo mismo.
- Todo intento de ingresar, registrarse o recuperar pasa por el límite propio
  (`src/lib/auth-throttle.ts`: `secondsBlocked` / `countAttempt` / `clearAttempts`). La tabla
  `auth_rate_limits` guarda solo hashes y solo la tocan las funciones `svc_auth_*` con la clave de
  servidor; no darle políticas ni grants a nadie más.
- Links de email: `token_hash` + `verifyOtp` (plantillas en `supabase/templates/`; Supabase solo deja
  cargarlas con SMTP propio, pendiente del lanzamiento). Hasta entonces sale el link de fábrica
  (`?code=`, solo sirve en el navegador donde se pidió): `openEmailLink` lo canjea ANTES de cualquier
  `signOut` (que borra el verificador PKCE) y, en otro navegador, avisa que la cuenta ya quedó
  confirmada (`otro_navegador`). `EMAIL_LINK_SAME_BROWSER` controla el aviso de los mensajes. Toda dirección de vuelta de un email es `…/auth/confirm?next=…` (la plantilla le agrega
  `&token_hash`). Un link con `token_hash` NO se verifica al abrirse (los antivirus de correo lo
  gastarían): `/auth/confirm` manda a `/ingresar/confirmar` (equipo: `/admin/confirmar-link`), que
  verifica al tocar el botón con una Server Action (`email-link-actions.ts`, `confirmScreenPath`). `openEmailLink` (`src/lib/email-link.ts`) nunca deja ver otra cuenta: cierra la
  sesión abierta en ese navegador (antes de verificar, o al fallar); un link con error va a `/ingresar/link` («Reenviarme el link») y nunca sigue de largo
  (el proxy y `LinkErrorCatcher` atajan el `error_code` de Supabase en la query o en el `#`).
- Emails: el SMTP de Supabase solo envía a miembros de la organización. Producción necesita Resend
  con el dominio de Cleo; en desarrollo, email propio o «Confirm email» apagado solo en desarrollo.
  Los e2e generan los links con la API de administración.

## Regla 4c — Tienda y stock (Sprint 7)

- Todo producto tiene al menos una variante (uno "sin variantes" tiene una sola, invisible); el
  stock es por variante. `stock_on_hand` (físico) y `stock_reserved` (pedidos esperando pago) los
  escriben SOLO las funciones: lo físico con `app.stock_move` (deja un movimiento en
  `inventory_movements`, solo agregado) y lo reservado con `app.change_reserved`. La base garantiza
  `0 ≤ reservado ≤ físico`. Nunca `update` directo de esas columnas.
- Productos y variantes se escriben con `save_product` (todo o nada) y `set_product_photos`; no se
  borran: se archivan. El inventario de la tienda es solo de venta (los insumos irán aparte).
- El carrito vive en el navegador y no reserva. Precios, envío y total salen de `quote_cart`;
  `create_order` recalcula con las variantes bloqueadas en orden de id y recibe el total que mostró la
  pantalla (`p_expected_total`): si no coincide, no hace nada.
- Un pedido queda pagado solo con un pago verificado (`app.apply_order_payment`, desde
  `app.apply_mp_payment`) o, en desarrollo, la simulación del seed. Estado del pedido separado del
  estado del pago. Lo comprado no se modifica (trigger) y los estados solo avanzan.
- Permisos: `shop.manage` (catálogo, precios, stock, ajustes) y `shop.orders` (pedidos). Cancelar un
  pedido pagado devuelve el dinero: además `cash.manage`.
- Cambios en stock o pedidos: correr también `./scripts/test-db.sh` (incluye `shop_race.sh`),
  `npm run e2e` (e2e-shop) y `npm run e2e:pagos`.

## Regla 4d — Caja (Sprint 8)

- Toda la plata está en `cash_movements` (solo agregado, signo + entra / − sale). Nunca `update` ni
  `delete`: se corrige con `reverse_cash_movement` (anulación) o `cash_adjustment` (caja cerrada). Lo
  escriben SOLO las funciones de la caja y los triggers de pagos/saldo a favor/historial del turno.
- El saldo de un turno sale SOLO de `app.appointment_balance` (la seña se resta una vez). Cobrar con
  `charge_appointment`, que recibe el saldo que mostró la pantalla (`p_expected_due`): si cambió, no
  hace nada. Lo acordado no se toca: adicionales y descuentos van en `appointment_price_adjustments`.
- Lo cobrado en el estudio va siempre en la caja abierta de hoy (`app.lock_open_session`). Orden de
  bloqueo: caja → turno → ficha de la clienta. Lo online no usa caja y no se cuenta al cerrar.
- Cierre a ciegas: nunca mostrar el efectivo esperado antes de contar. La foto del cierre no cambia.
- El saldo a favor usado (medio `client_credit`) no suma a lo que entró en ningún total.
- Permisos: `cash.manage` cobrar, `cash.discount` descuentos, `cash.expenses` gastos/ingresos/retiros,
  `cash.close` cerrar/anular/ajustar, `reports.read` períodos y CSV.
- Cambios en la caja o en pagos: `./scripts/test-db.sh` (incluye `cash_race.sh`), `npm run e2e`
  (e2e-cash) y `npm run e2e:pagos`.

## Regla 5 — Mercado Pago

- Cada estudio cobra en **su** cuenta (OAuth). Los tokens se cifran en el servidor
  (`src/lib/payments/crypto.ts`) y solo se leen con las funciones `svc_mp_*` (únicamente
  `service_role`, vía `src/lib/payments/service-client.ts`). Nunca en logs ni respuestas.
- Un pago se registra SOLO después de consultarlo a la API de Mercado Pago con el token del
  estudio (`processPayment` → `svc_mp_sync_payment`); la base decide con `app.apply_mp_payment`.
  Ni el aviso ni la vuelta del Checkout confirman nada.
- `tenant_settings.payments_connected` solo lo cambian las funciones de conexión. Con
  `MP_API_BASE_URL` solo se puede apuntar a `localhost` (Mercado Pago simulado de los e2e).
- Cambios en pagos: `./scripts/test-db.sh` (incluye `payment_race.sh`) y `npm run e2e:pagos`.

## Regla 5b — Transferencias (Sprint 9)

- Cada estudio elige sus medios (`set_payment_methods`): Mercado Pago, transferencia o los dos. Las
  reservas online y la tienda piden al menos un medio listo (`app.payments_ready`), no Mercado Pago.
- Alias/CBU en `transfer_accounts` (solo `save_transfer_account`, auditada). Cada pago guarda la foto de
  los datos que vio la clienta (`transfer_payments.account_snapshot`); nunca se le muestra la tabla.
- Flujo: `start_transfer_payment` → comprobante (`submit_transfer_receipt`, bucket privado
  `transfer-receipts`, hash para avisar repetidos) → `confirm_transfer` / `request_transfer_receipt`
  («pedir otro», vuelve el tiempo para pagar) / `reject_transfer`. Los estados solo avanzan (trigger).
- Con el comprobante subido, el horario queda apartado hasta la hora del turno (el pedido, sin
  vencer) y no se acepta otro pago: Mercado Pago se devuelve como duplicado y la caja no cobra la seña.
- Confirmar recibe el monto que mostró la pantalla; la caja anota sola `deposit_transfer` /
  `shop_sale_transfer` (medio transferencia, sin caja del día). La devolución la hace el estudio desde
  su banco y la marca con `mark_transfer_refund_done` (`refund_transfer`).
- Cambios en transferencias: `./scripts/test-db.sh` (incluye `transfer_race.sh`), `npm run e2e`
  (e2e-transfer) y `npm run e2e:pagos`.

## Regla 6 — Seguridad y producción (Sprint 10)

- **Encabezados:** el proxy pone CSP con nonce por request, HSTS y el resto en TODAS las respuestas
  (`src/lib/security-headers.ts`). Nada de scripts en línea nuevos: si hace falta uno fijo, va en
  `src/lib/inline-scripts.ts` con su hash (lo controla un test). El navegador no habla con terceros salvo
  Turnstile; cualquier origen nuevo se agrega a la CSP a propósito.
- **Accesos:** todo login, registro, recuperación, código de dos pasos, invitación y subida pasa por el
  límite de intentos (`auth-throttle.ts`, falla cerrado) y los formularios de acceso llevan `<Captcha>`
  y pasan `captchaOptions(formData)` a Supabase Auth.
- **Dos pasos:** dueña y encargada (roles del sistema `owner`/`manager`) y Cleo Admin necesitan sesión
  `aal2` de menos de 30 días; lo exigen `app.is_member` / `app.has_permission` / `app.is_platform_admin`
  y `requireStaff` / `currentStaff` / `requirePlatformAdmin`. Los tests de base usan `tests.login` (con
  aal2) o `tests.login_mfa`; los e2e, `.e2e-totp.json` (`scripts/e2e-mfa-setup.mjs`).
- **Comprobantes:** se registran solo con la firma del servidor (`signReceipt`, `RECEIPT_SIGNING_KEY` =
  Vault `cleo_receipt_key`). Links firmados de 60 s con `receiptRedirect` (los PDF se descargan).
- **Imágenes:** toda subida pasa por `processImage` (`src/lib/image.ts`: WebP, tamaño máximo, sin metadatos).
- **Nada de desarrollo en producción:** `APP_ENV=production` en Render; la app no arranca con pago
  simulado, Mercado Pago simulado, `SEED_PASSWORD`, dominio localhost o la clave de prueba del captcha
  (`src/lib/app-env.ts`). La base de producción lleva la fila de `app.environment_mark` (`app.environment()`; en Supabase no se
  puede `alter database … set`), y el seed y las `dev_*` se niegan. La contraseña de las cuentas de prueba está solo en `.env.local` (`SEED_PASSWORD`).
- **Monitoreo:** errores con `reportError` y avisos urgentes con `alertOwner` (`src/lib/monitoring.ts`);
  nunca datos personales (se filtran igual con `scrubPersonalData`).
- **Datos de salud:** sin consentimiento vigente (`client_consents`) no se guardan alergias.
- **Emails:** se anotan en `email_outbox` por triggers y los manda `/api/interno/emails`; no mandar
  emails desde una acción. «Te extrañamos» (`winback`) es por ficha y una sola vez: lo anota
  `app.queue_winback_emails()` (pg_cron diario) si el estudio lo prendió (`set_winback`); la baja va por
  token (`client_email_prefs`, que nadie del equipo lee) con botón en `/emails/baja`.
- **Dominio:** sale de `NEXT_PUBLIC_ROOT_DOMAIN` (un test falla si aparece escrito en el código).
- **Backups:** `.github/workflows/backup.yml` (diario, .7z cifrado) y `restore-test.yml` (mensual).
- Cambios en seguridad o accesos: `./scripts/test-db.sh` (incluye `41`–`44`), `npm run e2e` y `npm run e2e:pagos`.

## Regla 7 — Cleo Admin, planes y módulos (Sprint 11)

- Cleo Admin usa SOLO funciones `admin_*` (todas con `app.require_platform_admin()`: superadministradora
  con el código de dos pasos) que devuelven números agregados y datos del EQUIPO, nunca de clientas, y
  escriben `admin.*` en `audit_logs` (también al mirar el detalle de un estudio o buscar personas).
- Módulos (`reservas`, `tienda`, `caja`, `transferencias`, `mercadopago`) por plan (`plans`,
  `tenant_plans`) y validados en la base: `app.can` para `shop.*` y `cash.*`, y triggers donde nace cada
  cosa. Un módulo nuevo se agrega en los dos lados y en el panel (`hasModule`). Límites con triggers;
  el espacio, con `storage_allows` antes de subir desde el panel.
- Estudio suspendido: `get_studio_shell` / `getStudioShell` para el marco, el login y el panel (solo
  lectura, aviso con el motivo); el sitio público sigue con `getStudio` (404).
- Abonos: `tenant_payments`, solo agregado, solo `admin_record_payment`.
- Cambios acá: `./scripts/test-db.sh` (`45`, `46`) y `node scripts/e2e-platform.mjs`.
- **Tablero (Sprint 12):** `admin_business`, `admin_movement`, `admin_calendar`, `admin_usage_ranking`,
  `admin_activity`, `admin_setup_funnel`, `admin_health` (fechas en la zona de Buenos Aires). La
  actividad devuelve solo `at`/`kind`/`studio`/`slug`. Operación en `ops_events` (latido, backup, error),
  escrita solo con `svc_ops_record` (clave de servidor) desde `/api/interno/latido`, `/api/interno/backup`
  y `reportError`. Gráficos en `src/components/charts/charts.tsx` (SVG propio, tabla accesible). Cambios
  acá: `./scripts/test-db.sh` (`47`) y `node scripts/e2e-platform.mjs`.

## Convenciones de código

- Server Components por defecto; `"use client"` solo cuando hace falta interactividad.
- Operaciones sensibles en Server Actions / Route Handlers que llaman RPC; marcar módulos
  con `import "server-only"` cuando manejen secretos o lógica de dinero.
- Validar toda entrada en el servidor (p. ej. con zod) aunque la UI ya valide. Redirecciones
  con `safeNext()`. Mostrar al usuario solo mensajes de error escritos por nosotros.
- Next 16: `middleware` se llama `proxy`; `cacheComponents` está desactivado a propósito.
  Antes de usar APIs de Next, leer `node_modules/next/dist/docs/`.
- Nada de pantallas de demostración con datos ficticios presentadas como funcionales: cada
  botón y formulario se conecta a una operación real.
- UI mobile-first, en español rioplatense, mensajes de error comprensibles.
- Antes de cada módulo, definir: modelo de datos, backend, endpoints, permisos, interfaz,
  validaciones, criterios de aceptación y pruebas.
