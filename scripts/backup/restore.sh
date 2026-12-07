#!/usr/bin/env bash
# =====================================================================
# Restaurar un backup de Cleo (Sprint 10 · §11). Paso a paso para personas: docs/backups.md.
#
# Uso:
#   BACKUP_PASSWORD='…' TARGET_DB_URL='postgresql://…' bash scripts/backup/restore.sh <carpeta con las partes .7z.001…>
# Opcional, para subir también los archivos al Storage del proyecto nuevo:
#   TARGET_S3_ENDPOINT, TARGET_S3_REGION, TARGET_S3_ACCESS_KEY_ID, TARGET_S3_SECRET_ACCESS_KEY
#
# Hace lo que indica Supabase para restaurar un `supabase db dump` en un proyecto NUEVO:
#   psql --single-transaction -f roles.sql -f schema.sql -c 'SET session_replication_role = replica' -f data.sql
# y después compara las filas de las tablas principales con las del backup (conteos.txt).
# =====================================================================
set -euo pipefail

DIR="${1:?Indicá la carpeta con las partes del backup (.7z.001, .7z.002…)}"
: "${BACKUP_PASSWORD:?Falta BACKUP_PASSWORD}"
: "${TARGET_DB_URL:?Falta TARGET_DB_URL (la base NUEVA donde restaurar)}"

FIRST="$(ls "$DIR"/*.7z.001 2>/dev/null | head -1)"
[ -n "$FIRST" ] || { echo "No encontré ningún .7z.001 en $DIR" >&2; exit 1; }
WORK="$(mktemp -d)"
echo "→ Descifrando $(basename "$FIRST")"
7z x -p"$BACKUP_PASSWORD" -o"$WORK" "$FIRST" > /dev/null
SRC="$(find "$WORK" -mindepth 1 -maxdepth 1 -type d | head -1)"
cat "$SRC/MANIFIESTO.txt" | head -3

echo "→ Restaurando la base (roles, estructura y datos)"
psql "$TARGET_DB_URL" --single-transaction -v ON_ERROR_STOP=1 -q \
  --file "$SRC/roles.sql" \
  --file "$SRC/schema.sql" \
  --command 'SET session_replication_role = replica' \
  --file "$SRC/data.sql"

echo "→ Comparando filas con el backup"
fail=0
while read -r table expected; do
  [ -z "$table" ] && continue
  case "$table" in auth.users|storage.objects) q="$table";; *) q="public.$table";; esac
  got="$(psql "$TARGET_DB_URL" -At -c "select count(*) from $q" 2>/dev/null || echo "?")"
  if [ "$got" = "$expected" ]; then echo "ok    $table: $got"; else echo "FALLA $table: backup $expected, restaurado $got"; fail=1; fi
done < "$SRC/conteos.txt"

if [ -n "${TARGET_S3_ACCESS_KEY_ID:-}" ]; then
  echo "→ Subiendo los archivos de Storage"
  export RCLONE_CONFIG_DEST_TYPE=s3 RCLONE_CONFIG_DEST_PROVIDER=Other RCLONE_CONFIG_DEST_FORCE_PATH_STYLE=true
  export RCLONE_CONFIG_DEST_ACCESS_KEY_ID="$TARGET_S3_ACCESS_KEY_ID" RCLONE_CONFIG_DEST_SECRET_ACCESS_KEY="$TARGET_S3_SECRET_ACCESS_KEY"
  export RCLONE_CONFIG_DEST_ENDPOINT="$TARGET_S3_ENDPOINT" RCLONE_CONFIG_DEST_REGION="${TARGET_S3_REGION:-us-east-1}"
  for b in brand catalog receipts transfer-receipts; do
    [ -d "$SRC/storage/$b" ] && rclone copy "$SRC/storage/$b" "dest:$b" --quiet
  done
fi

rm -rf "$WORK"
if [ "$fail" = 1 ]; then echo "La restauración NO coincide con el backup." >&2; exit 1; fi
echo "Listo: la base restaurada coincide con el backup."
