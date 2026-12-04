# Buscador: contratos de las API de Hugging Face, Civitai y Registro de ComfyUI

Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: normativo

## Resumen honesto

- **Ningún campo está «verificado con respuesta real»**: no se llamó a ninguna API. Desde la nube solo resolvían `github.com`, `raw.githubusercontent.com` y `api.github.com`; `huggingface.co`, `civitai.com`, `developer.civitai.com`, `api.comfy.org` y `docs.comfy.org` NO resolvían (red de la sesión). La página wiki de Civitai (`github.com/civitai/civitai/wiki/REST-API-Reference`) solo dice que la referencia se mudó a `developer.civitai.com/site/reference`, que no pudo leerse.
- Lo marcado «verificado en fuente oficial» sale de código o especificaciones **publicados por los propios proveedores en GitHub** (no de documentación web de usuario): `civitai/civitai`, `huggingface/huggingface_hub`, `huggingface/huggingface.js`, `huggingface/hub-docs` y `Comfy-Org/registry-backend`. Es más fuerte que la memoria, pero más débil que una respuesta real (el código puede ir por delante o por detrás del despliegue).
- La documentación de HF indica que su referencia vive ahora en `https://huggingface.co/.well-known/openapi.json` (y `.md`); **no se pudo descargar**. Es la primera comprobación que debe hacer Codex.

Estados: **FO** = verificado en fuente oficial (se indica archivo) · **VR** = verificado con respuesta real (ninguno hoy) · **NV** = NO verificado.

## Hugging Face — `GET https://huggingface.co/api/models`

| Elemento | Estado | Fuente / nota |
| --- | --- | --- |
| Parámetro `search`, `limit`, `full` | FO | `huggingface_hub/hf_api.py list_models` (`params["search"]`, `["limit"]`, `["full"]=True`) |
| Parámetro `cardData=true` (licencia/base en la respuesta) | FO | `hf_api.py` (`params["cardData"]=True`). **Añadido** a la URL del buscador |
| Parámetros `sort` (`downloads`, `likes`, `createdAt`, `lastModified`, `trendingScore`…), `filter`, `author`, `pipeline_tag`, `expand` | FO | `huggingface.js list-models.ts`; el buscador no los usa |
| Paginación | FO | cabecera `Link` con `rel="next"` (`huggingface.js parseLinkHeader`); el buscador no pagina (una sola página) |
| Límite máximo de `limit` | NV | el cliente JS pide hasta 500; el máximo real no consta |
| Raíz = array de modelos | FO | `list-models.ts`: `items: ApiModelInfo[] = await res.json()` |
| `id` (`owner/nombre`) | FO | `ApiModelInfo.id` |
| `author` | FO (opcional) | `ApiModelInfo.author?` |
| `private`, `gated` (`false`/`"auto"`/`"manual"`), `downloads`, `likes`, `pipeline_tag`, `library_name`, `tags[]` | FO | `ApiModelInfo` / `hf_api.py ModelInfo` |
| `siblings[].rfilename` en el listado | FO | `hf_api.py RepoSibling`: «only the file names are returned when listing» |
| `siblings[].size` y `siblings[].lfs{sha256,size,pointer_size}` | FO, **solo en `GET /api/models/{id}?blobs=true`** | `hf_api.py` (`files_metadata` → `params["blobs"]=True`), `BlobLfsInfo`. **Corrección**: el comentario anterior suponía que podían venir en el listado; ahora se documenta que NO. Sin esa 2.ª petición, tamaño y SHA-256 quedan `null` (desconocidos) |
| `cardData.license` puede ser **texto o lista** (`License \| License[]`) | FO | `huggingface.js ApiModelMetadata.license`. **Corregido**: antes una lista daba licencia `null`; ahora se unen con «, » |
| `cardData.license_name`, `license_link`, `base_model` (texto o lista) | FO | `ApiModelMetadata` |
| Etiquetas `license:<id>` y `base_model:<tipo>:<id>` en `tags[]` | NV | no aparecen en las fuentes leídas; se mantienen solo como respaldo |
| URL de descarga `https://huggingface.co/{repo}/resolve/{rev}/{archivo}` | FO | `huggingface_hub/constants.py HUGGINGFACE_CO_URL_TEMPLATE` |
| Efecto exacto de `full=true` (qué más añade) | NV | |

## Civitai — `GET https://civitai.com/api/v1/models`

| Elemento | Estado | Fuente / nota |
| --- | --- | --- |
| `query`, `limit`, `types`, `tag`, `username`, `sort`, `period`, `cursor`, `page`, `baseModels`, `nsfw`… | FO | `src/server/schema/model.schema.ts` (`getAllModelsSchema`, `modelsEndpointSchema`) |
| `limit` máximo **100** | FO | `z.number().max(100)`. **Corregido**: el buscador recorta a 100 |
| `query` **no** se puede combinar con `page` (400); paginar con `cursor` | FO | `pages/api/v1/models/index.ts`. El buscador nunca envía `page` (hay prueba) |
| Valores de `types` | FO | `enum ModelType` en `schema.prisma`: Checkpoint, TextualInversion, Hypernetwork, AestheticGradient, LORA, LoCon, DoRA, Controlnet, Upscaler, MotionModule, VAE, TextEncoder, UNet, CLIPVision, Poses, Wildcards, Workflows, ComfyWorkflows, Detection, VisionLanguage, CLIP, LLM. **Añadidos** `TextEncoder` y `CLIPVision` al filtro y `ComfyWorkflows`/`TextEncoder`/`CLIPVision` al mapeo de tipos |
| Valores de `sort` | FO | `src/server/common/enums.ts ModelSort`: «Highest Rated», «Most Downloaded», «Newest»… (el buscador no los envía) |
| Respuesta `{items, metadata{nextCursor,nextPage,currentPage?,pageSize?}}` | FO | `index.ts` («const body = { items, metadata }») |
| `items[].id` (entero), `name`, `type`, `nsfw` | FO | `schema.prisma Model` / select en `model.service.ts` |
| `items[].allowCommercialUse` = **lista** de `None\|Image\|RentCivit\|Rent\|Sell\|SellMerge` | FO en el esquema; **presencia en la respuesta pública: NV** | `schema.prisma enum CommercialUse`. El analizador ya trataba lista o texto |
| Campo de licencia con nombre (`licence`/`license`) | **no existe** | no hay tal campo en el esquema. **Corregido**: se eliminó la lectura de `m.licence ?? m.license`; la licencia es siempre «desconocida» y solo se añade el matiz comercial como texto extra → pide confirmación |
| `items[].creator.username` | FO | `model-search.service.ts` (`creator: {username, image}`) |
| `modelVersions[].name`, `baseModel`, `downloadUrl` | FO | `model-search.service.ts` |
| `modelVersions[].files[].name`, `type` (por defecto «Model»; también «Pruned Model», «Training Data», «Config», «VAE»…), `sizeKB` (Float), `primary`, `metadata` | FO (valores concretos de `type`/`metadata.format`: NV) | `model-search.service.ts`, `schema.prisma ModelFile` |
| `files[].hashes` = **objeto** `{SHA256, AutoV2, AutoV3, CRC32, BLAKE3…}` | FO | `hashesAsObject()` en `model-search.service.ts`; `enum ModelHashType`. Mayúsculas/minúsculas del hash: NV (el analizador normaliza) |
| `files[].downloadUrl` = origen + `createModelFileDownloadUrl()` | FO | `model-search.service.ts`; la forma exacta de la URL y si el origen puede ser otro (p. ej. `civitai.red`): **NV** → el cliente ya rechaza hosts fuera de `civitai.com` |
| `sizeKB` = kibibytes (×1024) | NV | se asume 1024 |
| Que la API pública aplique filtro NSFW por defecto | FO | `index.ts` (nivel público/SFW salvo `nsfw`) |

## Registro de ComfyUI — `GET https://api.comfy.org/nodes/search`

Fuente: `Comfy-Org/registry-backend/openapi.yml` (FO).

| Elemento | Estado | Nota |
| --- | --- | --- |
| Parámetros `search`, `limit` (por defecto 10), `page` (por defecto 1), `include_banned` | FO | |
| Máximo de `limit` | NV | |
| Respuesta `{total, nodes[], page, limit, totalPages}` | FO | |
| `Node.id`, `name`, `category`, `description`, `author`, `icon`, `repository`, `tags[]`, `rating`, `downloads`, `publisher`, `status`, `status_detail` | FO | |
| `Node.status` ∈ `NodeStatusActive\|NodeStatusDeleted\|NodeStatusBanned` | FO | **Cambio**: los nodos borrados/baneados se omiten |
| `Node.license` = «**ruta** al fichero LICENSE en el repo» | FO | **Corregido**: un nombre de fichero («LICENSE», «./LICENSE.md») ya no se toma por licencia → desconocida. Las formas JSON `{"text":"MIT"}`/`{"file":…}` y el texto «MIT» siguen aceptándose, pero su existencia real es **NV** |
| `latest_version.version`, `dependencies[]` (pip), `downloadUrl` («[Output Only]»), `status`, `deprecated` | FO | |
| Tamaño y SHA-256 del zip | **no existen** en el esquema | se dejan `null` (no se descarga con verificación de hash) |
| Cabeceras / autenticación necesarias | NV | se asume acceso anónimo |

## Cambios hechos en el código

- `lib/lab/buscador/analizadores.ts`: cabecera con el estado real; HF añade `cardData=true` y acepta `license` en lista; Civitai recorta `limit` a 100, elimina el campo de licencia inexistente y reconoce más tipos (`TextEncoder`, `CLIPVision`, `ComfyWorkflows`; filtro de tipo ampliado); Registro: omite nodos baneados/borrados y no toma una ruta de fichero por licencia.
- `lib/lab/buscador/contratos.ts` (nuevo): lista de rutas obligatorias/esperadas por endpoint con fuente, y `comprobarContrato()`.
- `test/lab/buscador-servicio.test.ts`: la lista blanca de parámetros de la prueba de privacidad admite `cardData` (marca de petición, no un dato). Ninguna prueba se debilitó ni se borró.
- Pruebas nuevas: `test/lab/buscador-contratos.test.ts` (9) y `test/lab/buscador-vivo.test.ts` (3, omitidas sin `NX_BUSCADOR_VIVO=1`). Fixtures: `test/lab/fixtures/buscador/*.segun-documentacion.json` (valores inventados con la estructura documentada).

## Comprobaciones para Codex (en el PC, con red)

1. **Contrato en vivo** (solo GET anónimos, consulta fija «lora», 3 resultados, sin token):
   `NX_BUSCADOR_VIVO=1 node --test --experimental-strip-types test/lab/buscador-vivo.test.ts`
   Esperar 3 pruebas OK y, por proveedor, una línea `[id] N resultados; archivos con sha256: …; con tamaño: …; licencia conocida: …`. Si falla con «faltan campos obligatorios», la estructura real contradice el contrato: guardar solo claves/tipos y corregir `analizadores.ts`, `contratos.ts` y el fixture.
2. **Lista «esperados que faltan»** impresa por la prueba anterior: cada ruta listada = campo no verificado que la respuesta real no trae; actualizar este documento (pasar a VR o retirar).
3. **HF — OpenAPI oficial**: descargar `https://huggingface.co/.well-known/openapi.json` y comprobar `GET /api/models`: parámetros `search`, `limit` (máximo), `full`, `cardData`, `sort`, y que el listado devuelva `siblings[].rfilename` y `cardData.license`.
4. **HF — blobs**: `curl -s "https://huggingface.co/api/models/<repo-LFS-conocido>?blobs=true"` → esperar `siblings[].size` y `siblings[].lfs.sha256` (64 hex) para `.safetensors`. Si es así, decidir si el buscador hace esa 2.ª petición para tener tamaño/hash antes de descargar (hoy quedan desconocidos).
5. **HF — etiquetas**: comprobar si `tags[]` contiene `license:<id>` y `base_model:…` (hoy solo respaldo).
6. **Civitai**: `curl -s "https://civitai.com/api/v1/models?query=lora&limit=1"` → esperar `items[0].allowCommercialUse` (¿lista?, ¿presente?), `modelVersions[0].files[0].hashes.SHA256`, `sizeKB`, `downloadUrl` (anotar su host y forma exactos; si no es `civitai.com`, ajustar `hosts`) y `metadata.nextCursor`. Comprobar si 1 KB = 1024 B comparando con el tamaño real de un archivo.
7. **Civitai**: leer `https://developer.civitai.com/site/reference/` y confirmar `limit` ≤ 100 y los valores de `types` y `sort`.
8. **Registro**: `curl -s "https://api.comfy.org/nodes/search?search=comfy&limit=1"` → esperar `nodes[0].license` (¿ruta, texto JSON o texto?), `latest_version.downloadUrl`, `latest_version.dependencies`, `status`, `totalPages`; y `https://api.comfy.org/openapi` si existe, para confirmar el máximo de `limit`.
9. Resultado esperado global: ninguna fila «obligatoria» fallida; los hash SHA-256 que aparezcan cumplen `^[0-9a-f]{64}$` tras normalizar.
