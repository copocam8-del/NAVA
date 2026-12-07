"""Normaliza el token de Google Drive para rclone.

`rclone authorize` viejo imprime el token JSON ({"access_token": ...}); el nuevo imprime un
texto en base64 ("eyJ...") con {"token": "<json>"} adentro. El secreto RCLONE_DRIVE_TOKEN puede
tener cualquiera de los dos: esto devuelve siempre el JSON del token. Lee la variable de
entorno (nunca un argumento, para que no quede en la lista de procesos) y no imprime nada más.
"""

import base64
import json
import os
import sys

raw = os.environ.get("RCLONE_DRIVE_TOKEN", "").strip()
if raw.startswith("{"):
    sys.stdout.write(raw)
    sys.exit(0)
try:
    data = json.loads(base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4)))
except Exception:
    sys.stderr.write("RCLONE_DRIVE_TOKEN no es ni JSON ni el texto de rclone authorize\n")
    sys.exit(1)
token = data.get("token", data) if isinstance(data, dict) else data
sys.stdout.write(token if isinstance(token, str) else json.dumps(token))
