#!/bin/sh
# Build committed PlanMind or TaskMind work in its checkout and start its local fixture.
set -e
cd "$(dirname "$0")/../.."

usage() {
  echo "Usage: npm run try -- <PlanMind|TaskMind> [--build-only | --port <port>]" >&2
  exit 2
}

case "${1:-}" in PlanMind|TaskMind) app=$1; shift ;; *) usage ;; esac
port=
preview=1
case "$#,${1:-}" in
  0,) ;;
  1,--build-only) preview=0 ;;
  2,--port)
    port=$2
    case "$port" in ''|0*|*[!0-9]*) usage ;; esac
    [ "$port" -le 65535 ] 2>/dev/null || usage
    ;;
  *) usage ;;
esac

branch=$(git symbolic-ref --quiet --short HEAD) || branch=
if [ -z "$branch" ] || [ "$branch" = main ]; then
  echo "Use a feature branch for try builds." >&2
  exit 1
fi
if [ -n "$(git status --porcelain)" ]; then
  echo "Commit your work before building a try version." >&2
  exit 1
fi

revision=$(git rev-parse --short=12 HEAD)
version=$(cd "$app" && node -p 'require("./package.json").version')
version="$version-dev+$revision"
MIND_HEAVY_WAIT=${MIND_HEAVY_WAIT:-0}
. CalMind/tools/heavy-lock.sh
heavy_lock "$app try build"
EXPO_OFFLINE=1 EXPO_NO_TELEMETRY=1 EXPO_NO_DOTENV=1 npm_config_offline=true npm --prefix "$app" run build
printf '%s\n' "$version" > "$app/dist/public/$app/build.txt"
heavy_unlock
printf '%s try build %s in %s/dist\n' "$app" "$version" "$app"

[ "$preview" -eq 1 ] || exit 0
port=$(node --input-type=module -e '
  import { createServer } from "node:net";
  const server = createServer();
  server.on("error", error => {
    console.error("Could not reserve the loopback preview port (" + error.code + ").");
    process.exitCode = 1;
  });
  server.listen(Number(process.argv[1]), "127.0.0.1", () => {
    const { port } = server.address();
    server.close(() => console.log(port));
  });' "${port:-0}")
cd "$app"
# The fixture allocates its own data and binds only to loopback. Leave the
# optional CalMind fixture override out of this entry point.
unset PLANMIND_CALMIND_DIR
PLANMIND_PORT="$port" TASKMIND_PORT="$port" exec node tools/preview.mjs
