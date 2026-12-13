#!/usr/bin/env sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
JAR="$ROOT/backend/target/backend-0.0.1-SNAPSHOT.jar"
if [ ! -f "$JAR" ]; then
    echo "Backend JAR not found at $JAR. Build first with: cd backend && ./mvnw -DskipTests package" >&2
    exit 1
fi
exec java -cp "$JAR" -Dloader.main=com.finsight.auth.AdminProvisioningCli org.springframework.boot.loader.launch.PropertiesLauncher "$@"
