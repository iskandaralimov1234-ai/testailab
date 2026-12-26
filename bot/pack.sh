#!/bin/sh
# Собирает dota-bot.zip и проверяет его: распаковывает и ставит в поддельную Доту.
cd "$(dirname "$0")" || exit 1
powershell -NoProfile -Command "\$t=Join-Path \$env:TEMP 'dota-bot-pack\\bot'; New-Item -ItemType Directory -Force \$t | Out-Null; Copy-Item bots,install.bat,install.ps1,README.md \$t -Recurse -Force; Compress-Archive -Path \$t -DestinationPath dota-bot.zip -Force; Remove-Item (Split-Path \$t) -Recurse -Force"
T="$(mktemp -d)"; mkdir -p "$T/dota/game/dota"
powershell -NoProfile -Command "Expand-Archive dota-bot.zip '$(cygpath -w "$T")'"
powershell -NoProfile -ExecutionPolicy Bypass -File "$(cygpath -w "$T/bot/install.ps1")" -DotaPath "$(cygpath -w "$T/dota")" >/dev/null || { echo "установка не прошла"; exit 1; }
diff -r -x .sniper-bot bots "$T/dota/game/dota/scripts/vscripts/bots" && echo "архив проверен"
rm -rf "$T"
