#!/usr/bin/env bash
# Run by visual/run.ts inside the container, on a copy of the repository in /work.
set -euo pipefail
cd /work

npm install --global --silent "$(node -p 'require("./package.json").packageManager')"
pnpm install --frozen-lockfile --ignore-scripts --store-dir /pnpm-store --reporter=silent

status=0
if [[ ${1-} == --update ]]; then
  # All of them anew, so that none is left of a part that has gone.
  rm -rf visual/snapshots
  pnpm exec playwright test --config playwright.visual.config.ts --update-snapshots=all || status=$?
  if [[ $status == 0 ]]; then cp -R visual/snapshots /out/; fi
else
  pnpm exec playwright test --config playwright.visual.config.ts || status=$?
fi

if [[ -d visual/results ]]; then cp -R visual/results/. /out/; fi
# Or on Linux they would be root's, and could not be removed.
chown -R --reference=/out /out
exit "$status"
