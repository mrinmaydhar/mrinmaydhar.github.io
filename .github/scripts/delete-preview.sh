#!/usr/bin/env bash
set -euo pipefail

if [[ ! "${PR_NUMBER:-}" =~ ^[1-9][0-9]*$ ]]; then
  echo '::error::Invalid preview number.'
  exit 1
fi

output="$RUNNER_TEMP/preview-cleanup.txt"
if ./node_modules/.bin/wrangler preview delete --config wrangler.deploy.json \
    --name "pr-$PR_NUMBER" --skip-confirmation > "$output" 2>&1; then
  echo "Deleted preview pr-$PR_NUMBER."
elif grep -Fq -- '[code: 10025]' "$output"; then
  echo "No preview to delete for PR $PR_NUMBER."
else
  cat "$output"
  exit 1
fi
