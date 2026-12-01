# Notas para los revisores

Pegar en "Notes for reviewers" (Chrome), "Notes for certification" (Edge) o "Notes to Reviewer" (Firefox).

## Texto común (las 3 tiendas)

```
Academic PDF Renamer is an open-source tool that renames downloaded research PDFs using bibliographic metadata (author_title_year_journal by default).

How to test (no account or API key needed):
1. Install the extension and keep the default settings.
2. Open https://arxiv.org/abs/1706.03762, click "View PDF" and save it with the PDF viewer's download button.
3. Expected filename (the journal part may vary in capitalization depending on which database answers):
   Vaswani_attention-all-you-need_2017_Neural-Information-Processing-Systems.pdf
4. Optional: in Options, change the filename pattern (e.g. add "date") and download again.

How it identifies the article: page metadata tags (citation_*, Dublin Core, JSON-LD), then public bibliographic APIs (CrossRef, OpenAlex, Semantic Scholar, PubMed) using the DOI or title, then the PDF's own metadata and first-page text. If nothing matches, the original filename is kept.

AI is optional and off by default. It only runs if the user enables it and enters their own Groq or Anthropic API key. It is not needed to test the extension.

No developer servers, no analytics, no remote code. All JavaScript is packaged.
Source code: https://github.com/elimelecmunoz/renombrador-pdfs
Privacy policy: https://elimelecmunoz.github.io/renombrador-pdfs/privacidad.html
```

## Añadir solo en Firefox (AMO)

```
Firefox-specific notes:
- Firefox has no downloads.onDeterminingFilename, so the extension sets the filename in the PDF response's Content-Disposition header via webRequest.onHeadersReceived (blocking). It only touches that header on PDF responses. The linter warnings "downloads.onDeterminingFilename is not supported" refer to the Chrome/Edge code path, which is feature-detected (if (chrome.downloads.onDeterminingFilename) ... else webRequest).
- Third-party library: lib/pdf.min.js and lib/pdf.worker.min.js are pdf.js 3.11.174, unmodified, from the official npm package pdfjs-dist:
  https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-3.11.174.tgz (sha1 5ff47b80f2d58c8dd0d74f615e7c6a7e7e704c4b; files build/pdf.min.js and build/pdf.worker.min.js). License: Apache-2.0 (lib/LICENSE-pdfjs.txt).
  It is used only to render the first two pages of scanned PDFs when the user has enabled AI with Groq. It is called with isEvalSupported: false, so the "Function constructor is eval" warnings in pdf.js are not reached (this also mitigates CVE-2024-4367).
- The extension's own code (background.js, contentScript.js, options.js, popup.js, help.js) is not minified or transpiled; no build step other than build.sh, which only copies files and adjusts manifest keys per browser.
- Data collection: declared as required websiteContent and browsingActivity (see privacy policy). strict_min_version is 140.0 so Firefox's built-in data consent is shown.
```

## Resultado de `web-ext lint` (v5.2.1, Firefox)

0 errores, 0 avisos de nivel "notice", 7 advertencias:
- 2 × `UNSUPPORTED_API downloads.onDeterminingFilename`: rama de Chrome/Edge, detectada en tiempo de ejecución.
- 5 × `DANGEROUS_EVAL` en `lib/pdf.min.js` y `lib/pdf.worker.min.js`: código de pdf.js sin modificar, desactivado con `isEvalSupported: false`.
