#!/usr/bin/env bash
# Stores the OneLogin API Credential (client_id/secret) in .env.local so the Backend renews its management
# token automatically. The pair is verified against the token endpoint first; nothing secret is printed.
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

status=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 20 -X POST "$origin/auth/oauth2/v2/token" \
  -u "$client_id:$client_secret" -H 'Content-Type: application/json' --data '{"grant_type":"client_credentials"}')
[ "$status" = "200" ] || { echo "OneLogin rejected the credential (HTTP $status) — nothing was saved" >&2; exit 1; }

CLIENT_ID="$client_id" CLIENT_SECRET="$client_secret" python3 -I - <<'EOF'
import os
values = {"MANAGEMENT_CLIENT_ID": os.environ["CLIENT_ID"], "MANAGEMENT_CLIENT_SECRET": os.environ["CLIENT_SECRET"],
          # The Backend now obtains tokens itself; drop the old short-lived token.
          "MANAGEMENT_ACCESS_TOKEN": "<issued-automatically-from-api-credential>"}
lines = [l for l in open(".env.local").read().splitlines() if l.split("=", 1)[0] not in values]
lines += [f"{k}={v}" for k, v in values.items()]
open(".env.local", "w").write("\n".join(lines) + "\n")
os.chmod(".env.local", 0o600)
EOF
unset client_secret
echo "Saved API Credential in .env.local (verified with OneLogin). Restart the backend: ../poc.sh restart backend"
