#!/usr/bin/env bash
# Genera un zip por navegador en dist/ a partir del único manifest.json del repo.
set -euo pipefail
cd "$(dirname "$0")"
V=$(node -p "require('./manifest.json').version")
FILES=(background.js lib contentScript.js options.html options.js popup.html popup.js help.html help.js icons)
rm -rf dist/tmp && mkdir -p dist

for B in firefox chrome edge; do
  D=dist/tmp/$B; mkdir -p "$D"
  cp -r "${FILES[@]}" "$D"/
  node -e '
    const m = require("./manifest.json"), b = process.argv[1];
    if (b === "firefox") {
      delete m.background.service_worker;        // Firefox MV3 usa background.scripts
    } else {
      delete m.background.scripts;               // Chrome/Edge usan service_worker
      delete m.browser_specific_settings;        // clave solo de Firefox
      m.permissions = m.permissions.filter(p => !p.startsWith("webRequest")); // solo Firefox (renombra Content-Disposition)
    }
    require("fs").writeFileSync(process.argv[2], JSON.stringify(m, null, 2) + "\n");
  ' "$B" "$D/manifest.json"
  OUT=dist/renombrador-pdfs-v$V-$B.zip
  rm -f "$OUT"; (cd "$D" && zip -qr -X "../../../$OUT" .)
  [ "$B" = firefox ] && cp "$OUT" "${OUT%.zip}.xpi" && echo "${OUT%.zip}.xpi"  # .xpi = mismo zip, para instalar desde archivo
  echo "$OUT"
done
rm -rf dist/tmp
