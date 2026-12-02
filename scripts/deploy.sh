#!/usr/bin/env bash
# Deploy LinkedInGuessr to Cloudflare Pages by direct upload (no Git connection).
# Same pattern as Job Stats: stage -> upload (short-lived JWT) -> deploy-js (run with the Cloudflare MCP execute tool).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIST="$ROOT/dist"
STAGE="$ROOT/.cf-stage"
VENV="$ROOT/.cf-venv"
ACCOUNT_ID="${CF_ACCOUNT_ID:-be843dda3784308eefdbce97caf68a7a}"
PROJECT="${CF_PAGES_PROJECT:-linkedinguessr}"
export ROOT DIST STAGE ACCOUNT_ID PROJECT

usage() {
  cat <<'USAGE'
Usage: scripts/deploy.sh <stage|upload|deploy-js [preview|main]>

  stage            npm run build, then hash every asset in dist/ into .cf-stage/manifest.json. No network.
  upload           Upload missing assets. Needs CF_PAGES_UPLOAD_JWT_FILE (result of
                   GET /accounts/<acct>/pages/projects/linkedinguessr/upload-token, written to a file). Delete the file after.
  deploy-js BRANCH Write .cf-stage/deploy-BRANCH.js (manifest + _worker.js + _routes.json + _headers) for the
                   Cloudflare MCP execute tool: code="$file:<path>". main = production.
USAGE
}

ensure_venv() { [[ -x "$VENV/bin/python" ]] || { python3 -m venv "$VENV"; "$VENV/bin/pip" install -q blake3; }; }

stage() {
  (cd "$ROOT" && npm run build)
  ensure_venv
  rm -rf "$STAGE"; mkdir -p "$STAGE"
  cat > "$STAGE/_headers" <<'H'
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: DENY
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Content-Security-Policy: default-src 'self'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://media.licdn.com; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'
/app.js
  Cache-Control: no-cache
/styles.css
  Cache-Control: no-cache
/importer.js
  Cache-Control: no-cache
H
  "$VENV/bin/python" - <<'PY'
import base64, json, os, pathlib
from blake3 import blake3
dist = pathlib.Path(os.environ["DIST"]); stage = pathlib.Path(os.environ["STAGE"])
manifest = {}
for f in sorted(dist.rglob("*")):
    if f.is_dir() or f.name in ("_worker.js", "_routes.json", "_headers"): continue
    rel = "/" + f.relative_to(dist).as_posix()
    b64 = base64.b64encode(f.read_bytes()).decode()
    manifest[rel] = blake3((b64 + f.suffix.lstrip(".")).encode()).hexdigest()[:32]
    print(f"staged {rel} ({f.stat().st_size} bytes)")
(stage / "manifest.json").write_text(json.dumps(manifest))
print("manifest:", json.dumps(manifest))
PY
}

upload() {
  [[ -f "$STAGE/manifest.json" ]] || stage
  [[ -n "${CF_PAGES_UPLOAD_JWT_FILE:-}" ]] || { echo "Set CF_PAGES_UPLOAD_JWT_FILE" >&2; exit 1; }
  ensure_venv
  "$VENV/bin/python" - <<'PY'
import base64, json, os, pathlib, urllib.request, urllib.error, mimetypes
raw = pathlib.Path(os.environ["CF_PAGES_UPLOAD_JWT_FILE"]).read_text()
data = json.loads(raw[raw.find("{"):raw.rfind("}") + 1])
jwt = (data.get("result") or data).get("jwt")
dist = pathlib.Path(os.environ["DIST"]); stage = pathlib.Path(os.environ["STAGE"])
manifest = json.loads((stage / "manifest.json").read_text())
types = {".js": "application/javascript", ".css": "text/css", ".html": "text/html", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json"}
def api(path, body):
    req = urllib.request.Request("https://api.cloudflare.com/client/v4/pages/assets/" + path, data=json.dumps(body).encode(),
        headers={"Authorization": f"Bearer {jwt}", "Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=120) as r: return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e: raise SystemExit(f"{path} HTTP {e.code}: {e.read()[:500]}")
hashes = list(manifest.values())
missing = set(api("check-missing", {"hashes": hashes}).get("result") or [])
payload = []
for rel, h in manifest.items():
    if h not in missing: continue
    f = dist / rel.lstrip("/")
    payload.append({"key": h, "value": base64.b64encode(f.read_bytes()).decode(), "metadata": {"contentType": types.get(f.suffix, mimetypes.guess_type(f.name)[0] or "application/octet-stream")}, "base64": True})
if payload: api("upload", payload)
api("upsert-hashes", {"hashes": hashes})
print(f"uploaded {len(payload)} of {len(hashes)} assets; upsert ok")
PY
}

deploy_js() {
  local branch="${1:-preview}"
  [[ -f "$STAGE/manifest.json" ]] || stage
  BRANCH="$branch" "$VENV/bin/python" - <<'PY'
import json, os, pathlib
stage = pathlib.Path(os.environ["STAGE"]); dist = pathlib.Path(os.environ["DIST"])
parts = [f"f.append('branch', {json.dumps(os.environ['BRANCH'])});",
         f"f.append('manifest', {json.dumps((stage / 'manifest.json').read_text())});",
         f"f.append('_headers', new Blob([{json.dumps((stage / '_headers').read_text())}], {{type:'text/plain'}}), '_headers');",
         f"f.append('_worker.js', new Blob([{json.dumps((dist / '_worker.js').read_text())}], {{type:'application/javascript+module'}}), '_worker.js');",
         f"f.append('_routes.json', new Blob([{json.dumps((dist / '_routes.json').read_text())}], {{type:'application/json'}}), '_routes.json');"]
js = ("async () => { const f = new FormData(); " + " ".join(parts) +
      f" const r = await cloudflare.request({{method:'POST', path:'/accounts/{os.environ['ACCOUNT_ID']}/pages/projects/{os.environ['PROJECT']}/deployments', body: f}});"
      " const d = r.result; return {id: d.id, url: d.url, env: d.environment, stage: d.latest_stage}; }")
out = stage / f"deploy-{os.environ['BRANCH']}.js"; out.write_text(js)
print(f"wrote {out} ({len(js)} bytes); run it with the Cloudflare MCP execute tool: code=\"$file:{out}\"")
PY
}

case "${1:-}" in
  stage) stage ;;
  upload) upload ;;
  deploy-js) deploy_js "${2:-preview}" ;;
  *) usage ;;
esac
