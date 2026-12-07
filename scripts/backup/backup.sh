#!/usr/bin/env bash
# =====================================================================
# Backup diario de NAVA (Sprint 10 · §11, D7, D8). Lo corre backup.yml (hoy en .github/workflows-deshabilitados/).
#
#   1. Base: roles, estructura y datos con la CLI de Supabase (`supabase db dump`, método oficial;
#      incluye auth y la información de Storage).
#   2. Archivos de Storage (brand, catalog, receipts, transfer-receipts) por la conexión S3.
#   3. MANIFIESTO.txt con fecha, versión y cantidad de filas de las tablas principales.
#   4. Un .7z con contraseña (AES-256, con los nombres de archivo cifrados), en partes de 45 MB.
#   5. Telegram: cada parte al chat privado del bot.
#   6. Google Drive: carpeta «<DRIVE_FOLDER>/diarios» (30 días) y, el día 1, «mensuales» (12 meses).
#
# Variables (secretos de GitHub, entorno «production»):
#   BACKUP_DB_URL                 cadena de conexión del pooler en modo sesión (puerto 5432)
#   BACKUP_PASSWORD               contraseña del .7z (30+ caracteres)
#   SUPABASE_S3_ENDPOINT          https://<ref>.supabase.co/storage/v1/s3
#   SUPABASE_S3_REGION            región del proyecto (p. ej. us-east-1)
#   SUPABASE_S3_ACCESS_KEY_ID / SUPABASE_S3_SECRET_ACCESS_KEY
#   TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID       (opcional: sin ellos no manda a Telegram)
#   RCLONE_DRIVE_TOKEN            token JSON de rclone para Google Drive (opcional)
#   RCLONE_DRIVE_CLIENT_ID / RCLONE_DRIVE_CLIENT_SECRET   (opcional, recomendado)
#   DRIVE_FOLDER                  carpeta en Drive (por defecto «NAVA backups»)
#   BACKUP_LABEL                  produccion | desarrollo (va en el nombre del archivo)
#   SKIP_DUMP=1                   (solo para probar el resto del script sin base)
# =====================================================================
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"

: "${BACKUP_PASSWORD:?Falta BACKUP_PASSWORD}"
if [ "${#BACKUP_PASSWORD}" -lt 20 ]; then echo "BACKUP_PASSWORD tiene que tener 20+ caracteres" >&2; exit 1; fi
LABEL="${BACKUP_LABEL:-produccion}"
DRIVE_FOLDER="${DRIVE_FOLDER:-Cleo backups}"
STAMP="$(date -u +%Y-%m-%d)"
NAME="cleo-${LABEL}-${STAMP}"
WORK="${BACKUP_WORKDIR:-$(mktemp -d)}"
OUT="$WORK/$NAME"
mkdir -p "$OUT/storage"
cd "$WORK"

step() { echo "::group::$1" 2>/dev/null || true; echo "→ $1"; }
endstep() { echo "::endgroup::" 2>/dev/null || true; }

# ---------------------------------------------------------------------
step "Base de datos"
if [ "${SKIP_DUMP:-0}" != "1" ]; then
  : "${BACKUP_DB_URL:?Falta BACKUP_DB_URL}"
  # Al pegar el secreto suele colarse un Enter o espacios: se sacan de los dos lados.
  BACKUP_DB_URL="$(printf '%s' "$BACKUP_DB_URL" | tr -d '\r\n' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
  npx --yes supabase@3.1.0 db dump --db-url "$BACKUP_DB_URL" -f "$OUT/roles.sql" --role-only
  npx --yes supabase@3.1.0 db dump --db-url "$BACKUP_DB_URL" -f "$OUT/schema.sql"
  npx --yes supabase@3.1.0 db dump --db-url "$BACKUP_DB_URL" -f "$OUT/data.sql" --use-copy --data-only
  # Conteos para comprobar la restauración (sin datos personales).
  psql "$BACKUP_DB_URL" -At -F ' ' -v ON_ERROR_STOP=1 -c "
    select 'tenants', count(*) from public.tenants union all
    select 'client_profiles', count(*) from public.client_profiles union all
    select 'appointments', count(*) from public.appointments union all
    select 'cash_movements', count(*) from public.cash_movements union all
    select 'orders', count(*) from public.orders union all
    select 'transfer_payments', count(*) from public.transfer_payments union all
    select 'auth.users', count(*) from auth.users union all
    select 'storage.objects', count(*) from storage.objects" > "$OUT/conteos.txt"
  psql "$BACKUP_DB_URL" -At -c "select version()" > "$OUT/version.txt"
else
  echo "SKIP_DUMP=1: sin base (prueba)" | tee "$OUT/conteos.txt"
fi
endstep

# ---------------------------------------------------------------------
step "Archivos de Storage"
if [ -n "${SUPABASE_S3_ACCESS_KEY_ID:-}" ]; then
  export RCLONE_CONFIG_SUPA_TYPE=s3 RCLONE_CONFIG_SUPA_PROVIDER=Other
  export RCLONE_CONFIG_SUPA_ACCESS_KEY_ID="$SUPABASE_S3_ACCESS_KEY_ID"
  export RCLONE_CONFIG_SUPA_SECRET_ACCESS_KEY="$SUPABASE_S3_SECRET_ACCESS_KEY"
  export RCLONE_CONFIG_SUPA_ENDPOINT="$SUPABASE_S3_ENDPOINT"
  export RCLONE_CONFIG_SUPA_REGION="${SUPABASE_S3_REGION:-us-east-1}"
  export RCLONE_CONFIG_SUPA_FORCE_PATH_STYLE=true
  for b in brand catalog receipts transfer-receipts; do
    rclone copy "supa:$b" "$OUT/storage/$b" --transfers 4 --checkers 8 --quiet
  done
else
  echo "Sin claves S3: se omiten los archivos de Storage" | tee "$OUT/storage/SIN-ARCHIVOS.txt"
fi
endstep

# ---------------------------------------------------------------------
step "Manifiesto"
{
  echo "Backup de NAVA ($LABEL) del $STAMP (UTC)"
  echo "Contenido: roles.sql, schema.sql, data.sql (base) y storage/ (archivos)."
  echo "Cómo restaurarlo: docs/backups.md del repositorio."
  echo
  echo "Filas por tabla:"; cat "$OUT/conteos.txt"
  echo
  echo "Archivos de Storage: $(find "$OUT/storage" -type f | wc -l)"
  echo
  echo "sha256 de cada archivo:"
  (cd "$OUT" && find . -type f ! -name MANIFIESTO.txt -print0 | sort -z | xargs -0 sha256sum)
} > "$OUT/MANIFIESTO.txt"
endstep

# ---------------------------------------------------------------------
step "Cifrar (.7z con contraseña)"
# -mhe=on: también se cifran los nombres de los archivos. -v45m: partes de 45 MB (Telegram acepta 50).
7z a -t7z -mx=7 -mhe=on -v45m -p"$BACKUP_PASSWORD" "$WORK/$NAME.7z" "$NAME" > /dev/null
rm -rf "$OUT"
PARTS=( "$WORK/$NAME".7z.* )
TOTAL="$(du -ch "${PARTS[@]}" | tail -1 | cut -f1)"
echo "Partes: ${#PARTS[@]} · Tamaño: $TOTAL"
endstep

# ---------------------------------------------------------------------
step "Telegram"
if [ -n "${TELEGRAM_BOT_TOKEN:-}" ] && [ -n "${TELEGRAM_CHAT_ID:-}" ]; then
  i=0
  for p in "${PARTS[@]}"; do
    i=$((i + 1))
    curl -sf -o /dev/null -F chat_id="$TELEGRAM_CHAT_ID" -F document=@"$p" \
      -F caption="🗄️ Backup NAVA ${LABEL} ${STAMP} · parte ${i} de ${#PARTS[@]} · ${TOTAL}" \
      "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendDocument"
  done
else
  echo "Sin TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID: no se manda a Telegram"
fi
endstep

# ---------------------------------------------------------------------
step "Google Drive"
if [ -n "${RCLONE_DRIVE_TOKEN:-}" ]; then
  export RCLONE_CONFIG_GDRIVE_TYPE=drive RCLONE_CONFIG_GDRIVE_SCOPE=drive.file
  # Acepta el token JSON o el texto «eyJ…» del rclone authorize nuevo.
  RCLONE_CONFIG_GDRIVE_TOKEN="$(python3 "$HERE/drive-token.py")"
  export RCLONE_CONFIG_GDRIVE_TOKEN
  [ -n "${RCLONE_DRIVE_CLIENT_ID:-}" ] && export RCLONE_CONFIG_GDRIVE_CLIENT_ID="$RCLONE_DRIVE_CLIENT_ID"
  [ -n "${RCLONE_DRIVE_CLIENT_SECRET:-}" ] && export RCLONE_CONFIG_GDRIVE_CLIENT_SECRET="$RCLONE_DRIVE_CLIENT_SECRET"
  for p in "${PARTS[@]}"; do rclone copy "$p" "gdrive:$DRIVE_FOLDER/diarios/$NAME" --quiet; done
  if [ "$(date -u +%d)" = "01" ]; then
    for p in "${PARTS[@]}"; do rclone copy "$p" "gdrive:$DRIVE_FOLDER/mensuales/$NAME" --quiet; done
  fi
  # Retención: 30 diarios y 12 mensuales.
  rclone delete "gdrive:$DRIVE_FOLDER/diarios" --min-age 31d --quiet || true
  rclone delete "gdrive:$DRIVE_FOLDER/mensuales" --min-age 366d --quiet || true
  rclone rmdirs "gdrive:$DRIVE_FOLDER" --leave-root --quiet || true
else
  echo "Sin RCLONE_DRIVE_TOKEN: no se sube a Google Drive"
fi
endstep

echo "Listo: $NAME (${#PARTS[@]} partes, $TOTAL)"
echo "$WORK" > "${BACKUP_RESULT_FILE:-/dev/null}"
