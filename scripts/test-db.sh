#!/usr/bin/env bash
# Levanta un PostgreSQL temporal, aplica migraciones + seed y corre los tests.
# Uso: ./scripts/test-db.sh
#      ONLY="20 21" ./scripts/test-db.sh   → solo esos archivos de tests (por prefijo), sin concurrencia
#      ONLY="race" ./scripts/test-db.sh    → solo los tests de concurrencia
# Requiere PostgreSQL 15+ instalado localmente (initdb, pg_ctl, psql).
#
# Funciona en Linux y en Windows (Git Bash). En Windows usa la instalación oficial
# de PostgreSQL (C:\Program Files\PostgreSQL\<versión>\bin) aunque no esté en el PATH.
# Para usar otra instalación: PGBIN="/ruta/a/bin" ./scripts/test-db.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${PGPORT_TEST:-54329}"

case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) WINDOWS=1 ;;
  *)                    WINDOWS=0 ;;
esac

if [ -z "${PGBIN:-}" ]; then
  if command -v pg_config >/dev/null 2>&1; then
    PGBIN="$(pg_config --bindir)"
  elif [ "$WINDOWS" = 1 ]; then
    # La versión más nueva instalada en Program Files
    PGBIN="$(ls -d "/c/Program Files/PostgreSQL/"*/bin 2>/dev/null | sort -V | tail -1 || true)"
  else
    PGBIN=/usr/lib/postgresql/16/bin
  fi
fi
if [ -z "$PGBIN" ] || { [ ! -e "$PGBIN/initdb" ] && [ ! -e "$PGBIN/initdb.exe" ]; }; then
  echo "No encontré PostgreSQL (initdb). Instalalo o indicá la carpeta bin con PGBIN=..." >&2
  exit 1
fi

TMP="$(mktemp -d)"
chmod 755 "$TMP"

# initdb no corre como root: si somos root, usamos el usuario postgres
RUN=()
if [ "$WINDOWS" = 0 ] && [ "$(id -u)" = "0" ]; then
  chown postgres "$TMP"
  RUN=(runuser -u postgres --)
fi

cleanup() { "${RUN[@]}" "$PGBIN/pg_ctl" -D "$TMP/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$TMP"; }
trap cleanup EXIT

if [ "$WINDOWS" = 1 ]; then
  # Windows no tiene la configuración regional C.UTF-8 ni sockets Unix en psql:
  # se usa locale C con codificación UTF8 y conexión TCP solo a localhost.
  export PGCLIENTENCODING=UTF8
  "$PGBIN/initdb" -D "$TMP/data" -A trust -U postgres --locale=C -E UTF8 >/dev/null
  "$PGBIN/pg_ctl" -D "$TMP/data" -l "$TMP/pg.log" -w \
    -o "-p $PORT -c listen_addresses=localhost" start >/dev/null
  PSQL=("$PGBIN/psql" -h localhost -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -q -X)
else
  "${RUN[@]}" "$PGBIN/initdb" -D "$TMP/data" -A trust -U postgres --locale=C.UTF-8 >/dev/null
  "${RUN[@]}" "$PGBIN/pg_ctl" -D "$TMP/data" -l "$TMP/pg.log" -w \
    -o "-k $TMP -p $PORT -c listen_addresses=''" start >/dev/null
  PSQL=("$PGBIN/psql" -h "$TMP" -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -q -X)
fi

"${PSQL[@]}" -d postgres -c "create database fresas_test" >/dev/null
# Contraseña de las cuentas de prueba (el seed la exige): al azar en cada corrida, la base es descartable.
SEED_PW="local-$(od -An -N12 -tx1 /dev/urandom | tr -d ' 
')"
"${PSQL[@]}" -d postgres -c "alter database fresas_test set cleo.seed_password = '$SEED_PW'" >/dev/null

echo "→ Shim local de Supabase"
"${PSQL[@]}" -d fresas_test -f "$ROOT/db/local/00_supabase_shim.sql" >/dev/null

for f in "$ROOT"/supabase/migrations/*.sql; do
  echo "→ Migración $(basename "$f")"
  "${PSQL[@]}" -d fresas_test -f "$f" >/dev/null
done

echo "→ Seed de desarrollo"
"${PSQL[@]}" -d fresas_test -f "$ROOT/supabase/seed.sql" >/dev/null

for f in "$ROOT"/db/tests/*.sql; do
  if [ -n "${ONLY:-}" ]; then
    match=0
    for p in $ONLY; do case "$(basename "$f")" in "$p"*) match=1 ;; esac; done
    [ "$match" = 1 ] || continue
  fi
  echo "→ Tests $(basename "$f")"
  "${PSQL[@]}" -d fresas_test -f "$f"
done

case " ${ONLY:-race} " in *" race "*) ;; *) exit 0 ;; esac

# Concurrencia: necesita datos comprometidos, así que corre sobre una copia propia.
echo "→ Tests de concurrencia (db/tests/concurrency)"
"${PSQL[@]}" -d postgres -c "create database fresas_race template fresas_test" >/dev/null
for f in "$ROOT"/db/tests/concurrency/*.sh; do
  echo "→ $(basename "$f")"
  bash "$f" fresas_race "${PSQL[@]}"
done
