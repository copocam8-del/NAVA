@AGENTS.md

# NAVA — reglas del proyecto

**NAVA** es una plataforma SaaS **multi-tenant** de turnos para barberías (marca NAVA por defecto
y marca propia opcional por barbería, ver regla 1b): sitio público de cada barbería, NAVA Manager
(panel de la barbería) y NAVA Admin (superadministración). En los datos de prueba (seed), la barbería
de ejemplo es **Barbería Lavalle** (slug `lavalle`). Contexto completo en `README.md`.

## Origen: copia de Cleo Suite (que NO se toca)

- NAVA nació como copia de **Cleo Suite** (plataforma para estudios de belleza). Son
  apps **independientes**: NAVA tiene su propio repo, su propia base y,
  cuando exista, su propia infraestructura.
- **Cleo no se modifica desde acá:** nada de editar, commitear ni hacer push en el repo de Cleo, y
  **nunca** usar su base de producción, sus claves, su dominio ni su hosting, Resend o Mercado Pago.
- Los nombres internos en inglés (`tenant`, `professional`, `client`, `studio`…) y los identificadores
  heredados (`cleo_*`, `src/components/cleo/`, constantes de los tests…) quedan como estaban; lo que ve la gente dice
  NAVA, barbería, barbero, cliente, dueño y encargado.

## Stack

- Next.js (App Router, `src/`), React, TypeScript estricto, Tailwind CSS v4, shadcn/ui
  (`components.json`, componentes en `src/components/ui`, alias `@/*`).
- Supabase: PostgreSQL + Auth + Storage. Migraciones en `supabase/migrations/`.
- Mercado Pago (OAuth por barbería), Resend y un hosting todavía por definir (ver «Infraestructura»).
- Comandos: `npm run dev`, `npm run build`, `npm run lint`, `npm test` (Vitest),
  `./scripts/test-db.sh` (tests de BD; `ONLY="21 22"` para algunos archivos, `ONLY=race` para la
  concurrencia) y `npm run e2e` (contra `next start` y el Supabase LOCAL de `scripts/dev-local.mjs`;
  `E2E_PORT` si la app escucha en otro puerto).

## Infraestructura (así está hoy, 07/12/2026)

- **NAVA todavía no tiene producción:** no hay proyecto de Supabase, hosting, dominio, Resend, captcha ni
  Mercado Pago propios. Hasta que se creen (con cuentas de NAVA, nunca las de Cleo), todo corre en local.
- **Desarrollo = Supabase local en Docker** (`node scripts/dev-local.mjs`, ver «Desarrollo local»): base,
  Auth, Storage y API en `127.0.0.1:54321`, con las migraciones y el seed de prueba. Ahí corren
  `npm run e2e` y `npm run e2e:pagos`. Los tests de base usan su propio Postgres descartable
  (`./scripts/test-db.sh`).
- Cuando exista la producción de NAVA, se marca en `app.environment_mark` (`app.environment()` =
  `production`, el seed y las funciones `dev_*` se niegan a correr ahí) y valen las mismas reglas que en
  Cleo: nunca seed, tests, e2e, `--remote` ni `supabase link` contra ella; migraciones solo a mano con
  backup (`pg_dump -Fc`), `npx supabase db push --db-url "<cadena>" --dry-run` y después `--yes`. La
  cadena de conexión la pasa el dueño en el momento: nunca en el repo ni en archivos.
- El código espera un hosting de Node (servicio web con `next start`, health check `/api/salud`),
  tareas periódicas con `pg_cron` + `pg_net` en Supabase y el dominio raíz en `NEXT_PUBLIC_ROOT_DOMAIN`
  (`{slug}.<raíz>`, `admin.<raíz>`). El dominio de NAVA está por definir.
- `backup.yml` y `restore-test.yml` (vinieron de Cleo) están **deshabilitados** en
  `.github/workflows-deshabilitados/` hasta que NAVA tenga su propia base de producción. La CI (`ci.yml`) sí corre.

## Desarrollo local

- `node scripts/dev-local.mjs` levanta Docker y el Supabase local, aplica las migraciones, carga el seed con
  las cuentas de prueba y arma el `.env.local` de desarrollo apuntando a `127.0.0.1` (si había otro, lo
  guarda como `.env.local.anterior`). Se niega a correr si algo apunta a `supabase.co` o al pooler.
- `node scripts/dev-local.mjs --stop` apaga el Supabase local y Docker (la compu tiene poca memoria).
- El seed de desarrollo trae fotos de prueba de servicios y barberos (`supabase/seed-fotos/`, recortes de las
  referencias de NAVA): `seed-dev.mjs` las sube al Storage local con las rutas que les pone `seed.sql`. Solo desarrollo.
- Entrar a mano al panel o a NAVA Admin sin app autenticadora: `node scripts/codigo.mjs` (o `… dueno`) muestra el
  código de dos pasos del momento de las cuentas de prueba (claves de `.e2e-totp.json`, solo desarrollo).
- e2e: `npm run build`, `npx next start -p 3000` en otra terminal, `node scripts/e2e-mfa-setup.mjs` (una vez
  por base nueva) y `npm run e2e`.

## Regla 1 — Multi-tenant: ninguna barbería ve datos de otra

- Toda tabla con datos de negocio lleva `tenant_id uuid not null references public.tenants(id)`.
- Las consultas del panel se resuelven siempre dentro del tenant activo de la usuaria
  (por membresía). En la página pública, el tenant sale del `slug` y solo se exponen datos
  a través de funciones como `get_public_studio(slug)`, sin ids internos.
- Nunca confiar en un `tenant_id` enviado por el navegador: el servidor lo deriva de la
  sesión/membresía y la base lo vuelve a validar con RLS.
- NAVA Admin **no** tiene acceso a clientes, turnos ni caja de las barberías. Tampoco por
  `audit_logs`: las tablas con datos personales usan auditoría sin valores (ver `client_profiles`).
- Las barberías no se borran: se suspenden o cancelan. Suspender = solo lectura.

## Regla 1b — Hosts, barbería actual y marca blanca

- La barbería sale **siempre del host** (`src/proxy.ts` + `src/lib/host.ts`): `{slug}.<raíz>` →
  `/sites/[site]/…`, `admin.<raíz>` → `/platform/…`. Las rutas internas no se piden directo.
- En Server Actions y Route Handlers, usar `currentStudio()` / `currentStaff()`
  (`src/lib/request.ts`, `src/lib/auth.ts`); nunca un slug o `tenant_id` del formulario.
- El proxy no autoriza: cada página del panel llama a `requireStaff` / `requirePermission`, y
  cada acción vuelve a verificar con `currentStaff()` + `can()`.
- **Marca (regla definitiva):** por defecto, el sitio y el panel de TODAS las barberías se ven con la
  marca NAVA (logo completo de NAVA y colores de NAVA). Solo si la barbería activa su **marca
  propia** en `/admin/marca` (`tenant_settings.brand.enabled = true`) se muestran sus colores y su logo O
  su nombre en letra grande, **nunca los dos** («Qué se muestra», `brand.show` = `logo` | `name`; sin elegir:
  el logo si hay, si no el nombre, ver `brandShows`), siempre con el logo de NAVA chiquito debajo ("by" +
  logo). «Logo» sin logo cargado no se guarda (acción y `app.validate_brand`). Lo decide `studioBrand()`
  (`src/lib/studio-brand.ts`: `logoSrc` solo con «Logo») y lo dibujan `BrandLarge` / `BrandCompact`
  (`src/components/cleo/brand.tsx`) en el sitio, los login, la bienvenida, el menú del panel y la vista previa
  de Marca. El título de la pestaña siempre lleva el nombre de la barbería. En el seed, Lavalle va sin marca propia.
- **App instalable** (`src/lib/app-manifest.ts`): cada barbería tiene su manifest (`/app/manifest`, abre en `/`) y
  el de su panel (`/app/manifest-panel`, abre en `/admin`), con íconos en `/app/icono/180|192|512`. Rutas SIN
  extensión (el matcher del proxy saltea `.png`/`.webmanifest`) dentro de `/sites/[site]`: salen del host y
  llevan la CSP. Ícono: el **ícono de la app** de la barbería (`brand.icon_path` = `<tenant>/icon-<uuid>`, campo
  propio en Marca, separado del logo; con la marca propia activada, pasa por `processImage` y `squareAppIcon`,
  PNG opaco sobre su color) o el de NAVA. El logo NO se usa para el ícono. Cambios acá: `npm test`,
  `node scripts/e2e-app-install.mjs` y `./scripts/test-db.sh` (`07`, `61`).
- **Foto de portada** (`brand.cover_path` = `<tenant>/cover-<uuid>`, campo propio en Marca, `processImage` como foto): es
  el fondo de la bienvenida con la marca propia activada; si no, el poste de NAVA (`public/fondos/bienvenida.webp`).
  Lo decide `welcomeCover` (`src/lib/brand.ts`). La foto y el degradé que la oscurece detrás del logo o el nombre
  llevan `data-decor="foto"`. Cambios acá: `./scripts/test-db.sh` (`62`), `node scripts/e2e-auth.mjs` y
  `node scripts/decor-check.mjs bienvenida`.
- Contenido cargado por una barbería se renderiza escapado (sin `dangerouslySetInnerHTML`): el
  sitio público y el panel comparten origen y cookies.
- Colores: solo hex validados (`src/lib/brand.ts`, y `app.validate_brand` en la base). El
  contraste se controla con tests (`theme.test.ts`); el dorado/acento nunca es texto chico.

## Diseño (tema de NAVA)

- Tema único **oscuro**: negro/grafito liso, champagne metálico y tarjetas grafito con borde fino (`.glass`,
  nombre heredado). La referencia que manda es `docs/referencias/pantallas-2.jpg` (las otras de esa carpeta,
  como apoyo). El rediseño de NAVA está en curso. Tokens en `src/app/globals.css`; los colores propios de una
  barbería se validan para fondo oscuro. Sin aureolas ni brillos difuminados.
- **Tipografía: una sola letra, Outfit (sin serifa)**, en el sitio, los login, el panel, NAVA Admin y los emails
  (`Outfit, Arial, Helvetica, sans-serif`, también en `supabase/templates/`). La serif heredada se borró y
  `font-serif` no existe (`--font-serif: initial`); `src/lib/no-serif.test.ts` falla si vuelve una fuente,
  utilidad o pila con serifa. Escala de `pantallas-2`: título de pantalla (`h1`) `text-[1.7rem] leading-tight
  font-semibold` (el saludo del inicio); título de sección (`h2`) `text-[1.06rem] font-semibold` («Próximo
  turno»); título de barra (pantallas con flecha atrás) 1,25rem semibold centrado; grupos («CORTES») en mayúsculas chicas con `tracking-[0.14em]`; el nombre de la barbería, semibold.
- Componentes en `src/components/cleo/`: `GlassCard`, `StatCard` (con `Sparkline`), `StatusPill`,
  `ActionTile`, `PageTitle`, `InitialsAvatar`, logo (`cleo-logo.tsx`: el de NAVA, redibujado de
  `docs/referencias/logo.jpg`, una letra por trazo con el reflejo diagonal de `svg-defs.tsx`; trazos en
  `cleo-logo-paths.ts`. En todos lados va el trazo **fino** de la bienvenida de `pantallas-2`; el grueso
  (`bold`) solo en el «by NAVA» chiquito (`h-[0.62rem]`), donde el fino no se lee. El ícono de la app es solo la
  N, gruesa), menú y barra
  inferior (`nav.tsx`), calendario del mes y bienvenida (`welcome.tsx`, ≤ 2 s, una vez por sesión).
- Los degradados SVG compartidos se definen UNA vez (`svg-defs.tsx`): un id repetido dentro de un
  elemento oculto hace que no se pinte en ningún lado.
- Nada de números ni gráficos inventados: tarjetas, curvas, calendario y actividad salen de la base
  y no se muestran si no hay datos. Menús solo con secciones que existen.
- **Nada de la decoración de Cleo** (cintas de seda, medias lunas, estrellas, emblema) ni de los reflejos
  difuminados. La decoración de NAVA sale de `pantallas-2`: fotos oscuras en sepia que se funden en negro con un
  degradé (bienvenida: poste de barbería; inicio: cliente abajo; turnos: sillón a la derecha; están en
  `public/fondos/`), franjas diagonales metálicas cobre/champagne como el poste (esquina del inicio) y un reflejo
  diagonal tenue (perfil y menú). Va con `position: absolute` en un contenedor `relative isolate` (el body y el
  layout del sitio): con `fixed`, Chrome cambia el suavizado de todos los textos.
- Toda decoración lleva `data-decor`. Regla: **la decoración nunca pasa por debajo de un texto**, con una
  excepción aprobada: las fotos de fondo (`data-decor="foto"`) y el reflejo tenue (`data-decor="reflejo"`)
  pueden ir debajo de un texto si el contraste del texto es de **4,5:1 o más** contra el píxel más claro y el
  más oscuro que tiene debajo (se oscurece la foto con el degradé lo necesario). Las franjas y todo lo demás,
  nunca. `node scripts/decor-check.mjs` saca cada pantalla (320 a 1440 px) con y sin la decoración estricta
  (falla si cambia un píxel debajo de un texto) y sin textos, para medir ese contraste (falla por debajo de 4,5:1).
  Si se agranda una foto o un reflejo, correrlo con las tres marcas.
- Con marca propia, la decoración (franjas y reflejo, íconos de `ActionTile`, sellos de fidelidad, ítem activo
  de la barra inferior) toma los colores de la barbería: `brandCssVars` define `--decor-*` desde
  `--gold`/`--primary` y el layout del sitio las repite en `:root` (`brandRootCss`). Cada color de decoración
  se escribe `var(--decor-x, <color de NAVA>)`: sin marca, igual que NAVA.
- Capturas para comparar con las referencias: `node scripts/screenshots.mjs p-` (y `cmp-`).
- Sitio de clientes en el celular: `node scripts/mobile-check.mjs` (375 px; `MOBILE_WIDTHS="320 375"`) falla si
  un texto se corta, se sale de su botón o tarjeta, queda tapado o encimado, o hay desplazamiento lateral.
- `mobile-check` y `decor-check` corren con tres marcas de Lavalle (`scripts/brand-variants.mjs`: `cleo`, `nombre`
  sin ícono, `logo` con ícono; `MARCAS="logo"` para elegir) y al final la dejan como estaba. Solo en el Supabase
  local. decor-check completo tarda más de 10 minutos: correrlo por marca (`MARCAS=…`).
  «Mis turnos» (`/mis-turnos`) y «Mis datos» (`/mi-ficha`) son pantallas separadas.
- **Inicio del sitio** (`sites/[site]/page.tsx`, como `pantallas-2`): sin encabezado (la marca va en la bienvenida);
  saludo «Hola, {nombre} 👋», «Reservar turno», «Próximo turno» (foto del barbero del catálogo o sus iniciales),
  accesos Servicios · Mi perfil · Historial (más Tienda si está visible) y `HomeBand` (foto del cliente y franjas,
  sin texto encima). Debajo sigue el resto (fidelidad, descripción, servicios, contacto, seña). Las capturas con
  sesión usan `cliente02@e2e.test` (seed).
- **Barra de abajo del cliente** (`BottomNav` + `siteNav`, como `pantallas-2`): Inicio · Turnos (reservar; sin reservas
  online, mis turnos) · Servicios (corona) · Perfil (`/mi-ficha`), más Tienda antes de Perfil solo si la tienda tiene
  productos visibles. Plana y casi negra, activo en champagne (`--decor-active`). Perfil también se marca en
  «Mis turnos» y «Mis compras» (`also`); «Mis compras» se ofrece en «Mis datos».
- **Pantallas con flecha atrás** (Servicios y las que siguen): `ScreenShell` (`src/components/site/screen-shell.tsx`),
  flecha a la izquierda, título de barra centrado (1,25rem semibold), sin marca arriba, y la barra de abajo.
- **Servicios** (`/servicios`, como `pantallas-2`): tarjetas con la foto a la izquierda fundida en la tarjeta
  (`.nava-service-photo`; sin foto, tijera), nombre, precio y flecha; agrupadas por categoría (título del grupo solo si
  hay más de una). Tocar uno arranca la reserva con ese servicio (con reservas online y algún barbero que lo haga).
  El inicio ya no lista servicios: muestra los barberos (`BarbersSection`).
- **Reserva, pasos 2 y 3** (`reservar/[service]/page.tsx`, solo diseño; disponibilidad, precio y seña como siempre):
  «Elegí tu barbero» con fotos redondas o iniciales (primera referencia, `pantallas.jpg`) y «Turnos» como
  `pantallas-2`: días en chips, horarios en columna a la izquierda (50 %), el sillón a la derecha
  (`.nava-turnos-photo`), sin barra de abajo. El horario elegido va en la URL (`?hora=`, solo si está entre los
  libres) y «Confirmar turno» lleva a `/reservar/confirmar` de siempre. El calendario de arriba abre «Más días».
- **Mis turnos** (`/mis-turnos`, `MyBookings`; pantallas-2 no la tiene, sigue la primera referencia): pestañas
  Próximos / Historial (`?tab=historial`), tarjeta por turno (fecha, foto o iniciales del barbero, servicio, estado,
  flecha a su reserva y «Cancelar turno» → la pantalla de cancelar de siempre, solo en turnos activos) y «Reservar
  uno nuevo». Lista de espera y saldo a favor siguen debajo. El acceso «Historial» del inicio abre esa pestaña.
- **Perfil** (`/mi-ficha`, como `pantallas-2`): reflejo diagonal tenue (`.nava-profile-sheen`, `data-decor="reflejo"`),
  iniciales, nombre y email; tarjeta con Mis turnos («N próximos»), Mi historial, Mis compras (si hay tienda o
  pedidos) y Mis datos; «Cerrar sesión» champagne. Debajo, en la misma página, «Mis datos» (`#datos`, al que lleva el
  engranaje): formulario, salud, fidelidad y privacidad. Sin «Notificaciones» (no existe esa opción).
- **Menú del panel y de NAVA Admin** (`PanelNav`, como `pantallas-2`): fondo casi negro con reflejo tenue
  (`.nava-menu-sheen`, `data-decor="reflejo"`), activo en una franja grafito con ícono y texto champagne
  (`--decor-active`), X sin círculo y «Cerrar sesión» en cápsula con borde champagne bajo un filete.
- `TimezoneNote` compara la hora de las zonas (`sameClock`), no el nombre (Chrome dice `America/Buenos_Aires`).

## Regla 2 — RLS obligatoria en cada tabla nueva

Cada migración que cree una tabla debe, en la misma migración:

1. `alter table ... enable row level security;`
2. Definir políticas explícitas por operación usando los helpers existentes del esquema
   `app` (`app.is_member`, `app.has_permission` / `app.can`, `app.tenant_is_writable`,
   `app.is_platform_admin`). No reinventar chequeos.
3. No otorgar nada a `anon`. Lo público se expone solo vía RPC.
4. Toda función `SECURITY DEFINER` lleva `set search_path` fijo y valida permisos adentro.
5. Agregar tests en `db/tests/` que prueben que la barbería A no lee ni modifica filas de B,
   y correr `./scripts/test-db.sh`. Los tests "meta" fallan si una tabla queda sin RLS.

Además:
- Referencias entre tablas de una barbería con **claves compuestas** `(tenant_id, x_id) →
  (tenant_id, id)`: la base impide mezclar barberías aunque falle la RLS.
- Lo que un turno pueda referenciar (servicios, barberos) **no se borra: se archiva**.
- Comparaciones de texto sin mayúsculas con `lower(x collate "und-x-icu")` (en locale C,
  `lower()` no convierte letras con acento ni la Ñ).
- Escrituras de varias filas que tienen que ser "todo o nada" (por ejemplo, la semana de un
  horario): función `SECURITY INVOKER` (la RLS sigue aplicando), no varias llamadas sueltas.
- No modificar migraciones ya aplicadas: crear una nueva con timestamp posterior.
- Entornos: NAVA todavía no tiene producción (ver «Infraestructura»); cuando exista, migraciones solo a
  mano con backup, dry-run y `--db-url`, y nunca seed, tests ni e2e. La base de Cleo no se toca jamás.
  **Desarrollo** es el Supabase local (`node scripts/dev-local.mjs`): migraciones y seed (`seed-dev.mjs --local`, con la contraseña de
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
  reserva. La anticipación se calcula con la zona horaria de la barbería
  (exactamente 24 h = conserva; 23:59 = pierde). La seña es **por servicio** (`services.requires_deposit`,
  por defecto sí): si el servicio la pide, va del 1 al 100% (la de la barbería o la propia del servicio); si no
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
  la barbería (`mark_deposit_paid_offline`, permiso de caja). Ninguna migración
  puede crear simulaciones de pago (`no-fake-payments.test.ts`); la de desarrollo vive en el seed.
- Fechas y horas siempre en la zona de la barbería (`src/lib/booking-format.ts`).
- Cambios en reservas: correr también el test de concurrencia (`./scripts/test-db.sh` lo incluye).
- Ocupan horario (restricción `appointments_no_overlap` y disponibilidad): esperando pago,
  confirmado y **atendido**. Una falta libera el horario.
- Turnos simultáneos: cada barbero atiende `max_parallel` clientes a la vez (1 a 3, solo con
  `set_professional_capacity`). Cada turno tiene un lugar (`lane`, no cambia) que asignan
  `app.create_appointment` y la reprogramación; la exclusión es por (barbería, barbero, lugar, horario)
  y la disponibilidad cuenta lugares libres (`app.free_lane`). Nunca insertar un turno sin pasar por ahí.
- Horarios: `tenant_settings.slot_mode` = `interval` (cada X minutos dentro del horario de atención) o
  `fixed` (solo las horas de `fixed_start_times`, de la barbería o propias de un barbero, sin mirar el
  horario de atención; bloqueos, turnos y capacidad siguen valiendo). Lo deciden `app.free_slots` y
  `app.staff_slot_ok`; se cambia solo con `set_slot_mode` / `set_fixed_start_times`.
- Recargos (`surcharges`, días + franja + %): si un turno EMPIEZA en varios, el mayor. Los aplica SOLO
  `app.create_appointment`: `price_minor` es el TOTAL (`base_price_minor + surcharge_minor`, restricción) y
  la seña sale del total; la foto guarda %, monto y texto. El cliente lo ve en `preview_booking` y reserva
  con `create_online_booking_checked` (recibe el total mostrado). Al reprogramar decide
  `tenant_settings.reschedule_surcharge`: `none` conserva lo acordado; `in_studio` suma la diferencia en
  `surcharge_due_in_studio_minor` (se paga en la barbería, la seña no cambia; `appointments_deposit` la
  descuenta) y `app.reschedule_appointment` recibe el recargo mostrado.
- Turnos sin barbero y máximo por horario: con `unassigned_enabled`, «cualquiera» crea el turno con
  `professional_id` null («Cualquier barbero», precio y duración del servicio). Se asigna SOLO con
  `assign_appointment` (libre, sin bloqueo; el trigger de lo acordado solo deja «sin → con»). Toda reserva o
  reprogramación toma `app.lock_studio_capacity` (siempre primero) y cumple `app.studio_capacity_ok`
  (`max_concurrent` y `studio_capacity_days`, con y sin barbero). Marcar asistencia o cerrar como atendido
  exige barbero. Nunca insertar un turno sin pasar por `app.create_appointment`.
- Reprogramar: `app.reschedule_appointment` recibe `p_by` (`client` | `studio`); con `studio` la seña pasa entera
  (`transferred`) aunque falte menos que la ventana. Desde el sitio siempre `client`.
- Tarjeta de fidelidad: sellos SOLO por el trigger al pasar a «atendido» (`loyalty_stamps`, solo agregado); con N
  sellos la base arma un premio (`loyalty_rewards`, texto del dueño). El premio lo reserva SOLO
  `app.create_appointment` con la ficha bloqueada (turno sin seña, `requires_deposit = false`); el trigger del turno
  lo marca usado (atendido), lo devuelve (cancelado/falta/vencido) o lo pasa (reprogramado). El dueño lo aplica
  en la caja como descuento o adicional.
- Cambiar servicio: `change_appointment_service(turno, servicio, p_expected_total)` (cancela como barbería con saldo
  a favor + `create_appointment` en el mismo horario), todo o nada; vista previa con `preview_change_service`.
- Días cerrados (panel → «Días cerrados»): bloqueos de día completo en `schedule_blocks`, guardados por mes
  con `set_closed_days` (todo o nada, recibe los turnos que se mostraron; nunca cancela turnos).

## Regla 4b — Cancelaciones, saldo a favor y asistencia (Sprint 6)

- La regla de la seña sale SOLO de `app.deposit_terms(reserva, momento)`: plazo en el reloj de la
  barbería con la ventana guardada en la reserva. Nunca calcularla en la pantalla.
- Toda acción con consecuencias de seña (cancelar, reprogramar) recibe la consecuencia que mostró
  la pantalla (`p_expected`) y la base la recalcula: si no coincide, no hace nada.
- Si cancela la barbería, el cliente nunca pierde la seña (saldo o devolución). En el panel siempre
  se pregunta quién cancela.
- Saldo a favor: `client_credit_entries` es de solo agregado y por lotes que vencen; se escribe
  solo con las funciones `app.*_credit*` (bloqueando la ficha del cliente). Se usa en la seña
  de una reserva que queda por pagar (nunca si la seña se cobró en la barbería) o, **si el cliente lo
  pide**, como medio de pago al cobrar el turno en la caja (`charge_appointment`). Ese uso queda en el
  libro de caja como «saldo a favor usado» y no suma a lo que entró (esa plata ya entró con la seña).
- El resultado de la seña (`deposit_outcome`) se fija una sola vez al cerrar el turno.
- Faltas: solo `agenda.manage`; el barbero marca llegó/empezó/terminó en sus turnos
  (`agenda.mark_own`) y ve solo sus clientes (`clients.read_own`, sin pagos ni saldo).
- Notas internas (`client_notes`): el cliente nunca las ve; no se editan ni borran (se ocultan).
  Alergias: dato de salud, la auditoría guarda solo qué campo cambió.

## Regla 1c — Acceso de clientes (Google o email y contraseña)

- Una cuenta de NAVA (Supabase Auth) sirve en todas las barberías; la ficha es por barbería y se crea o
  vincula SIEMPRE con `ensure_client_profile` (barbería del host) después de abrir la sesión: login con
  email, vuelta de Google (`/auth/callback`) y links de email (`/auth/confirm`).
- Registro: nombre, email, WhatsApp (obligatorio, va a la ficha) y contraseña de 10 a 72
  (`clientSignUpSchema`), con confirmación por email. «Ya tenés cuenta» se dice sin mostrar datos de
  la cuenta ni de otras barberías. El error de login es genérico; «olvidé mi contraseña» y reenviar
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
  con el dominio de NAVA; en desarrollo, email propio o «Confirm email» apagado solo en desarrollo.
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
- Lo cobrado en la barbería va siempre en la caja abierta de hoy (`app.lock_open_session`). Orden de
  bloqueo: caja → turno → ficha del cliente. Lo online no usa caja y no se cuenta al cerrar.
- Cierre a ciegas: nunca mostrar el efectivo esperado antes de contar. La foto del cierre no cambia.
- El saldo a favor usado (medio `client_credit`) no suma a lo que entró en ningún total.
- Permisos: `cash.manage` cobrar, `cash.discount` descuentos, `cash.expenses` gastos/ingresos/retiros,
  `cash.close` cerrar/anular/ajustar, `reports.read` períodos y CSV.
- Cambios en la caja o en pagos: `./scripts/test-db.sh` (incluye `cash_race.sh`), `npm run e2e`
  (e2e-cash) y `npm run e2e:pagos`.

## Regla 5 — Mercado Pago

- Cada barbería cobra en **su** cuenta (OAuth). Los tokens se cifran en el servidor
  (`src/lib/payments/crypto.ts`) y solo se leen con las funciones `svc_mp_*` (únicamente
  `service_role`, vía `src/lib/payments/service-client.ts`). Nunca en logs ni respuestas.
- Un pago se registra SOLO después de consultarlo a la API de Mercado Pago con el token de la
  barbería (`processPayment` → `svc_mp_sync_payment`); la base decide con `app.apply_mp_payment`.
  Ni el aviso ni la vuelta del Checkout confirman nada.
- `tenant_settings.payments_connected` solo lo cambian las funciones de conexión. Con
  `MP_API_BASE_URL` solo se puede apuntar a `localhost` (Mercado Pago simulado de los e2e).
- Cambios en pagos: `./scripts/test-db.sh` (incluye `payment_race.sh`) y `npm run e2e:pagos`.

## Regla 5b — Transferencias (Sprint 9)

- Cada barbería elige sus medios (`set_payment_methods`): Mercado Pago, transferencia o los dos. Las
  reservas online y la tienda piden al menos un medio listo (`app.payments_ready`), no Mercado Pago.
- Alias/CBU en `transfer_accounts` (solo `save_transfer_account`, auditada). Cada pago guarda la foto de
  los datos que vio el cliente (`transfer_payments.account_snapshot`); nunca se le muestra la tabla.
- Flujo: `start_transfer_payment` → comprobante (`submit_transfer_receipt`, bucket privado
  `transfer-receipts`, hash para avisar repetidos) → `confirm_transfer` / `request_transfer_receipt`
  («pedir otro», vuelve el tiempo para pagar) / `reject_transfer`. Los estados solo avanzan (trigger).
- Con el comprobante subido, el horario queda apartado hasta la hora del turno (el pedido, sin
  vencer) y no se acepta otro pago: Mercado Pago se devuelve como duplicado y la caja no cobra la seña.
- Confirmar recibe el monto que mostró la pantalla; la caja anota sola `deposit_transfer` /
  `shop_sale_transfer` (medio transferencia, sin caja del día). La devolución la hace la barbería desde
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
- **Dos pasos:** dueño y encargado (roles del sistema `owner`/`manager`) y NAVA Admin necesitan sesión
  `aal2` de menos de 30 días; lo exigen `app.is_member` / `app.has_permission` / `app.is_platform_admin`
  y `requireStaff` / `currentStaff` / `requirePlatformAdmin`. Los tests de base usan `tests.login` (con
  aal2) o `tests.login_mfa`; los e2e, `.e2e-totp.json` (`scripts/e2e-mfa-setup.mjs`).
- **Comprobantes:** se registran solo con la firma del servidor (`signReceipt`, `RECEIPT_SIGNING_KEY` =
  Vault `cleo_receipt_key`). Links firmados de 60 s con `receiptRedirect` (los PDF se descargan).
- **Imágenes:** toda subida pasa por `processImage` (`src/lib/image.ts`: WebP, tamaño máximo, sin metadatos).
- **Nada de desarrollo en producción:** `APP_ENV=production` en el hosting de producción; la app no arranca con pago
  simulado, Mercado Pago simulado, `SEED_PASSWORD`, dominio localhost o la clave de prueba del captcha
  (`src/lib/app-env.ts`). La base de producción lleva la fila de `app.environment_mark` (`app.environment()`; en Supabase no se
  puede `alter database … set`), y el seed y las `dev_*` se niegan. La contraseña de las cuentas de prueba está solo en `.env.local` (`SEED_PASSWORD`).
- **Monitoreo:** errores con `reportError` y avisos urgentes con `alertOwner` (`src/lib/monitoring.ts`);
  nunca datos personales (se filtran igual con `scrubPersonalData`).
- **Datos de salud:** sin consentimiento vigente (`client_consents`) no se guardan alergias.
- **Emails:** se anotan en `email_outbox` por triggers y los manda `/api/interno/emails`; no mandar
  emails desde una acción. «Te extrañamos» (`winback`) es por ficha y una sola vez: lo anota
  `app.queue_winback_emails()` (pg_cron diario) si la barbería lo prendió (`set_winback`); la baja va por
  token (`client_email_prefs`, que nadie del equipo lee) con botón en `/emails/baja`.
- **Dominio:** sale de `NEXT_PUBLIC_ROOT_DOMAIN` (un test falla si aparece escrito en el código).
- **Backups:** `backup.yml` (diario, .7z cifrado) y `restore-test.yml` (mensual), hoy deshabilitados en
  `.github/workflows-deshabilitados/` (se activan cuando NAVA tenga producción).
- Cambios en seguridad o accesos: `./scripts/test-db.sh` (incluye `41`–`44`), `npm run e2e` y `npm run e2e:pagos`.

## Regla 7 — NAVA Admin, planes y módulos (Sprint 11)

- NAVA Admin usa SOLO funciones `admin_*` (todas con `app.require_platform_admin()`: superadministradora
  con el código de dos pasos) que devuelven números agregados y datos del EQUIPO, nunca de clientes, y
  escriben `admin.*` en `audit_logs` (también al mirar el detalle de una barbería o buscar personas).
- Módulos (`reservas`, `tienda`, `caja`, `transferencias`, `mercadopago`) por plan (`plans`,
  `tenant_plans`) y validados en la base: `app.can` para `shop.*` y `cash.*`, y triggers donde nace cada
  cosa. Un módulo nuevo se agrega en los dos lados y en el panel (`hasModule`). Límites con triggers;
  el espacio, con `storage_allows` antes de subir desde el panel.
- Barbería suspendida: `get_studio_shell` / `getStudioShell` para el marco, el login y el panel (solo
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
