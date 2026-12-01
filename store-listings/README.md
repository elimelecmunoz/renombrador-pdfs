# Publicar en las tiendas: guía y checklist

Todo lo que se sube sale de esta carpeta y de `dist/` (generado con `./build.sh`).

| Archivo | Para |
|---|---|
| `dist/renombrador-pdfs-v5.2.1-edge.zip` | Microsoft Edge Add-ons |
| `dist/renombrador-pdfs-v5.2.1-chrome.zip` | Chrome Web Store (sirve también para Brave, Vivaldi, Opera y Arc, que instalan desde Chrome Web Store) |
| `dist/renombrador-pdfs-v5.2.1-firefox.zip` | Firefox Add-ons (AMO) |
| `dist/renombrador-pdfs-v5.2.1-firefox.xpi` | Probar en Firefox sin firmar (`about:debugging`). No se sube a AMO. |
| `textos.md` | Nombre, descripciones ES/EN, categorías, URLs, imágenes |
| `permisos-y-datos.md` | Justificación de permisos y formulario de privacidad |
| `notas-revisores.md` | Instrucciones para los revisores |
| `imagenes/` | Ícono, logo 300×300, 4 capturas 1280×800, mosaicos 440×280 y 1400×560 |

## Ya hecho (v5.2.1)

- [x] Paquetes generados; `manifest.json` en la raíz de cada zip.
- [x] Paquetes de Chrome/Edge sin claves ni permisos exclusivos de Firefox.
- [x] `web-ext lint` del paquete de Firefox: 0 errores (7 advertencias explicadas en `notas-revisores.md`).
- [x] Pruebas `node test/run.mjs` con red real.
- [x] Paquete de Chrome cargado en Chromium real: arranca y renombra (escaneo con Groq simulado).
- [x] Quitados `activeTab` y `web_accessible_resources` (no se usaban).
- [x] Firefox mínimo 140 por el consentimiento de datos.
- [x] Versión en Opciones leída del manifest (antes decía v3.7) y límite viejo de Groq quitado.
- [x] Política de privacidad pública (ES/EN) que coincide con el código.
- [x] Textos, justificaciones, notas para revisores e imágenes.

## Lo que tienes que hacer tú (requiere tu cuenta)

### 1. Microsoft Edge (gratis)
1. Regístrate en https://partner.microsoft.com/dashboard/microsoftedge/ (cuenta individual).
2. "Create new extension" → sube `renombrador-pdfs-v5.2.1-edge.zip`.
3. Availability: Public, todos los mercados.
4. Properties: categoría Productivity, URL de privacidad, sitio web y soporte (en `textos.md`).
5. Store listings: Español (y English): descripción, `logo-300x300.png`, capturas, mosaicos.
6. "Notes for certification": texto de `notas-revisores.md`.
7. Publish. La revisión suele tardar hasta unos 7 días hábiles.

### 2. Chrome Web Store (pago único de US$5)
1. Regístrate en https://chrome.google.com/webstore/devconsole (paga la cuota y activa la verificación en dos pasos de Google).
2. "New item" → sube `renombrador-pdfs-v5.2.1-chrome.zip`.
3. Store listing: descripción completa, categoría, idioma, `icono-128x128.png`, capturas, `promo-pequena-440x280.png` (y opcional `promo-marquee-1400x560.png`).
4. Privacy practices: propósito único, justificación de cada permiso, código remoto = No, tipos de datos y las 3 certificaciones (todo en `permisos-y-datos.md`). URL de política de privacidad.
5. Distribution: Public, gratis, todos los países.
6. Submit for review. Por el acceso a todos los sitios la revisión puede tardar más (días a semanas).
7. Cuando se apruebe, Brave, Vivaldi, Opera y Arc la instalan desde la misma página.

### 3. Firefox Add-ons (gratis)
1. Entra a https://addons.mozilla.org/developers/ con una cuenta Mozilla.
2. "Submit a New Add-on" → "On this site" (listada en AMO).
3. Sube `renombrador-pdfs-v5.2.1-firefox.zip`.
4. "Do you need to submit source code?" → **No**: el código propio no está minificado y pdf.js es la versión oficial sin modificar (explicado en las notas).
5. Ficha: nombre, resumen, descripción, categoría Download Management, licencia MIT, URL de privacidad, capturas.
6. "Notes to Reviewer": texto común + bloque de Firefox de `notas-revisores.md`.
7. Al aprobarse, Mozilla firma la extensión y cualquiera la instala sin `about:debugging`.

## Antes de enviar (recomendado)

- [ ] Probar los 3 paquetes v5.2.1 en tu navegador: un PDF de arXiv, uno de una revista con DOI y uno sin datos.
- [ ] Revisar que estés de acuerdo con los textos y las declaraciones de datos (son declaraciones tuyas ante cada tienda).
- [ ] Opcional: tener el ícono en mayor resolución (512×512) para un logo más nítido en Edge.

## Al publicar una versión nueva

1. Subir `version` en `manifest.json`.
2. `./build.sh`
3. Subir el zip correspondiente como nueva versión en cada panel (no hay que volver a llenar la ficha).
