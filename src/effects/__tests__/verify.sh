#!/usr/bin/env bash
set -euo pipefail

npm run build
node dist/db/migrate.js
# Node 22 treats a directory supplied to --test as a module entry point.
node --test --test-reporter=tap dist/effects/__tests__/*.test.js
