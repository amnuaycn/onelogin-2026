#!/usr/bin/env bash
# Obtains a OneLogin API (client_credentials) access token and stores it as MANAGEMENT_ACCESS_TOKEN
# in .env.local. Credentials are read from the terminal without echo and the token is never printed.
set -euo pipefail
cd "$(dirname "$0")"
[ -f .env.local ] || { echo ".env.local not found" >&2; exit 1; }
origin=$(grep -E '^MANAGEMENT_ORIGIN=' .env.local | cut -d= -f2-)
case "$origin" in https://*.onelogin.com) ;; *) echo "MANAGEMENT_ORIGIN must be https://<subdomain>.onelogin.com" >&2; exit 1 ;; esac

read -r -p "API Credential client_id: " client_id
read -r -s -p "API Credential client_secret (hidden): " client_secret; echo
# Copying from the admin page easily drags in a label such as "Client Secret:" or stray spaces.
for value in "$client_id" "$client_secret"; do
  [[ "$value" =~ ^[A-Za-z0-9]+$ ]] || { echo "client_id/client_secret must be the bare value only (letters and digits, no label, spaces or colons)" >&2; exit 1; }
done

response=$(curl -sS --max-time 20 -X POST "$origin/auth/oauth2/v2/token" \
  -u "$client_id:$client_secret" -H 'Content-Type: application/json' \
  --data '{"grant_type":"client_credentials"}')
unset client_secret

RESPONSE="$response" python3 -I - <<'EOF'
import json, os, sys
try:
    body = json.loads(os.environ["RESPONSE"])
except ValueError:
    sys.exit("Unexpected response from OneLogin (not JSON)")
token = body.get("access_token")
if not token:
    status = body.get("status") if isinstance(body.get("status"), dict) else {}
    sys.exit(f"Token request failed: {status.get('code', '?')} {status.get('message', body.get('error', 'unknown error'))}")
lines = open(".env.local").read().splitlines()
lines = [l for l in lines if not l.startswith("MANAGEMENT_ACCESS_TOKEN=")] + [f"MANAGEMENT_ACCESS_TOKEN={token}"]
open(".env.local", "w").write("\n".join(lines) + "\n")
os.chmod(".env.local", 0o600)
print(f"Stored MANAGEMENT_ACCESS_TOKEN in .env.local (expires_in={body.get('expires_in')}s, scope={body.get('scope', '-')}). Restart the backend to use it.")
EOF
