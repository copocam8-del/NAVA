# Workflows deshabilitados

`backup.yml` (backup diario) y `restore-test.yml` (prueba mensual de restauración) vienen de Cleo Suite.
Están fuera de `.github/workflows/` a propósito: GitHub solo corre los de esa carpeta.

Se vuelven a activar (moviéndolos a `.github/workflows/`) cuando NAVA tenga su propia base de
producción y los secretos del entorno `production` de GitHub cargados con datos de NAVA.
Nunca con la base ni los secretos de Cleo.
