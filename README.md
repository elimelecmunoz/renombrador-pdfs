# Renombrador de PDFs Académicos

Una extensión para Firefox que renombra automáticamente los PDFs descargados desde sitios académicos, utilizando metadatos como autor, título, año y revista, obtenidos de la propia página y de APIs académicas abiertas (CrossRef, Semantic Scholar, OpenAlex), con apoyo opcional de IA.

## Descripción

Este complemento intercepta las descargas de archivos PDF desde sitios web académicos (journals, repositorios, bases de datos) y los renombra automáticamente utilizando un formato predefinido basado en los metadatos extraídos de la página. Esto te ayuda a mantener tus artículos académicos organizados con nombres descriptivos y consistentes.

El formato predeterminado de renombrado es:
```
PrimerAutor_TítuloRecortado_Año_Editorial.pdf
```

Por ejemplo, un artículo de Muñoz Nuñez publicado en *Urban Science* en 2025, que MDPI entrega como `mdpi_a08052025.pdf`, se renombrará como:
```
Munoz-Nunez_stochastic-frontier-model-evaluation-sustainability_2025_Urban-Science.pdf
```
Con el patrón `year-author_title_year_journal_date` queda `2025-Munoz-Nunez_stochastic-frontier-model-evaluation-sustainability_2025_Urban-Science_01122026.pdf`.

## Características

- 📌 Renombrado automático de PDFs académicos
- 🔍 Extracción inteligente de metadatos (autor, título, año, revista) desde la página de origen
- 🌐 Resolución de metadatos vía DOI en APIs académicas abiertas: CrossRef, Semantic Scholar y OpenAlex
- 🤖 Extracción asistida por IA opcional (Groq o Claude, con tu propia clave API — nunca incluida en el código)
- ⚙️ Formato personalizable para el nombre de archivo
- 🔔 Notificaciones de archivos renombrados
- 📖 Página de ayuda bilingüe (español/inglés) integrada

## Instalación

### Firefox (128+)
1. Descarga el código o clona este repositorio
2. Abre `about:debugging#/runtime/this-firefox` en tu navegador
3. Haz clic en "Cargar complemento temporal..."
4. Selecciona el archivo `manifest.json` en la carpeta del proyecto

### Chrome, Edge, Brave, Opera
1. Abre `chrome://extensions` (o `edge://extensions`)
2. Activa el "Modo de desarrollador"
3. Haz clic en "Cargar descomprimida" y elige la carpeta del proyecto

## Uso

1. Navega a cualquier sitio académico (journal, repositorio, etc.)
2. Descarga un PDF normalmente
3. La extensión interceptará la descarga y renombrará el archivo automáticamente
4. Puedes personalizar el formato de renombrado en la página de opciones de la extensión

## Personalización

Puedes personalizar el comportamiento de la extensión accediendo a sus opciones:

1. Haz clic en el ícono de la extensión en la barra de herramientas
2. Selecciona "Opciones"
3. Configura el formato de nombrado utilizando las siguientes palabras clave:
   - `author`: Apellido del primer autor
   - `title`: Versión abreviada del título
   - `year`: Año de publicación
   - `journal`: Nombre de la revista o editorial
   - `date`: Fecha en que se guardó el PDF, DDMMAAAA (ej. `01122026`)

## Compatibilidad

Un solo código (Manifest V3) para:
- Mozilla Firefox 128 o superior
- Chrome, Edge, Brave, Opera y otros navegadores basados en Chromium

> **Cómo intercepta:** en Chromium la descarga se pausa hasta que la extensión elige
> el nombre (`downloads.onDeterminingFilename`). Firefox no tiene esa API, así que la
> extensión cambia el nombre en la respuesta del servidor (`Content-Disposition`) antes de
> que Firefox la guarde o la muestre en su visor de PDF; así se conservan las cookies de
> sesión del sitio y el botón "Descargar" del visor también usa el nombre nuevo. Las
> descargas `blob:`/`data:` generadas por la página no pasan por el servidor y en Firefox
> se guardan con su nombre original.

Pruebas: `node test/run.mjs` (usa las APIs reales, necesita conexión).

## Limitaciones

- La calidad del renombrado depende de los metadatos disponibles en la página web
- Algunos sitios pueden no proporcionar metadatos estandarizados
- En caso de metadatos faltantes, se utilizan valores predeterminados

## Solución de problemas

Si la extensión no está renombrando los PDFs:
1. Verifica que esté habilitada en el administrador de extensiones
2. Asegúrate de que estás descargando desde un sitio académico con metadatos
3. Comprueba que el archivo sea realmente un PDF
4. Revisa la consola de desarrollador para ver si hay errores

## Contribuir

Las contribuciones son bienvenidas. Si deseas mejorar esta extensión:
1. Haz un fork del repositorio
2. Crea una rama para tu característica (`git checkout -b feature/amazing-feature`)
3. Haz commit de tus cambios (`git commit -m 'Add some amazing feature'`)
4. Push a la rama (`git push origin feature/amazing-feature`)
5. Abre un Pull Request

## Autor
[Elimelec Munoz](https://github.com/elimelecmunoz)  
Sitio web: [krafficdesign.com](https://www.krafficdesign.com/)

## Licencia

Este proyecto está licenciado bajo la Licencia MIT - ver el archivo [LICENSE](LICENSE) para más detalles.