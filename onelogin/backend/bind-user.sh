#!/usr/bin/env bash
# Looks up an approved tester by the email/username they sign in with and adds the server-side
# allowlist entries OIDC:<user id> and SAML:<email> -> <user id> to USER_BINDINGS_JSON in .env.local.
# Assumes OneLogin's OIDC `sub` is the OneLogin user ID; /api/session reports `mapped` so the assumption is checked after login.
set -euo pipefail
cd "$(dirname "$0")"
[ -f .env.local ] || { echo ".env.local not found" >&2; exit 1; }
read -r -p "Tester email or username used to sign in: " login
[ -n "$login" ] || { echo "nothing entered" >&2; exit 1; }

LOGIN="$login" python3 -I - <<'EOF'
import json, os, sys, urllib.error, urllib.parse, urllib.request
env = dict(l.rstrip("\n").split("=", 1) for l in open(".env.local") if "=" in l and not l.startswith("#"))
origin = env.get("MANAGEMENT_ORIGIN", "")
if not origin.startswith("https://"):
    sys.exit("MANAGEMENT_ORIGIN not set in .env.local")
cid, secret, token = env.get("MANAGEMENT_CLIENT_ID", ""), env.get("MANAGEMENT_CLIENT_SECRET", ""), env.get("MANAGEMENT_ACCESS_TOKEN", "")
if cid and secret and "<" not in cid + secret:
    # Same client-credentials grant the Backend uses; the token stays in this process only.
    import base64
    request = urllib.request.Request(f"{origin}/auth/oauth2/v2/token", data=b'{"grant_type":"client_credentials"}',
        headers={"Authorization": "Basic " + base64.b64encode(f"{cid}:{secret}".encode()).decode(), "Content-Type": "application/json"})
    try:
        token = json.load(urllib.request.urlopen(request, timeout=15))["access_token"]
    except (urllib.error.HTTPError, KeyError, ValueError) as e:
        sys.exit(f"Could not obtain a management token from the API Credential ({getattr(e, 'code', 'invalid response')}) — re-run ./save-management-credentials.sh")
elif not token or "<" in token:
    sys.exit("No API Credential or MANAGEMENT_ACCESS_TOKEN in .env.local — run ./save-management-credentials.sh first")
login = os.environ["LOGIN"].strip()

def find(field):
    url = f"{origin}/api/2/users?{urllib.parse.urlencode({field: login, 'fields': 'id,email,username'})}"
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}"})
    try:
        return json.load(urllib.request.urlopen(req, timeout=15))
    except urllib.error.HTTPError as e:
        sys.exit(f"OneLogin API returned {e.code} — check the API Credential permissions")

users = find("email") or find("username")
if not isinstance(users, list) or len(users) != 1:
    sys.exit(f"Expected exactly one user, found {len(users) if isinstance(users, list) else 'invalid response'} — check the value entered")
user = users[0]
user_id = str(user["id"])
email = user.get("email") or ""

lines = open(".env.local").read().splitlines()
current = next((l.split("=", 1)[1] for l in lines if l.startswith("USER_BINDINGS_JSON=")), "{}")
try:
    bindings = json.loads(current or "{}")
except ValueError:
    bindings = {}
bindings[f"OIDC:{user_id}"] = user_id
if email:
    bindings[f"SAML:{email}"] = user_id
lines = [l for l in lines if not l.startswith("USER_BINDINGS_JSON=")] + ["USER_BINDINGS_JSON=" + json.dumps(bindings, separators=(",", ":"))]
open(".env.local", "w").write("\n".join(lines) + "\n")
os.chmod(".env.local", 0o600)
print(f"Bound OneLogin user ID {user_id} (OIDC{' + SAML' if email else ''}). Restart the backend: ../poc.sh restart backend")
EOF
