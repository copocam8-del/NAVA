# Cleo — plataforma SaaS para estudios de belleza

**Cleo** es una plataforma multi-tenant: cada estudio tiene su sitio (`{slug}.cleosuite.com.ar`) y su
panel (Cleo Manager, en `{slug}.cleosuite.com.ar/admin`), y la plataforma se administra desde Cleo
Admin (`admin.cleosuite.com.ar`). Por defecto, el sitio y el panel de cada estudio se ven con la marca
Cleo; si el estudio activa su **marca propia** (en «Marca»), se ven su nombre, su logo y sus
colores, con el logo de Cleo chiquito.
**Barbería Lavalle** (`lavalle`) es el primer estudio cliente.

- Sprint 1: base de datos multi-tenant (estudios, roles, permisos, invitaciones, auditoría).
- Sprint 2 ([plan](docs/sprint-2-plan.md)): renombre a Cleo, subdominios, acceso del equipo,
  clientas con Google, fichas por estudio y marca de cada estudio.
- Sprint 3 ([plan](docs/sprint-3-plan.md)): servicios, categorías, profesionales (con o sin
  cuenta), horarios con descansos, bloqueos, tiempo extra, fotos y catálogo en el sitio.
- Sprint 4 ([plan](docs/sprint-4-plan.md)): motor de reservas. Disponibilidad en el servidor,
  bloqueo temporal hasta pagar la seña (2 h), doble reserva imposible (restricción de la base
  y test de concurrencia), foto de lo acordado, código, historial, turno manual y reglas.
- Sprint 5 ([plan](docs/sprint-5-plan.md)): Mercado Pago. Cada estudio conecta su cuenta por
  OAuth (tokens cifrados, renovación automática), la seña se cobra con Checkout Pro en la cuenta
  del estudio y la reserva se confirma solo con el pago verificado contra la API (webhook
  idempotente + revisión cada 10 min). Pago tardío, devoluciones automáticas y conciliación.
- Sprint de diseño ([plan](docs/diseno-plan.md), [diferencias](docs/diseno/diferencias.md)): tema
  oscuro de Cleo calcado de las referencias (`docs/diseno/`), logo de Cleo en SVG, marca Cleo por
  defecto y marca propia opcional, bienvenida animada y todas las pantallas rediseñadas.
  Capturas: `docs/diseno/capturas/`.
- Sprint 6 ([plan](docs/sprint-6-plan.md)): cancelaciones y reprogramaciones con la regla de 24 h
  (hora del estudio, política aceptada), saldo a favor con libro de solo agregado y vencimiento
  (90 días, configurable), cancelación del estudio sin perjuicio para la clienta, faltas, agenda
  día/semana con acciones de un toque, fichas de clientas (notas internas, alergias) e
  indicadores de asistencia.
- Sprint 7 ([plan](docs/sprint-7-plan.md)): tienda de productos. Categorías, productos con fotos y
  variantes opcionales (hasta dos características, cada combinación con su stock), stock que nunca
  queda negativo (libro de solo agregado) y se reserva 30 min mientras se paga, alertas de stock
  bajo, carrito, pago con el Mercado Pago del estudio (confirmado solo por el servidor), retiro en
  el estudio, en el próximo turno o envío, pedidos con estados, «Mis compras» y productos vendidos.
- Sprint 8 ([plan](docs/sprint-8-plan.md)): caja. Un libro de movimientos de solo agregado con toda la
  plata (lo cobrado en el estudio y lo de Mercado Pago online, que entra solo), cobro del saldo del
  turno total o parcial y en varios medios (con adicionales, descuentos y saldo a favor), gastos,
  ingresos y retiros con categoría y comprobante privado, caja del día con apertura y cierre a ciegas
  por medio de pago, ajustes posteriores, totales por día y período y exportación a CSV.
- Sprint 9 ([plan](docs/sprint-9-plan.md)): pagar por transferencia. Cada estudio elige Mercado Pago,
  transferencia o los dos; la clienta ve el alias y el monto exacto, sube el comprobante y la reserva
  (o el pedido) queda «Verificando» con el horario apartado; el estudio confirma después de ver la plata,
  pide otro comprobante o rechaza; la caja anota la seña como transferencia.
- Sprint 10 ([plan](docs/sprint-10-plan.md), [lanzamiento](docs/lanzamiento.md)): seguridad y
  preparación para producción. Revisión de seguridad completa; encabezados (CSP con nonce, HSTS);
  límite de intentos en todos los accesos y captcha (Turnstile); verificación en dos pasos para dueñas,
  encargadas y Cleo Admin, exigida en la base; comprobantes firmados por el servidor y links de 60 s;
  trabas para que nada de desarrollo llegue a producción; monitoreo (Sentry, Telegram, `/api/salud`);
  consentimiento para datos de salud y páginas legales; emails de turno confirmado y recordatorio
  (listos para Resend); compresión de imágenes; CI en GitHub; backup diario cifrado
  ([backups](docs/backups.md)). Lo que falta cargar de cuentas propias: [pendientes](docs/pendientes-dueña.md).
- Sprint 11 ([plan](docs/sprint-11-plan.md)): Cleo Admin completo. Lista de estudios con estado, plan,
  último uso y números del mes (solo agregados), detalle con equipo, uso contra los límites, medios de
  pago y alertas, alta con link de invitación para la dueña, suspender y reactivar con motivo (el
  estudio queda en solo lectura con un aviso), planes y módulos validados en la base, abonos cargados a
  mano con vencidos y por vencer, buscador del equipo con reinicio de los dos pasos y registro de todo
  lo que hace Cleo Admin. Para la dueña: asistente «Primeros pasos» y la pantalla «Datos del estudio».
- Sprint 12 ([plan](docs/sprint-12-plan.md)): tablero de Cleo Admin. Tarjetas con curva, turnos por día,
  señas y ventas, calendario, reservas online o cargadas por el estudio, cancelaciones y faltas, abonos
  y altas/bajas por mes, actividad en vivo (cada minuto) y ranking, con filtro de 7/30/90 días y por
  estudio. Páginas «Uso» (primeros pasos y estudios con poco uso) y «Salud» (latido cada 5 minutos,
  caídas, resultado del backup diario y errores). Solo números agregados: nunca datos de clientas.

Hosting: **Render** (Web Service, Oregon, Starter) en `cleosuite.com.ar`. Producción: Supabase
`bitfpryusoonfbgdtxkg`; desarrollo: Supabase local en Docker. Ver "Infraestructura" en `CLAUDE.md`.

## Estructura

```
src/
  proxy.ts                     enruta por host (subdominio → estudio) y refresca la sesión
  app/
    page.tsx                   sitio de Cleo (dominio raíz)
    platform/                  Cleo Admin (admin.<raíz>): login y acceso de superadmins
    sites/[site]/              sitio de cada estudio (rewrite desde {slug}.<raíz>)
      page.tsx                 página pública con su marca
      reservar/ reserva/[código]           reserva online (pasos 1–4) y estado de la reserva
      ingresar/ auth/callback/ mi-ficha/   clientas: Google o email (registro, recuperar, contraseña
                                           nueva en ingresar/…; links de email en auth/confirm), sus datos y "Mis turnos"
      tienda/ tienda/[producto]/ tienda/carrito/   tienda, ficha de producto y carrito (en el navegador)
      compras/ compras/[código]/           "Mis compras" y seguimiento del pedido
      admin/                   panel del estudio: login, recuperar, restablecer, invitación,
                               inicio, agenda (día/semana), turnos (+ manual, detalle con
                               asistencia, cancelar y reprogramar), clientas (fichas, notas,
                               preferencias, saldo), asistencia, servicios (+ categorías),
                               profesionales, horarios, bloqueos, equipo, reglas de reservas,
                               marca (colores y logo), Mercado Pago (conectar, pagos recibidos),
                               productos (stock, vendidos, categorías, ajustes de la tienda), pedidos,
                               caja (hoy, cobrar, gastos, cerrar, movimientos, totales, cierres, categorías)
    api/pagos/                 Mercado Pago, en cualquier host: vuelta de OAuth, webhook, tareas internas
  lib/                         host, auth (DAL), validación, color/contraste, marca, Supabase
  components/cleo/             tema de Cleo: logo, seda, vidrio, tarjetas, pastillas, menú, barra inferior
  components/shop/             carrito (localStorage), ficha de producto, vista del carrito, seguimiento
  lib/payments/                cifrado, firma de webhooks, cliente de Mercado Pago, cuentas y flujos (server-only)
supabase/
  migrations/
    20261110000100_foundation.sql      estudios, configuración, políticas versionadas, perfiles, superadmins
    20261110000200_access_control.sql  permisos, roles, membresías, invitaciones + reglas anti-escalada
    20261110000300_audit.sql           auditoría de solo agregado
    20261110000400_rls.sql             privilegios por columna + Row Level Security
    20261110000500_rpc.sql             funciones de servidor (página pública, invitar, aceptar, Cleo Admin)
    20261110000600_function_search_path.sql  search_path = '' en las funciones que no lo fijaban
    20261110000700_cleo_rename.sql     renombre a Cleo: slugs reservados, "lavalle" liberado, mensajes
    20261110000800_tenant_domains.sql  dominios propios (preparación): tabla, RLS, resolución y RPC de Cleo Admin
    20261110000900_team_auth.sql       vista previa de invitación, email confirmado, equipo con emails
    20261110001000_client_profiles.sql fichas de clientas por estudio (vinculación por email, auditoría sin datos personales)
    20261110001100_brand.sql           marca validada en la base (contraste) + bucket de logos
    20261110001200_catalog.sql         categorías, servicios, profesionales, asignaciones (claves compuestas) + bucket de fotos
    20261110001300_schedule.sql        horarios por franjas, bloqueos y app.working_intervals
    20261110001400_public_catalog.sql  catálogo público (precio "desde", solo lo visible)
    20261110001500_schedule_rpc.sql    guardar la semana (todo o nada) y bloqueos con hora local
    20261110001600_booking_settings.sql  ventana 24 h, seña 1–100%, 2 h para pagar, reglas de reservas
    20261110001700_appointments.sql    reservas (foto de lo acordado), exclusión anti doble reserva, historial
    20261110001800_availability.sql    disponibilidad en el servidor (free_slots y funciones públicas)
    20261110001900_booking.sql         crear reservas online, vencimiento, "Mis turnos", liberar
    20261110002000_staff_booking.sql   turno manual, seña cobrada, cancelar sin seña, confirmación por pago
    20261110002100_booking_preview.sql vista previa del resumen (quién atiende y cuánto sale)
    20261110002200_expire_holds_cron.sql  limpieza de bloqueos vencidos cada minuto (pg_cron, Supabase)
    20261110002300_payment_accounts.sql   cuentas de Mercado Pago por estudio, tokens cifrados, OAuth (state)
    20261110002400_payments.sql        links de pago, pagos, eventos, avisos, devoluciones, pago tardío
    20261110002500_payments_cron.sql   revisión de pagos cada 10 min y tareas diarias (pg_cron + pg_net)
    20261110002600_brand_dark_theme.sql  marca propia opcional (brand.enabled) y validación para tema oscuro
    20261110002700_sprint6_enums.sql   estados nuevos: reprogramado, atendido, faltó; seña con saldo o transferida
    20261110002710_deposit_terms.sql   la regla de la seña: plazo en la hora del estudio (app.deposit_terms)
    20261110002720_credits_and_cancellation.sql  saldo a favor (lotes que vencen), cancelar (clienta/estudio), uso del saldo
    20261110002730_reschedule.sql      reprogramar (clienta una vez, panel sin límite)
    20261110002740_attendance.sql      llegó / empezó / terminó / faltó y corrección de faltas
    20261110002750_clients_agenda.sql  notas, preferencias, clients.read_own, directorio, agenda e indicadores
    20261110002760_manual_paid_keeps_credit.sql  la seña cobrada en el estudio no consume saldo
    20261110002770_completed_keeps_slot.sql      un turno atendido sigue ocupando su horario
    20261110002800_shop_catalog.sql    tienda: categorías, productos, variantes, libro de stock, ajustes, shop.orders
    20261110002810_shop_orders.sql     pedidos: cotizar, comprar con reserva de stock, vencer, estados, retiro en el turno
    20261110002820_shop_payments.sql   pago de pedidos con Mercado Pago, pago tardío, cancelar con devolución
    20261110002830_shop_reports.sql    productos vendidos
    20261110002840_shop_photos.sql     fotos de un producto de a una
    20261110002850_client_email_auth.sql  clientas con email: límite de intentos y WhatsApp de la cuenta en la ficha
    20261110002900_cash_ledger.sql     caja: libro de movimientos, cajas del día, foto del cierre, categorías, comprobantes, permisos
    20261110002910_cash_sessions.sql   abrir, ingresos/gastos/retiros, comprobante, anular, cerrar a ciegas, ajustes
    20261110002920_cash_charges.sql    saldo del turno y cobro (combinado, parcial, adicionales, descuentos, saldo a favor)
    20261110002930_cash_online.sql     Mercado Pago online, devoluciones y contracargos entran solos al libro; importación
    20261110002940_cash_reports.sql    movimientos, totales por día y período, «Debe», cierres e inicio
  seed.sql                             SOLO desarrollo: Barbería Lavalle + Estudio Prueba (idempotente)
db/
  local/00_supabase_shim.sql           SOLO local: imita auth, roles y Storage de Supabase
  tests/lib/setup.sql, finish.sql      framework común (transacción, asserts, atajos de sesión)
  tests/01…25_*.sql                    aislamiento, renombre, seed, dominios, equipo, fichas, marca,
                                       catálogo, horarios, catálogo público, RPC de horarios, reglas
                                       de reservas, reservas, disponibilidad, reserva online, panel
                                       y vista previa, cuentas de Mercado Pago, pagos y Sprint 6
                                       (regla de 24 h, cancelación, saldo, reprogramar, asistencia,
                                       fichas, agenda e indicadores) y Sprint 7 (26…30: catálogo de
                                       la tienda, stock, pedidos, pagos de pedidos y vendidos) y Sprint 8
                                       (32…36: libro, cajas, cobros, lo online y reportes) y Sprint 9
                                       (37…40: medios de pago, transferencias, flujo y caja)
  tests/concurrency/booking_race.sh    20 clientas a la vez por el mismo horario (base comprometida)
  tests/concurrency/payment_race.sh    20 avisos del mismo pago / 20 pagos de la misma reserva a la vez
  tests/concurrency/credit_race.sh     20 reservas con el mismo saldo; ajustes y reservas; cancelar vs. falta
  tests/concurrency/shop_race.sh       20 compras a la vez por la última unidad; avisos y pagos de un pedido a la vez
  tests/concurrency/cash_race.sh       20 aperturas, retiros y cobros del mismo turno a la vez; cobros mientras se cierra
  tests/concurrency/transfer_race.sh   20 confirmaciones a la vez; confirmar vs. rechazar; confirmar vs. pagos de Mercado Pago
scripts/
  test-db.sh                           levanta Postgres temporal, migra, siembra y testea (Linux y Windows)
  e2e-auth.mjs, e2e-catalog.mjs,       pruebas de punta a punta contra la app y Supabase de desarrollo
  e2e-booking.mjs                      (incluye 10 envíos simultáneos al mismo horario)
  e2e-agenda.mjs                       Sprint 6: cancelar, saldo, cambiar día, agenda, asistencia, fichas
  e2e-shop.mjs                         Sprint 7: tienda, compra, pedidos, 10 compras por la última unidad
  e2e-cash.mjs                         Sprint 8: abrir, cobrar, gastos, anular, cerrar a ciegas, ajustes, CSV, 10 cobros a la vez
  e2e-transfer.mjs                     Sprint 9: medios de pago, alias, comprobante, verificar, pedir otro, rechazar, caja, tienda
  e2e-client-auth.mjs                  clientas con email: registro, confirmar, ingresar, bloqueo, recuperar
  e2e-payments.mjs, fake-mercadopago.mjs  Mercado Pago de punta a punta con un Mercado Pago simulado
  screenshots.mjs                      capturas de las pantallas (Chrome/Edge sin ventana)
  e2e-lib.mjs                          helpers compartidos de los e2e
```

## Levantar la app en local

Todo contra el **Supabase local en Docker** (nunca contra producción). Hace falta Docker Desktop.

1. `npm install`
2. `node scripts/dev-local.mjs`: levanta Docker y el Supabase local, aplica las migraciones, carga el seed
   con las cuentas de prueba y arma `.env.local` apuntando a `127.0.0.1` (si había otro `.env.local`, lo
   guarda como `.env.local.anterior`). Se puede repetir.
3. `npm run dev` y abrir en Chrome, Edge o Firefox:

| URL | Qué es |
|---|---|
| `http://localhost:3000` | Sitio de Cleo |
| `http://lavalle.localhost:3000` | Sitio de Barbería Lavalle |
| `http://lavalle.localhost:3000/reservar` | Reservar un turno (como clienta) |
| `http://lavalle.localhost:3000/tienda` | Tienda (se prende en el panel: Productos → Ajustes de la tienda) |
| `http://lavalle.localhost:3000/admin` | Panel de Barbería Lavalle (Turnos, Servicios, Profesionales, Horarios, Bloqueos, Equipo, Reservas, Marca) |
| `http://estudio-prueba.localhost:3000` | Sitio de Estudio Prueba |
| `http://admin.localhost:3000` | Cleo Admin |

Los navegadores resuelven `*.localhost` solos. Cada subdominio tiene sus propias cookies,
igual que en producción: iniciar sesión en Lavalle no abre sesión en otro estudio.

En Windows, Node, `curl` y otras herramientas de terminal **no** resuelven `*.localhost`.
Para probar desde la terminal: `curl -H "Host: lavalle.localhost:3000" http://localhost:3000/`
(o agregar entradas en `C:\Windows\System32\drivers\etc\hosts`).

Al terminar: `node scripts/dev-local.mjs --stop` (apaga el Supabase local y Docker).

**Usuarias de prueba** (seed, solo en el Supabase local). La contraseña de todas es la de `SEED_PASSWORD`
en `.env.local` (la genera `dev-local.mjs`): **no está en el repo**. Para volver a cargar el seed:
`node scripts/seed-dev.mjs --local`.

| Email | Rol |
|---|---|
| `admin@cleo.test` | Cleo Admin |
| `dueno@barberialavalle.test` | Dueña de Barbería Lavalle |
| `encargado@barberialavalle.test` | Encargada de Barbería Lavalle |
| `barbero@barberialavalle.test` | Profesional de Barbería Lavalle |
| `recepcionista@barberialavalle.test` | Recepción de Barbería Lavalle (cobra; no registra gastos ni cierra la caja) |
| `duena@estudioprueba.test` | Dueña de Estudio Prueba |
| `externa@otro.test` | Sin estudio (para probar invitaciones) |
| `clienta01@e2e.test` … `clienta10@e2e.test` | Clientas con contraseña para los e2e de reservas |

Las clientas reales entran con Google. Para probar la reserva sin Google en desarrollo, el e2e
usa esas cuentas con contraseña. Con `NEXT_PUBLIC_ENABLE_SIMULATED_PAYMENTS=true` en
`.env.local`, la reserva muestra **"Simular pago aprobado (solo desarrollo)"**: confirma por el
mismo camino que el webhook real. La función que lo hace solo la crea el seed, así que en
producción no existe.

## Tests

```bash
npm test              # unitarios (Vitest): host, validación, contraste del tema y de marcas, contacto
npm run lint
./scripts/test-db.sh  # base de datos: un resumen por archivo («38 tests · 38 ok · 0 fallidos»)
ONLY="21 22" ./scripts/test-db.sh   # solo esos archivos; ONLY=race: solo la concurrencia

# De punta a punta, contra la app compilada y el Supabase LOCAL (node scripts/dev-local.mjs):
npm run build && npx next start -p 3000   # en otra terminal
node scripts/e2e-mfa-setup.mjs            # una vez: «celulares» de prueba para los dos pasos (.e2e-totp.json)
npm run e2e           # e2e-auth, e2e-catalog, e2e-booking, e2e-agenda, e2e-shop, e2e-cash, e2e-transfer,
                      # e2e-privacy, e2e-emails (con Resend simulado en localhost:4020), e2e-platform
                      # (Cleo Admin y asistente) y e2e-client-auth
# Si el puerto 3000 está ocupado: npx next start -p 3100 y E2E_PORT=3100 npm run e2e

# Mercado Pago de punta a punta (levanta su propio next start con un Mercado Pago simulado
# en localhost:4010; necesita npm run build, el puerto 3000 libre y el .env.local de dev-local.mjs):
npm run e2e:pagos
```

`e2e:pagos` conecta Mercado Pago por OAuth (con PKCE), paga señas, manda avisos firmados (y
mal firmados, repetidos y en paralelo), prueba la revisión sin webhook, la devolución de un
pago tardío, la renovación y la revocación de tokens, la conciliación y desconectar. Al final
deja Lavalle como el seed (`dev_restore_seed_payments`, que solo existe en el seed).

**CI (Sprint 10):** cada push a `main` corre en GitHub Actions lint, unitarios, build, `npm audit
--omit=dev` y todos los tests de base (`.github/workflows/ci.yml`). Render despliega solo si pasa.
Los e2e necesitan el `.env.local` que arma `node scripts/dev-local.mjs` (Supabase local, `SEED_PASSWORD`,
`RECEIPT_SIGNING_KEY`, `CRON_SECRET`, la clave de prueba del captcha y el Resend simulado). Nunca se corren
contra producción.

`test-db.sh` corre todo dentro de una transacción que se descarta, en un Postgres temporal
propio (puerto 54329) que borra al terminar. Requiere PostgreSQL 15 o superior. Al final corre
el **test de concurrencia** sobre una copia con datos comprometidos: 20 conexiones intentan el
mismo horario a la vez y tiene que quedar exactamente una reserva. Sin la restricción de la base
quedaban 11: el chequeo del código no alcanza, lo garantiza la base.

`npm run e2e` crea y limpia lo que usa (invitaciones, membresía, logo, servicios y profesionales
de prueba, que se archivan), así que se puede repetir; si una corrida se corta, la siguiente
archiva lo que quedó. No prueba el login real con Google (ver el checklist manual).

### `test-db.sh` en Windows

1. Instalar PostgreSQL con el instalador oficial (https://www.postgresql.org/download/windows/).
   No hace falta agregarlo al PATH: el script busca la versión más nueva en
   `C:\Program Files\PostgreSQL\<versión>\bin`.
2. Correr el script desde **Git Bash** (no desde PowerShell ni cmd):

   ```bash
   cd "/c/Barbería Lavalle/lavalle-saas"
   ./scripts/test-db.sh
   ```

- Si PostgreSQL está en otra carpeta: `PGBIN="/c/ruta/a/PostgreSQL/17/bin" ./scripts/test-db.sh`.
- Si el puerto 54329 está ocupado: `PGPORT_TEST=54400 ./scripts/test-db.sh`.
- En Windows el Postgres temporal escucha solo en `localhost` (no hay sockets Unix) y usa la
  configuración regional `C` con codificación UTF-8, porque `C.UTF-8` no existe en Windows.
  No interfiere con el servicio de PostgreSQL que deja instalado el instalador (puerto 5432).

## Entornos de Supabase

| Entorno | Dónde | Migraciones | Seed, tests, e2e |
|---|---|---|---|
| **Producción** | Proyecto `bitfpryusoonfbgdtxkg` (Oregon, plan Free), datos reales de Lavalle desde el 01/12/2026, marcado en `app.environment_mark` | **Solo a mano**, con backup, dry-run y `--db-url` | **Nunca** |
| **Desarrollo** | Supabase local en Docker (`node scripts/dev-local.mjs`, `127.0.0.1:54321`) | Las aplica el script | Sí |
| Tests de base | Postgres descartable de `./scripts/test-db.sh` (puerto 54329) | Todas, en cada corrida | Sí |

**Producción** (siempre con la dueña, que pasa la cadena del Session pooler en el momento; la cadena
nunca se guarda en el repo ni en archivos):

```bash
# 1) Backup completo en Documentos\cleo-backup-AAAA-MM-DD (dump + índice + conteos + foto CSV de los turnos)
pg_dump "<cadena>" -Fc --no-owner -f cleo-completo.dump && pg_restore -l cleo-completo.dump > contenido.txt
# 2) Qué se va a aplicar: tienen que aparecer SOLO las migraciones esperadas
npx supabase db push --db-url "<cadena>" --dry-run
# 3) Aplicar y verificar (app.environment() = production, foto de los turnos idéntica, pg_cron activo)
npx supabase db push --db-url "<cadena>" --yes
```

- Lo que se sube a `main` se despliega antes de aplicar las migraciones: tiene que funcionar con la base
  anterior.
- **Nunca** `seed-dev.mjs`, `npm run e2e`, `test-db.sh` ni `supabase link` contra producción. El seed
  además se niega a correr en una base marcada como producción.
- **No** aplicar `db/local/00_supabase_shim.sql` en Supabase: ya trae eso.
- Superadministradora de producción, desde el SQL editor:
  `insert into public.platform_admins (user_id) values ('<uuid de auth.users>');`

**Desarrollo:** ver «Levantar la app en local».

### Mercado Pago (por entorno)

1. Crear la aplicación en Mercado Pago Developers (paso a paso en
   [docs/sprint-5-plan.md §14](docs/sprint-5-plan.md)).
2. Cargar las variables de `.env.example` (sección Mercado Pago) en `.env.local` (desarrollo) o
   en **Render → el Web Service → Environment** (producción). Ninguna lleva `NEXT_PUBLIC_`.
   `PAYMENTS_ENCRYPTION_KEY` tiene que ser distinta en cada entorno.
3. Revisión cada 10 minutos: en el **SQL editor** de Supabase, una sola vez por entorno:
   ```sql
   select vault.create_secret('https://cleosuite.com.ar', 'cleo_app_url');      -- URL de la app en Render
   select vault.create_secret('<el mismo CRON_SECRET de Render>', 'cleo_cron_secret');
   ```
   Sin esos secretos la tarea no hace nada (los avisos de Mercado Pago siguen funcionando).
   Para cambiar uno: `select vault.update_secret((select id from vault.secrets where name = 'cleo_app_url'), '<nuevo>');`
4. **Render:** una instancia gratuita se duerme sin tráfico y el primer aviso de Mercado Pago
   puede perderse (Mercado Pago reintenta y la revisión lo levanta). En producción, instancia paga.

### Configuración de Auth (en el panel de Supabase, por entorno)

**Authentication → URL Configuration**

| | Desarrollo | Producción |
|---|---|---|
| Site URL | `http://localhost:3000` | `https://cleosuite.com.ar` |
| Redirect URLs | `http://*.localhost:3000/**` | `https://*.cleosuite.com.ar/**` (y cada dominio propio) |

Sin esto no funcionan los links de recuperación de contraseña, la confirmación de cuenta ni
la vuelta de Google.

**Authentication → Sign In / Providers**
- Email: confirmación de email **activada**, largo mínimo de contraseña 10.
- Google: activado con el cliente OAuth "Cleo Suite" (abajo).

**Authentication → Emails → Templates (las dos, en cada entorno; Supabase solo deja editarlas
con SMTP propio, así que hoy siguen las de fábrica: ver «Links de email» en Pendiente):** los links de los emails
van a `/auth/confirm` (clientas) o `/admin/auth/confirm` (equipo) con `token_hash`, así
**funcionan aunque se abran en otro navegador, en la app de Gmail o en el celular** (el link
por defecto de Supabase usa un código que solo sirve en el navegador donde se pidió). Pegar el
contenido de:

| Plantilla de Supabase | Asunto | Cuerpo (pegar entero) |
|---|---|---|
| **Confirm signup** | Confirmá tu cuenta de Cleo | `supabase/templates/confirmar-cuenta.html` |
| **Reset Password** | Tu contraseña nueva de Cleo | `supabase/templates/recuperar-clave.html` |

El link es `{{ .RedirectTo }}&token_hash={{ .TokenHash }}&type=…`: la app siempre manda una
dirección de vuelta con `?next=…` (lo controla `email-link.test.ts`), y esa dirección tiene que
estar en **Redirect URLs** (si no, Supabase usa la Site URL y el link queda roto). Un link
vencido, inválido o ya usado muestra «El link no sirve» con «Reenviarme el link», y abrir un
link cierra antes cualquier otra sesión abierta en ese navegador.

**Emails (importante para el registro de clientas con email):** el SMTP que trae Supabase
**solo envía a los miembros de la organización de Supabase**, tiene un tope de pocos emails por
hora y rechaza direcciones de dominios que no reciben correo. Con eso:

- **Producción: hace falta Resend con el dominio de Cleo.** Verificar el dominio en Resend
  (registros DNS que indica) y cargar su SMTP en **Authentication → Emails → SMTP Settings**
  (host `smtp.resend.com`, puerto 465, usuario `resend`, contraseña = API key de Resend,
  remitente `no-responder@cleosuite.com.ar` o el que se elija). Sin esto, ninguna clienta puede
  confirmar su cuenta ni recuperar la contraseña, y no llegan las invitaciones al equipo.
- **Desarrollo:** para probar el registro, usar un email propio que sea miembro de la
  organización de Supabase, **o** desactivar «Confirm email» **solo en el proyecto de
  desarrollo** (Authentication → Sign In / Providers → Email). La app funciona igual en los dos
  casos: si Supabase no pide confirmar, la clienta entra directo después de registrarse.
  **Nunca** desactivarlo en producción.
- `e2e-client-auth.mjs` no depende de esto: genera los links de confirmación y de recuperación
  con la API de administración (clave de servidor de desarrollo).

**Límites de intentos de Supabase Auth (Authentication → Rate Limits):** se aplican por IP de quien
llama, y las llamadas de login salen del servidor (Render), así que todas las clientas comparten esa
IP. La app tiene su propio límite por email y por IP real de la clienta (`auth_rate_limits`,
docs/acceso-clientas-plan.md A7); en producción conviene **subir** los límites de «sign-ups and
sign-ins» y «token refreshes» de Supabase para que no corten a todas a la vez.

### Cliente OAuth de Google ("Cleo Suite")

La pantalla de consentimiento de Google es una sola para todos los estudios y dice
"Cleo Suite"; el resto de la app muestra el nombre de cada estudio.

1. En https://console.cloud.google.com crear un proyecto `Cleo Suite` y dejarlo seleccionado.
2. **APIs y servicios → Pantalla de consentimiento de OAuth** (o **Google Auth Platform**):
   nombre `Cleo Suite`, email de asistencia y de contacto, público **Externo**.
3. **Acceso a los datos / Permisos:** solo `openid`, `email` y `profile`.
4. En modo **Prueba** solo entran los **Usuarios de prueba** cargados. Para abrirlo a todo
   el mundo: **Publicar app**.
5. **Clientes → Crear cliente** (o **Credenciales → ID de cliente de OAuth**), tipo
   **Aplicación web**, con este **URI de redireccionamiento autorizado**:
   `https://<ref-del-proyecto>.supabase.co/auth/v1/callback`
   (desarrollo: `https://bitfpryusoonfbgdtxkg.supabase.co/auth/v1/callback`).
6. Copiar ID y secreto del cliente en Supabase → **Authentication → Sign In / Providers →
   Google** y guardar. El secreto no se comparte por chat ni se sube al repo.

Para producción, agregar en el mismo cliente el URI del proyecto de producción.

## Checklist manual (lo que el e2e no cubre)

**Sprint 9 — transferencias (con un celular real; dos personas ayudan: una clienta y la dueña):**
- [ ] Como dueña (`dueno@barberialavalle.test`): «Medios de pago» → leer las dos explicaciones y la nota del
      contador. Cargar alias, CBU y titular **reales del estudio** (la vista previa muestra cómo lo ve la
      clienta) y ofrecer los dos medios.
- [ ] Como clienta (otra cuenta, en el celular): reservar → elegir «Pagar por transferencia» → tocar
      «Copiar» en el alias y en el monto y pegarlos en la app del banco → **transferir de verdad** (un
      monto chico, con un servicio de prueba) → sacarle una captura al comprobante y subirla.
- [ ] Ver «Verificando tu transferencia»: no aparece «liberar» ni Mercado Pago; «Mis turnos» lo dice.
- [ ] Como dueña en el celular: el aviso del inicio y el número en «Caja» → abrir la transferencia → ver
      la captura → **entrar al banco y buscar la plata** → «Ya vi la plata en mi cuenta: confirmar». La
      reserva queda confirmada y en Caja → Movimientos aparece «Seña por transferencia».
- [ ] Otra reserva: subir una foto borrosa → «Pedir otro comprobante» con un motivo → la clienta lo ve y
      sube otro. Después «Rechazar» con «No me llegó la transferencia»: la reserva se cancela y la
      clienta ve el motivo con el WhatsApp del estudio.
- [ ] Subir **el mismo comprobante** en otra reserva: el panel avisa «Comprobante repetido».
- [ ] Cancelar desde el panel (con devolución) una reserva pagada por transferencia → «Devolución
      pendiente» → devolver desde el banco → «Ya devolví»: la caja anota la devolución.
- [ ] La recepción (`recepcionista@barberialavalle.test`) ve las transferencias y los comprobantes, pero no
      puede confirmar ni rechazar.
- [ ] Un pedido de la tienda pagado por transferencia: «Verificando», el stock queda reservado; confirmarlo.
- [ ] Al cerrar la caja: la nota «Señas y ventas por transferencia confirmadas hoy» coincide con el banco.
- [ ] Solo transferencia (Mercado Pago apagado): la clienta ve directamente «Ver los datos para transferir».

**Sprint 8 — caja (un día de prueba en un celular real o 375 px):**
- [ ] Como `recepcionista@barberialavalle.test`: «Caja» → abrir con el efectivo que hay. Desde la agenda,
      «Cobrar» un turno: efectivo con «Recibí» (ver el vuelto), y otro dividido en efectivo y transferencia.
- [ ] Cobrar un turno en parte: la agenda y el detalle muestran «Debe $ …»; después cobrar el resto.
- [ ] Un turno manual esperando pago: «Cobrar el turno completo» cobra seña y saldo en un paso.
- [ ] Clienta con saldo a favor: «Saldo a favor» aparece como medio; usarlo y ver que el saldo baja.
- [ ] La recepción no ve «Descuento», «Registrar gasto», «Cerrar la caja» ni «Totales».
- [ ] Como dueña: «Registrar gasto» con la **foto del ticket desde la cámara** (las fotos grandes se
      achican solas) y abrir el comprobante desde el movimiento. Un retiro de la dueña.
- [ ] Agregar un adicional y un descuento (con motivo) al cobrar: lo acordado de la reserva no cambia.
- [ ] Anular un cobro mal cargado: el turno vuelve a deber y en Movimientos quedan los dos.
- [ ] Cerrar la caja contando billetes con el contador; con una diferencia pide el motivo; el cierre
      muestra esperado, contado y diferencia y no se puede editar. Retirar efectivo y ver «quedan $ …».
- [ ] Al día siguiente: el fondo sugerido es lo que quedó; «Ajustar este cierre» desde Cierres.
- [ ] Cruzar el CSV de movimientos con el resumen de Mercado Pago y con el cierre de lote del posnet.
- [ ] Cobrar algo después de cerrar: «abrir la caja de nuevo» el mismo día.

**Clientas con email (con un email que reciba correo, ver «Emails» más arriba):**
- [ ] En `/ingresar`: Google arriba y «o con tu email» abajo; se ve bien en 375 px.
- [ ] Crear cuenta con nombre, email, WhatsApp y contraseña → llega el email → el link abre «Mis
      datos» del estudio con el nombre y el WhatsApp. **Abrirlo en otro navegador o en el
      celular** (con las plantillas de arriba cargadas).
- [ ] Abrir el mismo link otra vez: «El link de confirmación no sirve» con «Reenviarme el link».
- [ ] Con la sesión de otra persona abierta en ese navegador, abrir un link: entra con la cuenta
      del link (o, si el link no sirve, queda sin sesión); nunca muestra la otra cuenta.
- [ ] Crear cuenta con un email que ya entra con Google: dice «Ya tenés una cuenta de Cleo» y guía a
      iniciar sesión.
- [ ] «Olvidé mi contraseña» → email → contraseña nueva → entrar con la nueva.
- [ ] La misma cuenta en el sitio de otro estudio: entra y tiene su propia ficha.

**Sprint 7 — tienda (celular real o 375 px):**
- [ ] Como dueña, en «Productos → Ajustes de la tienda»: prender la tienda, elegir las entregas y el
      costo de envío (con «gratis desde»).
- [ ] Desde el celular, crear un producto con talle y color, subir 2 o 3 fotos (de a una), elegir la
      foto de cada color y cargar el stock de cada combinación.
- [ ] Como clienta: Tienda → ficha (las combinaciones sin stock aparecen tachadas) → agregar al
      carrito → elegir la entrega (retiro, retiro en el turno si tenés uno, envío con dirección) →
      Pagar → Mercado Pago de prueba (tarjeta `APRO`) → «Estamos verificando…» → pedido pagado.
- [ ] «Mis compras»: el seguimiento avanza cuando el panel marca En preparación → Listo → Entregado.
- [ ] Como recepción: preparar y entregar el pedido y «Avisar por WhatsApp»; no puede editar precios
      ni stock.
- [ ] Retiro en el próximo turno: el turno muestra «Retira pedido #…» en la agenda durante un día de prueba.
- [ ] Cancelar un pedido pagado desde el panel: llega la devolución en Mercado Pago y el stock vuelve.
- [ ] Mover stock (mercadería, conteo, uso interno, pérdida), ver el historial y «Stock bajo» en el inicio.
- [ ] «Vendidos»: los números coinciden con los pedidos de prueba.

**Sprint 6 — cancelaciones, saldo, agenda y fichas (celular real o 375 px):**
- [ ] Como clienta, en un turno confirmado a más de 24 h: «Cancelar turno» → dice «Conservás la
      seña» → confirmar → «Mis datos» muestra el saldo y «hasta el …».
- [ ] Reservar otro turno: el resumen dice «Usás $ X de tu saldo» y, si lo cubre, queda confirmado
      sin pasar por Mercado Pago.
- [ ] «Cambiar día u horario» en un turno a más de 24 h: Antes/Ahora, la seña pasa entera; después
      el sitio ya no ofrece otro cambio.
- [ ] Un turno a menos de 24 h: cancelar y cambiar avisan que la seña se pierde (cambiar pide seña nueva).
- [ ] Como recepción/dueña, en el detalle de un turno: cancelar «por la clienta» (regla de 24 h) y
      «por el estudio» (motivo, saldo o devolución); la clienta ve el motivo en «Mis turnos».
- [ ] Agenda en el celular durante un día de prueba: Llegó → Empezó → Terminó, y Faltó (pide
      confirmar). Ver el aviso de turnos «sin cerrar» al día siguiente.
- [ ] Agenda en escritorio: una columna por profesional, vista semana, filtro por profesional.
- [ ] Como profesional: ve solo su agenda y sus clientas, marca sus turnos y no puede marcar faltas.
- [ ] Ficha: nota interna, alergias (aparecen destacadas en el turno), «Avisar por WhatsApp».
- [ ] «Reglas de reservas»: cambiar el vencimiento del saldo (30 a 365 días).
- [ ] Bloquear un día desde la agenda que ya tiene turnos: avisa antes de guardar.

**Sprint 5 — Mercado Pago con cuentas de prueba (ver [plan §13](docs/sprint-5-plan.md)):**
- [ ] Como dueña, en «Mercado Pago», conectar la cuenta **vendedora de prueba**: vuelve con
      «Conectado como …» y «Cuenta de prueba».
- [ ] Como clienta (celular o 375 px): reservar, «Pagar seña» → Checkout de Mercado Pago con
      el monto de la seña y el nombre del estudio → pagar con la **compradora de prueba** y
      tarjeta `APRO` → vuelve a «Estamos verificando…» → «Confirmada».
- [ ] Pagar con titular `OTHE`: «El pago no se aprobó» y la reserva sigue esperando pago.
- [ ] Reenviar un aviso desde el panel de Mercado Pago (Webhooks → simular): nada se duplica.
- [ ] Ver el pago en «Pagos» (comisión y neto) y bajar el CSV.
- [ ] Desconectar: se apagan las reservas online.

**Sprint 4 — reservas (celular real o 375 px):**
- [ ] Como clienta (Google o `clienta01@e2e.test`): Reservar → servicio → «Cualquiera
      disponible» → día y horario → resumen con precio, seña y saldo → aceptar la política →
      «Te guardamos el horario» con el tiempo para pagar.
- [ ] «Simular pago aprobado» → la reserva queda confirmada; aparece en «Mis turnos».
- [ ] Reservar otra, «Liberar el horario» y ver que el horario vuelve a estar libre.
- [ ] Como dueña: ver el turno en «Turnos», abrir el detalle con su historial.
- [ ] Turno manual de WhatsApp (clienta nueva), primero esperando pago y después «Marcar cobrada».
- [ ] En «Reglas de reservas», cambiar el tiempo para pagar y la anticipación mínima.
- [ ] Como profesional: en «Turnos» ve solo los suyos.

**Sprint 3 — en un celular real (o el navegador en 375 px):**
- [ ] Crear un servicio con las duraciones rápidas, ver «Se muestra: $ …» mientras escribís el
      precio, subir una foto y verlo en el sitio.
- [ ] Ordenar servicios y categorías con subir/bajar; ocultar una categoría y ver que sus
      servicios salen del sitio.
- [ ] Crear una profesional sin cuenta, asignarle servicios con «cobra o tarda distinto» y ver el
      «desde» en el sitio.
- [ ] Cargar el horario del estudio con descanso al mediodía y «Copiar a martes–viernes».
- [ ] Darle a una profesional un horario propio y probar uno fuera del horario del estudio.
- [ ] Cargar un feriado de todo el estudio y vacaciones de una profesional; quitarlos.

**Sprint 2:**

- [ ] **Google:** en `lavalle.localhost:3000/ingresar`, "Continuar con Google" muestra
      "Cleo Suite" y vuelve a "Mis datos" de Lavalle con nombre y email de la cuenta.
- [ ] **Google en dos estudios:** la misma cuenta en `estudio-prueba.localhost:3000/ingresar`
      tiene otra ficha, independiente.
- [ ] **Vinculación (D7):** una ficha cargada por el estudio con tu Gmail (sin cuenta) se
      vincula sola en tu primer ingreso con Google.
- [ ] **Recuperar contraseña:** con un email propio miembro de la organización de Supabase,
      llega el email, el link abre "Contraseña nueva" (en cualquier navegador) y se puede ingresar
      con la nueva.
- [ ] **Invitación con cuenta nueva:** crear la cuenta desde el link, confirmar el email,
      aceptar y entrar al panel.
- [ ] **Marca:** cambiar colores y logo en `/admin/marca` y verlos en el sitio, el panel, las
      pantallas de ingreso y el ícono de la pestaña; ver los avisos de contraste en vivo.
- [ ] **Celular:** sitio, login, invitación y "Mis datos" se usan cómodos en 375 px de ancho.

### Sprint 10: seguridad (lo que el e2e no cubre)

- [ ] **Dos pasos de verdad:** entrá al panel como dueña con tu celular (en desarrollo:
  `node scripts/e2e-mfa-setup.mjs --uri` y cargá el link en Google Authenticator). Activá un segundo
  celular en «Seguridad» y cerrá la sesión en otro dispositivo.
- [ ] **Captcha en el navegador** (con la clave de prueba se ve un recuadro de Cloudflare que pasa solo).
- [ ] **Foto grande del celular** (4–8 MB) como producto, logo y comprobante: se sube y se ve nítida.
- [ ] **PDF de comprobante:** se descarga en vez de abrirse; el link deja de servir al minuto.
- [ ] **Mis datos:** dar la autorización de salud, ver las alergias que cargó el estudio, retirarla.
- [ ] **Registro:** sin marcar «Acepto los términos» no deja crear la cuenta.
- [x] **Backup:** secretos cargados (environment `production`); «Backup diario» y «Prueba de restauración» en verde (02/12/2026).

## Qué garantiza la base (y está testeado)

**Aislamiento entre estudios**
- Una usuaria solo ve y modifica filas de los estudios donde tiene membresía activa.
- La dueña de A no puede leer, editar, invitar ni usar roles de B.
- Las visitantes sin sesión no pueden leer ninguna tabla. Solo ven la página pública de un
  estudio activo con `get_public_studio(slug)`, que no expone ids internos.
- Tests "meta" que fallan si alguien agrega una tabla sin RLS, da permisos a `anon` o crea
  una función en `public` o `app` (de cualquier tipo, incluidos triggers) sin
  `search_path = ''`.

**Permisos (sin escalada)**
- Roles de sistema: Dueña, Encargada, Recepción y Profesional. Además, cada estudio puede
  crear roles propios.
- Nadie puede dar un rol ni un permiso que no tenga. Por ejemplo, la encargada no puede
  nombrar dueñas ni dar acceso a Mercado Pago.
- Nadie puede modificar su propio acceso.
- Un estudio nunca queda sin dueña activa, ni siquiera por acción de Cleo Admin.
- Si se da de baja a una persona, pierde el acceso al instante.

**Invitaciones**
- El token se muestra una sola vez; en la base solo queda su hash SHA-256.
- Solo sirve para el email al que se envió, con el email **confirmado**: vencen a los 7 días
  (14 para la dueña) y son de un solo uso.
- La vista previa del link muestra estudio, rol y email enmascarado; nunca ids.

**Clientas**
- Una cuenta (Google) y una ficha **por estudio**. La ve la propia clienta y el equipo con
  `clients.read`; Cleo Admin no.
- Una ficha cargada por el estudio se vincula al primer ingreso solo si el email coincide
  exacto y no tenía usuaria.
- La auditoría de fichas registra qué campos cambiaron, nunca nombres, emails ni teléfonos.

**Estudios, marca y políticas**
- Solo Cleo Admin crea estudios, cambia su URL o los suspende. Suspender no borra nada:
  el estudio queda en solo lectura y su página pública se oculta.
- Los colores de marca se validan en la base con las mismas reglas de contraste que la app
  (texto ≥ 4.5:1; botones y acentos ≥ 3:1). Los logos solo PNG/JPEG/WebP de hasta 1 MB, en
  la carpeta del propio estudio.
- Seña 50% (siempre mayor a 0%) y ventana de cancelación de 24 h por defecto, configurables
  por estudio. Cada cambio de política
  crea una **versión inmutable** para que las reservas guarden cuál aceptó la clienta.
- Se validan zona horaria, formato de URL, URLs reservadas y emails.

**Servicios, profesionales y horarios**
- Las referencias usan claves compuestas `(tenant_id, id)`: la base hace imposible asignar a una
  profesional un servicio, categoría o cuenta de otro estudio, aun sin RLS.
- Precios en centavos, duraciones y tiempo extra en múltiplos de 5. Servicios y profesionales no
  se borran (se archivan) y cada cambio de precio queda auditado con el valor anterior y el nuevo.
- Escriben servicios y profesionales quienes tienen `services.manage`; el horario del estudio,
  `settings.manage`; horarios de profesionales y bloqueos, `agenda.manage`. Las profesionales
  solo miran. Cleo Admin no ve nada de esto.
- Franjas sin superposición (restricción de exclusión) y las de una profesional siempre dentro
  del horario del estudio. `app.working_intervals` calcula cuándo atiende cada una (descansos,
  bloqueos y zona horaria del estudio): es la base de la disponibilidad de reservas.
- El catálogo público muestra solo lo activo y visible, con «desde» cuando corresponde, y no
  expone cuentas, tiempo extra ni seña.

**Reservas**
- **Doble reserva imposible:** restricción de exclusión de la base sobre el tiempo ocupado
  (servicio + tiempo extra) de cada profesional, para reservas activas. Probado con 20
  conexiones simultáneas y con 10 envíos simultáneos a la app.
- La disponibilidad se calcula siempre en el servidor (horarios, descansos, bloqueos, duración
  propia, tiempo extra, anticipación de 12 h, 60 días, zona horaria del estudio). Al reservar se
  recalcula todo: la pantalla no decide nada.
- El bloqueo temporal es la misma reserva "esperando pago" y vence a las 2 h (configurable),
  sin depender de un reloj externo; pg_cron solo actualiza el historial.
- Cada reserva guarda la foto de lo acordado (servicio, profesional, precio, duración, tiempo
  extra, seña redondeada al peso y versión de la política), que no cambia aunque cambien los
  precios. Código de 6 caracteres, estado de la reserva separado del de la seña, historial de
  solo agregado.
- La seña es por servicio (por defecto sí, 1–100%). Con seña, se confirma solo con el pago verificado
  por el servidor (`app.confirm_deposit_payment`, solo `service_role`) o con la seña cobrada en el estudio
  (permiso de caja), que queda registrada. Si el servicio no pide seña, la base la confirma al reservar
  y cancelar, cambiar o faltar no tiene consecuencias de plata.
- La clienta ve solo sus reservas; la profesional, solo sus turnos; Cleo Admin, ninguna.

**Pagos (Mercado Pago)**
- Cada estudio cobra en **su** cuenta: la conecta solo la dueña (`payments.manage`) por OAuth con
  PKCE y un `state` de un solo uso, atado a ella y al estudio. Una cuenta de Mercado Pago no se
  puede conectar a dos estudios.
- Los tokens se cifran en el servidor (AES-256-GCM, clave en Render, atados al estudio) y la
  tabla no tiene políticas ni grants: ni la dueña ni Cleo Admin la leen. Se renuevan solos (una
  renovación a la vez); si Mercado Pago revoca el acceso, el estudio queda «volver a conectar» y
  se apagan las reservas online.
- Una reserva se confirma solo cuando el servidor consulta el pago a la API de Mercado Pago y
  coinciden cuenta, link de pago del mismo estudio, monto y moneda. Volver de Mercado Pago no
  confirma nada.
- Idempotencia: un pago existe una sola vez (`provider_payment_id` único) y cada aviso se
  guarda una vez (`x-request-id`). Probado con 20 avisos iguales a la vez y 20 pagos distintos
  de la misma reserva a la vez (uno confirma, los demás se devuelven).
- Pago tardío: si el horario sigue libre, confirma; si no, se devuelve el 100% solo. La base
  sigue impidiendo la superposición.
- El registro de pagos y su historial (solo agregado) lo ven quienes tienen caja o la agenda
  completa. La profesional, la clienta (salvo el resultado de su reserva) y Cleo Admin, no.

**Cancelaciones, saldo a favor y asistencia (Sprint 6)**
- La regla de la seña la calcula una sola función (`app.deposit_terms`): el plazo es la misma hora
  N horas antes en el reloj del estudio, con la ventana de la política aceptada en la reserva. A
  exactamente 24:00:00 conserva; un segundo después, pierde (probado al microsegundo).
- La pantalla manda la consecuencia que mostró; si cambió mientras la clienta miraba, la base no
  hace nada y avisa.
- Cancela la clienta (sitio o panel) con 24 h o más → saldo a favor; con menos → se pierde.
  Cancela el estudio → saldo o devolución (Mercado Pago automática o en el estudio), nunca pierde.
- Reprogramar a tiempo mueve el mismo turno (mismo precio, seña transferida); tarde, seña nueva.
  Desde el sitio, una vez; desde el panel, sin límite.
- Saldo a favor: libro de solo agregado por lotes que vencen (90 días por defecto); se usa primero
  lo que vence antes, solo en la seña de la próxima reserva (nunca si la seña se cobró en el
  estudio) y vuelve si esa reserva vence o se libera. Dos reservas a la vez no gastan el mismo
  saldo (test de concurrencia). Ajustes manuales solo dueña y encargada, con motivo.
- Asistencia: un solo resultado por turno (atendida o faltó). La falta la marca solo quien tiene
  agenda.manage, desde la hora del turno; se corrige una vez en 7 días. Un turno atendido sigue
  ocupando su horario; una falta lo libera.
- La profesional ve solo sus turnos y sus clientas (sin pagos ni saldo). Las notas internas no las
  ve la clienta y no se editan ni borran; la auditoría de alergias no guarda valores.

**Tienda (Sprint 7)**
- **Nunca se vende stock que no existe:** por variante, lo físico y lo reservado cumplen
  `0 ≤ reservado ≤ físico` (restricción de la base). Probado con 20 compras a la vez por la última
  unidad (base) y 10 a la vez contra la app: un solo pedido.
- El stock solo cambia con un movimiento del libro (`inventory_movements`, solo agregado, ni el
  superusuario lo edita) y siempre es igual a la suma de sus movimientos: venta, vuelta por
  cancelación, mercadería, conteo, uso interno (los insumos tendrán su propio inventario) y pérdida.
- El carrito vive en el navegador y no reserva nada. Al pagar, la base recalcula precios, envío y
  stock con las variantes bloqueadas; si el total que vio la clienta cambió, no crea nada. Las
  unidades se reservan 30 min y vuelven solas (también sin el cron). Un pedido sin pagar por clienta.
- Un pedido se paga solo con un pago verificado contra la API de Mercado Pago, de la cuenta del
  estudio y por el total. Pago tardío: si hay stock, se confirma; si no, se devuelve entero.
  Avisos repetidos y pagos duplicados no venden dos veces (test de concurrencia).
- Lo comprado no cambia (foto del pedido); los estados solo avanzan; historial de solo agregado.
  Cancelar un pedido pagado (el estudio, con caja): devolución del 100% y las unidades vuelven.
- Retiro en el próximo turno: el pedido sigue al turno si se reprograma; si se cancela o la clienta
  falta, queda para coordinar el retiro.
- Productos, precios y stock: `shop.manage` (dueña y encargada). Pedidos: `shop.orders` (también
  recepción). La clienta ve solo sus pedidos; la profesional y Cleo Admin, nada.

**Caja (Sprint 8)**
- Un libro de movimientos (`cash_movements`) de solo agregado (tampoco el superusuario lo edita ni lo
  borra) con toda la plata: lo cobrado en el estudio y lo de Mercado Pago online, que entra solo cuando
  el pago queda verificado (una vez por pago aunque el aviso llegue 20 veces; devoluciones y
  contracargos salen por diferencia). Se corrige con una anulación o un ajuste, nunca editando.
- El saldo de un turno sale de una sola función (`app.appointment_balance`): precio acordado +
  adicionales − descuentos − seña (una sola vez, la haya pagado como la haya pagado) − lo cobrado.
  Al cobrar, la base recalcula con el turno bloqueado y compara con el saldo que mostró la pantalla:
  20 cobros a la vez del mismo turno → uno solo (base) y 10 a la vez contra la app → uno solo.
- Lo cobrado en el estudio (también la seña cobrada y la devolución en el estudio) entra siempre en la
  caja abierta de hoy; una sola caja abierta por estudio; el efectivo esperado nunca queda negativo.
- Cierre a ciegas: quien cierra carga el efectivo sin ver lo esperado; la foto del cierre (esperado,
  contado y diferencia por medio) no cambia nunca y las correcciones aparecen como ajustes posteriores.
  Un cobro nunca entra en una caja después de su cierre (test de concurrencia).
- El saldo a favor usado se ve en el libro pero no suma a lo que entró (esa plata ya había entrado).
- Permisos: cobrar `cash.manage` (también recepción); descuentos `cash.discount`, gastos/ingresos/retiros
  `cash.expenses`, cerrar/anular/ajustar `cash.close` (dueña y encargada); totales, cierres anteriores y
  CSV, además `reports.read`. La profesional, la clienta y Cleo Admin no ven la caja.
- Comprobantes en un bucket privado (foto o PDF, 2 MB), por carpeta de estudio, que nadie cambia ni
  borra; se abren con un link firmado de 5 minutos.

**Transferencias (Sprint 9)**
- Cada estudio elige sus medios (`set_payment_methods`, solo la dueña); reservas online y tienda piden
  al menos un medio listo (Mercado Pago conectado o transferencia con alias/CBU cargados). El CBU se
  valida con sus dígitos verificadores; cada cambio de datos queda auditado.
- Cada pago guarda la foto de los datos que vio la clienta; los estados solo avanzan (trigger) y hay
  uno solo activo por reserva o pedido.
- Subir un comprobante **nunca confirma**: lo confirma quien tiene `payments.verify` (dueña y encargada),
  mandando el monto que vio; 20 confirmaciones a la vez → una sola; confirmar contra rechazar → gana una.
- Con el comprobante subido, el horario queda apartado hasta la hora del turno (el pedido no vence) y
  ningún otro camino paga encima: Mercado Pago se devuelve como duplicado (también 10 pagos a la vez
  mientras se confirma), no se abre otro link, la caja no cobra la seña y la clienta no libera.
- «Pedir otro comprobante» da el tiempo para pagar del estudio; si no sube nada, vence. A la hora del
  turno sin verificar, la reserva vence pero todavía se puede confirmar si el horario sigue libre.
- La caja anota `deposit_transfer` / `shop_sale_transfer` (medio transferencia, sin caja del día) una
  vez por pago; la devolución la marca el estudio («Ya devolví») y sale como `refund_transfer`.
- Comprobantes en un bucket privado (foto o PDF, 3 MB, tipo revisado por el contenido) con su huella
  para avisar repetidos; los ven la clienta dueña y el equipo con caja; nadie los cambia ni borra.

**Auditoría**
- Se registra quién hizo cada cambio en estudios, configuración, roles, membresías,
  invitaciones, dominios, fichas, servicios, profesionales, horarios y bloqueos. Las reservas
  tienen su propio historial.
- Es de solo agregado: nadie puede editarla ni borrarla, ni siquiera el superusuario.

### Sprint 10: seguridad y producción

- **Dos pasos:** dueña, encargada y Cleo Admin sin una sesión que pasó por el código (aal2) hace
  menos de 30 días no tienen ningún permiso: `app.is_member`, `app.has_permission` y
  `app.is_platform_admin` dan falso, así que la RLS no deja ver ni hacer nada (`42_mfa.sql`).
- **Anónimos:** solo ejecutan 13 funciones públicas de lectura (lista permitida, test meta) y no
  tienen acceso al esquema `app`. Los buckets de comprobantes son privados, con tope y tipos (`41`).
- **Comprobantes:** la base solo registra comprobantes firmados por el servidor (HMAC con la clave del
  Vault); una firma inventada, ajena o de otro hash no sirve (`39`).
- **Producción limpia:** el seed y las funciones `dev_*` se niegan si la base está marcada como
  producción; `svc_environment_report` / `svc_health` delatan cualquier cosa de desarrollo (`41`).
- **Datos de salud:** sin consentimiento vigente no se guardan alergias; retirarlo las borra; los
  consentimientos y las aceptaciones de términos son de solo agregado (`43`).
- **Emails:** confirmar anota la confirmación y el recordatorio una sola vez; cancelar lo descarta;
  sin email, con los emails apagados o con más de 6 h de espera no sale (`44`).

### Sprint 11: Cleo Admin, planes y módulos

- **Solo Cleo Admin con el código** usa las funciones `admin_*`; todas devuelven números agregados y
  datos del equipo, nunca de clientas, y dejan registro (también al mirar un estudio o buscar) (`45`).
- **Módulos en la base:** sin «reservas» no entran reservas online (el estudio igual carga turnos a mano);
  sin «tienda», ni pedidos ni productos; sin «caja», no se cobra ni se abre la caja; sin «transferencias»
  o «mercadopago», no se empieza ese pago (`46`).
- **Límites del plan** (equipo, profesionales, productos) con triggers; bajar de plan no saca a nadie,
  solo impide sumar. El espacio se controla en las subidas del panel (las de las clientas nunca se cortan).
- **Suspendido:** el sitio público no se ve, el equipo entra al panel en solo lectura y ve el motivo; no
  se borra nada. **Abonos** de solo agregado.

### Sprint 12: tablero de Cleo Admin

- **Solo Cleo Admin con el código** ve el tablero; las funciones devuelven números agregados y eventos
  con el estudio y el tipo, sin nombres, emails ni teléfonos de clientas (`47` revisa todos los JSON).
- **Movimiento:** los turnos, señas (las devoluciones restan), ventas y clientas nuevas cuentan igual que
  en el panel del estudio; el filtro por estudio no mezcla datos de otros (`47`).
- **Salud:** `ops_events` solo lo ve Cleo Admin; los errores se guardan ya filtrados (sin datos
  personales) y los latidos se borran a los 90 días (`47`).

## Decisiones tomadas

| Tema | Decisión |
|---|---|
| Identificación del estudio | Por host: `{slug}.cleosuite.com.ar` (y más adelante dominios propios en `tenant_domains`). El estudio siempre sale del host, nunca de un dato del formulario. |
| Panel del estudio | En `{slug}.cleosuite.com.ar/admin`. Quien trabaja en dos estudios inicia sesión en cada uno. |
| Cuentas de clientas | Una cuenta de Cleo (Google **o email y contraseña**) con una ficha separada por estudio. Registro con nombre, email, WhatsApp y contraseña (10 a 72), con confirmación por email; si el email ya tiene cuenta, se dice y se guía a iniciar sesión, sin mostrar datos de otros estudios ([plan](docs/acceso-clientas-plan.md)). |
| Muchos intentos de acceso | Límite propio por email y por IP (solo hashes, sin datos personales): 5 ingresos fallidos por email en 15 min, 3 registros o recuperaciones por email por hora. |
| Operaciones sensibles | Por funciones de base de datos (RPC) que validan permisos adentro. La interfaz nunca decide. |
| Cleo Admin y datos del estudio | Puede ver estudios, configuración y equipos (para soporte). **No** tiene acceso a clientas, turnos ni caja. |
| Borrado | Los estudios no se borran: solo se suspenden o cancelan. Las fichas se archivan. |

## Pendiente

- **Proyecto Supabase de producción:** el proyecto actual (`bitfpryusoonfbgdtxkg`) es el de
  desarrollo. Antes de lanzar hay que crear uno nuevo, aplicarle las migraciones **sin seed**,
  configurar Auth (URLs, Google, SMTP) y cargar sus variables en el Web Service de Render. Conviene renombrar el
  actual a `cleo-dev` en el panel de Supabase.
- **Dominio `cleosuite.com.ar`:** ya está comprado; falta agregar en Render `cleosuite.com.ar`, `*.cleosuite.com.ar`
  (comodín) y verificar los registros DNS que Render indique.
- **Links de email de Auth (pendiente del lanzamiento, en este orden):**
  1. ~~**Comprar el dominio**~~ `cleosuite.com.ar`: hecho; falta apuntarlo a Render (punto anterior).
  2. **Configurar Resend como SMTP en Supabase** con ese dominio (ver «Emails» en Configuración de
     Auth): sin eso las clientas que se registran con email no pueden confirmar la cuenta, y
     Supabase **no deja editar las plantillas de email**. También hace falta para enviar el email de
     invitación del equipo (hoy la invitación es un link que la dueña manda por WhatsApp).
  3. **Pegar las plantillas de `supabase/templates/`** (Confirm signup y Reset Password, ver
     «Templates» en Configuración de Auth) y poner `EMAIL_LINK_SAME_BROWSER = false` en
     `src/lib/email-link-rules.ts` (los mensajes dejan de pedir «abrí el link en este mismo navegador»).
  4. ~~**Pantalla con botón «Confirmar»**~~ **hecho:** un link con `token_hash` lleva a
     `/ingresar/confirmar` (equipo: `/admin/confirmar-link`) y se verifica recién al tocar «Confirmar mi
     cuenta» / «Elegir contraseña nueva», así Outlook/Hotmail y los antivirus de correo no lo gastan.

  **Mientras tanto** salen las plantillas de fábrica (link de Supabase con `?code=`), y la app
  funciona así (cubierto por `e2e-client-auth`): abierto en el **mismo navegador** donde se registró
  o pidió la contraseña, entra normal; en **otro navegador**, la cuenta igual queda confirmada y la
  pantalla «El link no sirve» lo dice y ofrece «Ingresar» (el de contraseña pide uno nuevo); si el
  link venció o ya se usó, «Reenviarme el link». Los mensajes piden abrir el link en el mismo
  navegador. Nunca se ve otra cuenta: si el link falla, el navegador queda sin sesión.
- **Dominios propios de estudios:** la tabla y la resolución ya existen; falta la
  verificación DNS, el alta en Render y las pantallas de Cleo Admin.
- **Pantallas de Cleo Admin** (estudios, planes, módulos) y **límites por plan (SAAS-04)**.
- **Activar lo del Sprint 10 con cuentas propias** (captcha, Sentry, Telegram, UptimeRobot, Resend,
  backup en Drive): paso a paso en [docs/pendientes-dueña.md](docs/pendientes-dueña.md); el lanzamiento
  completo en [docs/lanzamiento.md](docs/lanzamiento.md).
- **Revisión legal:** los textos de `/privacidad`, `/terminos` y `/terminos-estudios` son borradores
  para un abogado (lista de puntos a revisar al pie de cada página).
- **Cleo Admin, más adelante:** cobro automático de los abonos, precios de los planes (hoy en 0, de
  referencia), editar planes desde la pantalla, dominios propios y exportar los datos de un estudio.
- **Antes del lanzamiento — prueba con el Mercado Pago real (sandbox):** hasta ahora los pagos
  se probaron de punta a punta contra un Mercado Pago **simulado** (`npm run e2e:pagos`). Falta
  la prueba con Mercado Pago de verdad, con cuentas de prueba:
  1. Crear la aplicación "Cleo Suite" en Mercado Pago Developers con la cuenta de Cleo
     ([plan §14](docs/sprint-5-plan.md)) y las cuentas de prueba vendedora y compradora.
  2. Abrir un túnel HTTPS (`npx cloudflared tunnel --url http://localhost:3000`) y registrar en
     la aplicación la URL de vuelta (`/api/pagos/mp/vuelta`, con PKCE y renovación) y la de
     webhooks (`/api/pagos/mp/webhook`, evento Pagos).
  3. Cargar las variables de Mercado Pago en `.env.local` (ver `.env.example`).
  4. Recorrer el checklist manual del Sprint 5 (más arriba, sección "Checklist manual").
  Hay que confirmar en esa prueba tres cosas que la documentación de Mercado Pago no deja del
  todo claras: que los avisos de pagos hechos con el token de un estudio conectado por OAuth
  llegan a la URL de webhooks de la aplicación con su `user_id` y firmados; que el canje del
  código funciona con las credenciales de la aplicación sin `test_token`; y qué formato tiene
  el `scope` de los tokens (`offline_access`). Si algo difiere, se ajusta antes de lanzar.
- **Mercado Pago en producción:** credenciales de producción de la aplicación (pide datos del
  negocio), URL de vuelta y de webhooks con `cleosuite.com.ar`, variables en Render y secretos del
  Vault (ver "Mercado Pago (por entorno)").
- **Caja, más adelante:** comisiones de las profesionales (FIN-05: el libro ya guarda la profesional de
  cada cobro), propinas, venta de productos en el mostrador (con stock), cobrar el saldo con un link de
  Mercado Pago verificado o con Point/QR integrados, y factura electrónica.
- **Transferencias, más adelante:** avisos por email o WhatsApp al estudio cuando llega un comprobante
  y a la clienta cuando se confirma o se rechaza (hoy: aviso en el panel y estado en su reserva);
  conciliación automática con el banco (no hay API abierta de los bancos para esto).
- **Avisos automáticos** a la clienta (cancelación del estudio, saldo por vencer): hoy se ven en
  «Mis turnos» y el panel tiene «Avisar por WhatsApp». Falta Resend/WhatsApp.
- **Reglas por faltas repetidas** (ATT-06, por ejemplo pedir 100% de seña): hoy solo se muestran.
- **Fotos de la clienta y exportación** (CRM-05, CRM-06).
- **Tienda, más adelante:** devoluciones o cambios después de entregado y devoluciones parciales
  (con la caja), envío por zonas o integrado con correos (Andreani, OCA), factura electrónica,
  módulo de insumos internos y emails automáticos de pedidos (Resend).
- **Tienda: promociones / cupones y favoritos** (SHOP-08). Las referencias muestran un corazón en
  cada producto y un banner «20% OFF»: no se muestran hasta que existan de verdad.
- **Estudio Prueba** sigue con ventana de 48 h: la migración cambió el valor por defecto y
  Lavalle; los estudios existentes conservan su configuración.

## Pendientes técnicos

- **`cacheComponents` desactivado** (`next.config.ts`): el sitio y el panel de cada estudio
  dependen del host, la base y la sesión, y así los 404 y las redirecciones de login son HTTP
  reales. Next anuncia que en su próxima versión mayor la opción deja de existir: al
  actualizar habrá que adaptar esas rutas (Suspense / `use cache: private`).
- **Caché del CDN de Storage:** al quitar un logo, su URL pública puede seguir respondiendo un
  rato. Cada logo nuevo usa un nombre único, así que nunca se muestra uno viejo en su lugar.
- **Vulnerabilidad de `minimatch` en dependencias de desarrollo:** `npm audit` reporta
  `minimatch` < 11.0.1 ([GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249)),
  que entra por `typescript-eslint` (vía `eslint-config-next`) y por `ts-morph` (vía la CLI de
  `shadcn`). Hoy sus últimas versiones todavía piden `minimatch` 10.x, así que no hay arreglo
  posible sin forzar versiones. No afecta a producción (`npm audit --omit=dev` da 0).
  Cuando `typescript-eslint` y `ts-morph` acepten `minimatch` 11, correr `npm update`,
  confirmar con `npm audit` y verificar que `npm run lint` y `npm run build` sigan pasando.
  No usar `npm audit fix --force`: propone bajar `shadcn` a la 1.0.0.
