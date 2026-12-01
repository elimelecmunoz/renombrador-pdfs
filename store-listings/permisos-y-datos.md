# Permisos y tratamiento de datos (para los formularios de las tiendas)

Cada justificación está comprobada contra el código de la v5.2.1. Están en inglés porque los formularios de Chrome y Edge se responden en inglés.

## Propósito único (Chrome: "Single purpose")

```
Automatically renames academic PDF files when the user downloads or opens them, using the article's bibliographic metadata (author, title, year, journal) so files have consistent, descriptive names.
```

## Justificación de cada permiso

| Permiso | Justificación (copiar) | Dónde se usa en el código |
|---|---|---|
| `downloads` | `Detects when the user downloads a PDF and suggests the new filename (downloads.onDeterminingFilename). This is the extension's core function.` | `background.js`, listener `onDeterminingFilename` |
| `tabs` | `Links a PDF download to the tab and page it came from (tab URL, opener tab, tab events) so the extension uses that page's bibliographic metadata. Also opens the help and options pages.` | `background.js`: `tabs.get`, `tabs.query`, `tabs.onCreated/onUpdated/onRemoved`, `tabs.sendMessage`; `popup.js`/`options.js`: `tabs.create` |
| `scripting` | `When the user opens the popup, runs a small packaged check on the current page to detect a bot-verification or blocked-cookies notice and warn the user that renaming may fail on that site. No remote code is injected.` | `popup.js`, `checkCookiesBlocked()` |
| `storage` | `Stores the user's settings (filename pattern, options, optional API key) and a short-lived session cache of article metadata found on academic pages.` | `background.js`, `contentScript.js`, `options.js`, `popup.js` |
| `notifications` | `Shows the user the new filename after a PDF is renamed. Can be turned off in Options.` | `background.js`, `showNotification()` |
| Host permissions `<all_urls>` y content script en todos los sitios | `Academic articles are hosted on thousands of journal, publisher and repository domains that cannot be listed in advance. The content script reads only bibliographic metadata tags (citation_*, Dublin Core, JSON-LD) on the page; host access is also needed to re-request the downloaded PDF from its site to read its metadata, and to query CrossRef, OpenAlex, Semantic Scholar and PubMed.` | `contentScript.js`; `background.js` (`fetch` del PDF y de las APIs) |
| `webRequest`, `webRequestBlocking` (solo Firefox) | `Firefox has no downloads.onDeterminingFilename. To rename a PDF, the extension sets the filename in the Content-Disposition header of the PDF response only. It does not read or modify any other request.` | `background.js`, `webRequest.onHeadersReceived` (solo en Firefox) |

Permisos quitados en la v5.2.1 por no usarse: `activeTab` (cubierto por los permisos de host) y `web_accessible_resources` (exponía los íconos a todas las páginas).

## Código remoto (Chrome: "Are you using remote code?")

**No.** Todo el JavaScript va dentro del paquete, incluida la biblioteca pdf.js (`lib/`). La extensión solo descarga datos (JSON de las APIs y el PDF), nunca código. pdf.js se usa con `isEvalSupported: false` y Manifest V3 bloquea `eval`.

## Uso de datos (Chrome "Privacy practices" / Edge)

Marcar estos tipos de datos (coinciden con la política de privacidad y con la declaración de Firefox):

| Tipo | ¿Marcar? | Motivo |
|---|---|---|
| Website content | **Sí** | Lee metadatos de páginas académicas y el contenido del PDF; con IA activada envía texto o imágenes del PDF a Groq/Anthropic. |
| Web history | **Sí** | La URL del PDF y de la página de origen se usan para identificar el artículo y, con IA activada, se envían a Groq/Anthropic. |
| Personally identifiable information | No | |
| Health / Financial / Personal communications / Location | No | |
| Authentication information | No | La clave de API la escribe el usuario para su propio proveedor y solo se guarda en su navegador; no se recoge. |
| User activity | No | No registra clics, teclas ni actividad. |

Certificar las tres declaraciones de Chrome (son verdad para esta extensión):
- No se venden ni transfieren datos a terceros salvo para la función de la extensión.
- No se usan ni transfieren para fines ajenos al propósito único.
- No se usan para evaluar crédito ni para préstamos.

## Firefox: recogida de datos

En `manifest.json` (solo paquete de Firefox):

```json
"data_collection_permissions": { "required": ["websiteContent", "browsingActivity"] }
```

`strict_min_version` subió a **140.0**: desde Firefox 140 el propio Firefox muestra estas categorías al instalar. Para versiones anteriores Mozilla pide que la extensión implemente su propia pantalla de consentimiento; al exigir 140+ eso no hace falta. Firefox actual es 161 y la ESR 140 también queda cubierta.

## Política de privacidad

https://elimelecmunoz.github.io/renombrador-pdfs/privacidad.html (ES/EN, coincide con lo anterior).
