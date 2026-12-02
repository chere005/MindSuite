#!/bin/sh
# AcctMind's icon rasters come from assets/logo.svg through the suite's one renderer (tools/make-app-icons.mjs at the
# MindSuite root, which lists every file it writes). No PNG here is edited by hand.
set -eu
cd "$(dirname "$0")/../.."
exec node tools/make-app-icons.mjs AcctMind
