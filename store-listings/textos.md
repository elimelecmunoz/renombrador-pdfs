# Textos para las fichas de las tiendas

Copiar y pegar. Ejemplos de nombres tomados de resultados reales de la extensión (pruebas de `test/run.mjs`).

## Nombre

- Español: **Renombrador de PDFs Académicos**
- English: **Academic PDF Renamer**

El nombre que muestra el navegador sale de `manifest.json` (en español). En Chrome Web Store y Edge se puede agregar la ficha en inglés como idioma adicional; en AMO se agrega una traducción de la ficha.

## Descripción corta

Chrome Web Store usa la `description` del manifest (máx. 132 caracteres). AMO pide un "Summary" (máx. 250). Edge pide una descripción corta en la ficha.

- ES (112 caracteres, ya está en `manifest.json`): `Renombra tus PDFs académicos al descargarlos con autor, título, año y revista. Sin cuentas, sin rastreo, gratis.`
- EN (108 caracteres): `Renames academic PDFs as you download them, using author, title, year and journal. No accounts, no tracking.`

## Descripción completa (español)

```
Organiza tu bibliografía sin renombrar archivos a mano.

Al descargar un artículo, muchas revistas y repositorios le ponen un nombre genérico como "mdpi_a08052025.pdf", "download.pdf" o "1-s2.0-S0959652623012345-main.pdf". Esta extensión identifica el artículo y guarda el PDF con un nombre claro:

mdpi_a08052025.pdf  →  2025-Munoz-Nunez_stochastic-frontier-model-evaluation-sustainability_2025_Urban-Science_01122026.pdf

CÓMO FUNCIONA
Sigue estos pasos en orden y se detiene en cuanto identifica el artículo:
• Lee los metadatos de la página del artículo (citation_*, Dublin Core, JSON-LD).
• Consulta el DOI en bases de datos públicas: CrossRef, OpenAlex, Semantic Scholar y PubMed.
• Lee el propio PDF: sus metadatos internos, su DOI y el texto de las primeras páginas.
• IA opcional con tu propia clave de Groq o Anthropic, para PDFs difíciles. Con Groq también lee PDFs escaneados.
• Si nada lo identifica, conserva el nombre original.

FORMATO A TU GUSTO
Combina author, title, year, journal y date (fecha en que guardaste el PDF, DDMMAAAA). Ejemplo: year-author_title_year_journal_date (el del ejemplo de arriba). Vista previa mientras escribes y número de palabras del título ajustable.

PRIVACIDAD
Sin cuentas, sin servidores propios, sin analítica ni rastreo. La IA viene apagada. Política de privacidad: https://elimelecmunoz.github.io/renombrador-pdfs/privacidad.html

PARA QUIÉN
Investigadores, docentes y estudiantes de licenciatura, maestría y doctorado que descargan muchos artículos para revisiones bibliográficas y sistemáticas.

Funciona en revistas, repositorios, ResearchGate y con acceso institucional. La calidad del nombre depende de los metadatos que publique cada sitio.

Código abierto (MIT): https://github.com/elimelecmunoz/renombrador-pdfs
Autor: Dr. Elimelec Muñoz Nuñez, PhD en Ciencias Ambientales.
```

## Full description (English)

```
Organize your reference library without renaming files by hand.

When you download an article, many journals and repositories give it a generic name such as "mdpi_a08052025.pdf", "download.pdf" or "1-s2.0-S0959652623012345-main.pdf". This extension identifies the article and saves the PDF with a clear name:

mdpi_a08052025.pdf  →  2025-Munoz-Nunez_stochastic-frontier-model-evaluation-sustainability_2025_Urban-Science_01122026.pdf

HOW IT WORKS
It tries these steps in order and stops as soon as it identifies the article:
• Reads the article page's metadata (citation_*, Dublin Core, JSON-LD).
• Looks up the DOI in public databases: CrossRef, OpenAlex, Semantic Scholar and PubMed.
• Reads the PDF itself: its internal metadata, its DOI and the text of the first pages.
• Optional AI with your own Groq or Anthropic key, for hard cases. With Groq it can also read scanned PDFs.
• If nothing identifies it, it keeps the original name.

YOUR FORMAT
Combine author, title, year, journal and date (the day you saved the PDF, DDMMYYYY). Example: year-author_title_year_journal_date (the one in the example above). Live preview and adjustable number of title words.

PRIVACY
No accounts, no developer servers, no analytics or tracking. AI is off by default. Privacy policy: https://elimelecmunoz.github.io/renombrador-pdfs/privacidad.html

WHO IT IS FOR
Researchers, faculty and undergraduate and graduate students who download many papers for literature and systematic reviews.

Works on journals, repositories, ResearchGate and with institutional access. Name quality depends on the metadata each site publishes.

Open source (MIT): https://github.com/elimelecmunoz/renombrador-pdfs
Author: Dr. Elimelec Muñoz Nuñez, PhD in Environmental Sciences.
```

## Datos de la ficha

| Campo | Valor |
|---|---|
| Categoría Chrome | Productivity → Tools (o "Workflow & Planning", según las opciones del panel) |
| Categoría Edge | Productivity |
| Categoría Firefox | Download Management (secundaria: Other) |
| Idioma principal | Español |
| Sitio web | https://github.com/elimelecmunoz/renombrador-pdfs |
| Soporte | https://github.com/elimelecmunoz/renombrador-pdfs/issues |
| Política de privacidad | https://elimelecmunoz.github.io/renombrador-pdfs/privacidad.html |
| Licencia (AMO) | MIT |
| Precio | Gratis |

## Imágenes (carpeta `imagenes/`)

| Archivo | Tamaño | Dónde |
|---|---|---|
| `icono-128x128.png` | 128×128 | Chrome (ícono de la ficha) |
| `logo-300x300.png` | 300×300 | Edge (logo de la ficha). Es el ícono de 128 ampliado; si tienes el ícono en mayor resolución, mejor usar ese. |
| `captura-1-antes-despues.png` … `captura-4-ventana.png` | 1280×800 | Capturas en las 3 tiendas |
| `promo-pequena-440x280.png` | 440×280 | Chrome y Edge (mosaico promocional pequeño) |
| `promo-marquee-1400x560.png` | 1400×560 | Opcional: Chrome (marquee) y Edge (mosaico grande) |

Las capturas y mosaicos de `imagenes/` están en español; las versiones en inglés (mismos nombres) están en `imagenes/en/`. El logo y el ícono son los mismos para los dos idiomas. La captura 4 muestra la ventanita de la extensión, que solo existe en español.
