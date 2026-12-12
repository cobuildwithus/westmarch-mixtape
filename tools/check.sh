#!/usr/bin/env bash
set -euo pipefail
python3 -I - <<'PY'
import hashlib
from pathlib import Path
for pin in """
04828fd5a902688f83aa224cab706294eb0227dfbce2200e51147b6336ba96a9  tools/check-entries.py
c17e4f22603e003c064b0eb6a724bfb85d2b062692577b4fce3614900135f5ef  tools/sign-verdict.mjs""".strip().splitlines():
    expected, filename = pin.split()
    if hashlib.sha256(Path(filename).read_bytes()).hexdigest() != expected:
        raise SystemExit("Unexpected runner revision")
PY

npm ci --ignore-scripts --no-audit --no-fund
npm run typecheck
npm test
npm run check
npm run audit:board
mkdir -p "$RUNNER_TEMP/jobs"
if node -e 'process.exit(require("./index.json").length === 0 ? 0 : 1)'; then
  echo "Empty catalog verified. No recordings to replay."
  exit 0
fi
export WESTMARCH_SANDBOX_IMAGE=westmarch-science:ci
docker build -t "$WESTMARCH_SANDBOX_IMAGE" - < tools/Dockerfile
python3 -I tools/check-entries.py --jobs-dir "$RUNNER_TEMP/jobs"
python3 -I - <<'PY'
import json, os
from pathlib import Path
jobs = list((Path(os.environ['RUNNER_TEMP']) / 'jobs').glob('*.json'))
if not jobs or len(jobs) != len(json.loads(Path('index.json').read_text())):
    raise SystemExit("Missing replay output")
if any(json.loads(job.read_text())['verdict']['outcome'] != 'pass' for job in jobs):
    raise SystemExit("A recording failed offline replay")
PY
