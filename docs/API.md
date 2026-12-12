# API de christmas-ecommerce (guía para frontend)

Documentación de la API del backend. Hoy cubre las funciones 1 a 3 de la consigna (registro, login y logout; catálogo con búsqueda y filtros; detalle de producto). El resto se agrega en [Próximamente](#7-próximamente).

## Índice

1. [Introducción y conexión](#1-introducción-y-conexión)
2. [Formato común](#2-formato-común)
3. [Endpoints](#3-endpoints)
   - [GET /api/health](#get-apihealth)
   - [POST /api/auth/register](#post-apiauthregister)
   - [POST /api/auth/login](#post-apiauthlogin)
   - [POST /api/auth/logout](#post-apiauthlogout)
   - [GET /api/auth/me](#get-apiauthme)
   - [GET /api/products](#get-apiproducts)
   - [GET /api/products/categories](#get-apiproductscategories)
   - [GET /api/products/:idOrSlug](#get-apiproductsidorslug)
4. [Límites de intentos (rate limits)](#4-límites-de-intentos-rate-limits)
5. [Ejemplos de código TypeScript](#5-ejemplos-de-código-typescript)
6. [Flujo al iniciar la app](#6-flujo-al-iniciar-la-app)
7. [Próximamente](#7-próximamente)

---

## 1. Introducción y conexión

### Base URL

El frontend llama **siempre a rutas relativas** `/api/...` (por ejemplo `/api/auth/login`), nunca al dominio del backend. El backend **no tiene prefijo `/api`**: sus rutas reales son `/auth/login`, `/health`, etc. El prefijo lo quita un rewrite del host del frontend (producción) o el proxy de Vite (desarrollo). Así el navegador ve un único sitio y la cookie de sesión es first-party.

**Vercel** (`vercel.json`):

```json
{
  "rewrites": [
    { "source": "/api/:path*", "destination": "https://TU-BACKEND.example.com/:path*" }
  ]
}
```

**Netlify** (`public/_redirects`):

```
/api/*  https://TU-BACKEND.example.com/:splat  200
```

(`200` hace que sea un rewrite y no una redirección; es imprescindible para que la cookie siga siendo first-party.)

**Desarrollo local** (Vite, `vite.config.ts`), con el backend en `http://localhost:3000`:

```ts
import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
});
```

El front en desarrollo corre en `http://localhost:5173` (origen por defecto que acepta el backend si `CORS_ORIGIN` está vacío fuera de producción).

### Sesión

- La sesión es una cookie `httpOnly` llamada `sid` (válida 7 días). El frontend **no la lee ni la guarda**: el navegador la envía solo.
- Usá `fetch(..., { credentials: 'include' })` (o axios con `withCredentials: true`).
- **No guardes nada de la sesión en `localStorage`/`sessionStorage`.**
- Si en local usás Safari, puede rechazar cookies `Secure` sobre `http://localhost`; probá con Chrome/Firefox o servilo por HTTPS.

### Requests

- En los `POST` con body enviá siempre `Content-Type: application/json`. Si falta, el body no se interpreta y recibís un 400 (`El cuerpo debe ser un JSON con email y contraseña`).
- Tamaño máximo del body: 100 kb.
- Para saber si el usuario está logueado al cargar la app: `GET /api/auth/me` (ver [sección 6](#6-flujo-al-iniciar-la-app)).

---

## 2. Formato común

### Moneda y montos

La tienda vende en **pesos argentinos (ARS)**. Todos los montos (precios, filtros `minPrice`/`maxPrice`) van en **centavos enteros**: `18999900` = $189.999,00. Nunca se usan decimales.

### Errores

Todo error responde con JSON y un mensaje en español que se puede mostrar directo al usuario:

```json
{ "error": "Email o contraseña incorrectos" }
```

Nunca incluye stack traces ni detalles internos.

### Códigos generales

| Código | Cuándo | Mensaje |
|---|---|---|
| 400 | Validación fallida (mensaje específico de cada endpoint) | El de la validación, p. ej. `El email no es válido` |
| 400 | JSON mal formado | `El cuerpo de la solicitud no es un JSON válido` |
| 400 | Otro error de solicitud sin mensaje propio | `Solicitud inválida` |
| 401 | Sin sesión, sesión vencida o desconocida | `No autenticado` |
| 403 | Origen no permitido (protección CSRF) o rol insuficiente | `Acceso denegado` |
| 404 | Ruta que no existe | `Recurso no encontrado` |
| 404 | Producto inexistente o dado de baja | `Producto no encontrado` |
| 409 | Conflicto (ver el endpoint; en register, email repetido) | `Ya existe una cuenta con ese email` (register). Genérico: `Conflicto con el estado actual del recurso` |
| 413 | Body de más de 100 kb | `El cuerpo de la solicitud es demasiado grande` |
| 415 | Codificación/charset del body no soportado | `Tipo de contenido no soportado` |
| 429 | Demasiados intentos (limitador de auth) | `Demasiados intentos, esperá unos minutos y volvé a intentar` |
| 429 | Demasiadas solicitudes al catálogo (`GET /products...`) | `Demasiadas solicitudes, esperá un momento y volvé a intentar` |
| 500 | Error inesperado | `Error interno del servidor` |

Notas:

- La protección CSRF compara el header `Origin` de los `POST/PUT/PATCH/DELETE` con los orígenes permitidos (`CORS_ORIGIN`). Una página servida desde otro dominio (por ejemplo un preview de Vercel/Netlify que no esté en la lista) recibe 403 `Acceso denegado`.
- Un `Content-Type` distinto de JSON **no** produce 415: el body simplemente llega vacío y la validación responde 400.
- Existe además un mensaje genérico de 429 (`Demasiadas solicitudes, intentá más tarde`) en el manejador de errores, pero hoy los 429 que se emiten son los de auth y el del catálogo, con los mensajes de la tabla.

### Objeto `User`

```json
{ "id": "…", "email": "ana@example.com", "role": "CUSTOMER" }
```

| Campo | Tipo | Notas |
|---|---|---|
| `id` | string | Identificador del usuario |
| `email` | string | Normalizado: sin espacios y en minúsculas |
| `role` | `"CUSTOMER"` \| `"ADMIN"` | El registro siempre crea `CUSTOMER` |

```ts
export interface User {
  id: string;
  email: string;
  role: 'CUSTOMER' | 'ADMIN';
}
```

Nunca se devuelve el hash de la contraseña.

### Objeto `Product`

```json
{
  "id": "cmabc123def456ghi789jkl0",
  "slug": "luces-led-calidas-10m",
  "name": "Guirnalda de luces LED cálidas 10 m",
  "description": "Cien luces LED de luz cálida con 8 modos de destello. Apta para interior y exterior.",
  "priceCents": 2299900,
  "stock": 40,
  "imageUrl": "https://placehold.co/600x600/a16207/ffffff/png?text=Guirnalda%20de%20luces%20LED%20c%C3%A1lidas%2010%20m",
  "category": "LIGHTS",
  "categoryLabel": "Luces"
}
```

| Campo | Tipo | Notas |
|---|---|---|
| `id` | string | Identificador (cuid) |
| `slug` | string | Minúsculas, números y guiones (`luces-led-calidas-10m`). Único y fijo (no cambia después de crear el producto): usalo en la URL de la página del producto |
| `name` | string | Nombre para mostrar |
| `description` | string | Texto plano (mostralo como texto, no como HTML) |
| `priceCents` | number | Precio en **centavos de peso argentino (ARS)** (entero). `2299900` = $22.999,00. Para mostrarlo: `new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(priceCents / 100)` |
| `stock` | number | Unidades disponibles (entero >= 0). `0` = agotado: mostralo, pero deshabilitá "Agregar al carrito" |
| `imageUrl` | string | URL absoluta `https` de la imagen (hoy placeholders; luego, imágenes subidas desde el panel) |
| `category` | `"TREES"` \| `"ORNAMENTS"` \| `"LIGHTS"` \| `"DECORATIONS"` \| `"GIFTS"` \| `"APPAREL"` | Valor para filtrar |
| `categoryLabel` | string | Etiqueta en español para mostrar (ver tabla) |

| `category` | `categoryLabel` |
|---|---|
| `TREES` | Árboles |
| `ORNAMENTS` | Adornos |
| `LIGHTS` | Luces |
| `DECORATIONS` | Decoración |
| `GIFTS` | Regalos |
| `APPAREL` | Indumentaria |

```ts
export type ProductCategory = 'TREES' | 'ORNAMENTS' | 'LIGHTS' | 'DECORATIONS' | 'GIFTS' | 'APPAREL';

export interface Product {
  id: string;
  slug: string;
  name: string;
  description: string;
  priceCents: number;
  stock: number;
  imageUrl: string;
  category: ProductCategory;
  categoryLabel: string;
}
```

Los productos dados de baja no aparecen en ningún endpoint público. El precio que muestra el catálogo es informativo: el total de una compra siempre lo calcula el servidor.

---

## 3. Endpoints

### GET /api/health

Comprueba que el backend responde.

- Auth: no.
- Body: no.
- Respuesta `200`:

```json
{ "status": "ok" }
```

- Errores: solo los generales (500).
- Cookie: no la toca.

### POST /api/auth/register

Crea una cuenta `CUSTOMER` y deja al usuario **logueado**.

- Auth: no (si el cliente ya tenía una sesión, se descarta y se emite una nueva).
- Body (`application/json`):

| Campo | Tipo | Reglas |
|---|---|---|
| `email` | string | Obligatorio. Se recorta y pasa a minúsculas. 1 a 254 caracteres. Formato de email válido. |
| `password` | string | Obligatorio. Mínimo 8 caracteres y máximo 72 **bytes** en UTF-8 (ojo con tildes y emojis: ocupan más de 1 byte). |

Los campos extra (`role`, `isAdmin`, etc.) se ignoran.

- Respuesta `201`:

```json
{ "user": { "id": "…", "email": "ana@example.com", "role": "CUSTOMER" } }
```

- Errores:

| Código | Mensaje | Cuándo |
|---|---|---|
| 400 | `El cuerpo debe ser un JSON con email y contraseña` | Body ausente, no es objeto o falta `Content-Type: application/json` |
| 400 | `El email es obligatorio` | Falta o está vacío |
| 400 | `El email es demasiado largo` | Más de 254 caracteres |
| 400 | `El email no es válido` | Formato incorrecto |
| 400 | `La contraseña es obligatoria` | Falta o no es string |
| 400 | `La contraseña debe tener al menos 8 caracteres` | Menos de 8 |
| 400 | `La contraseña es demasiado larga (máximo 72 bytes)` | Más de 72 bytes |
| 400 | `El cuerpo de la solicitud no es un JSON válido` | JSON mal formado |
| 403 | `Acceso denegado` | Origen no permitido |
| 409 | `Ya existe una cuenta con ese email` | Email ya registrado |
| 429 | `Demasiados intentos, esperá unos minutos y volvé a intentar` | Límite de registros por IP |

Se devuelve solo el primer error de validación.

- Cookie: `Set-Cookie: sid=…; HttpOnly; Path=/; SameSite=Lax; Secure; Max-Age=604800`.
- Notas: no hace falta llamar a login después. Solo cuentan para el límite los registros exitosos.

### POST /api/auth/login

Inicia sesión.

- Auth: no (si ya había una sesión, se descarta y se emite una nueva).
- Body:

| Campo | Tipo | Reglas |
|---|---|---|
| `email` | string | Igual que en register (recortado, minúsculas, 1 a 254, formato válido). |
| `password` | string | Obligatorio, 1 a 1024 caracteres. No se validan longitud mínima ni bytes: una contraseña incorrecta o demasiado larga da credenciales inválidas. |

- Respuesta `200`:

```json
{ "user": { "id": "…", "email": "ana@example.com", "role": "CUSTOMER" } }
```

- Errores:

| Código | Mensaje | Cuándo |
|---|---|---|
| 400 | `El cuerpo debe ser un JSON con email y contraseña` | Body ausente o sin `Content-Type: application/json` |
| 400 | `El email es obligatorio` / `El email es demasiado largo` / `El email no es válido` | Validación del email |
| 400 | `La contraseña es obligatoria` | Falta o vacía |
| 400 | `La contraseña es demasiado larga` | Más de 1024 caracteres |
| 400 | `El cuerpo de la solicitud no es un JSON válido` | JSON mal formado |
| 401 | `Email o contraseña incorrectos` | Email inexistente o contraseña errónea (mismo mensaje en ambos casos, a propósito) |
| 403 | `Acceso denegado` | Origen no permitido |
| 429 | `Demasiados intentos, esperá unos minutos y volvé a intentar` | Límites de login (ver sección 4) |

- Cookie: igual que register (`sid` nueva).
- Notas: cada usuario conserva como máximo 10 sesiones activas; al crear una más se elimina la más antigua (puede cerrarse la sesión de otro dispositivo).

### POST /api/auth/logout

Cierra la sesión.

- Auth: no se exige. No necesita body.
- Respuesta: `204` sin body, **siempre**: con sesión, sin sesión o con una cookie inválida.
- Errores: `403 Acceso denegado` (origen no permitido) y los generales.
- Cookie: se borra `sid` (`Set-Cookie` con expiración en el pasado).
- Notas: no tiene límite de intentos. Como la respuesta no tiene body, no llames a `res.json()` (el helper de la sección 5 lo contempla).

### GET /api/auth/me

Devuelve el usuario de la sesión actual. Es la forma de saber si hay alguien logueado.

- Auth: requiere cookie `sid` válida.
- Respuesta `200`:

```json
{ "user": { "id": "…", "email": "ana@example.com", "role": "CUSTOMER" } }
```

- Errores: `401 No autenticado` (sin cookie, token inválido, sesión desconocida o vencida).
- Cookie: no la toca.
- Nota: un 401 aquí es el caso normal de "no logueado", no un fallo; mostrá la pantalla de login.

### GET /api/products

Listado paginado del catálogo con búsqueda y filtros. Solo devuelve productos activos.

- Auth: no (público).
- Query params (todos opcionales; los desconocidos se ignoran; un parámetro vacío como `?category=` cuenta como ausente):

| Parámetro | Tipo | Reglas | Default |
|---|---|---|---|
| `q` | string | Búsqueda de texto en nombre y descripción. Ignora mayúsculas/minúsculas y tildes: `arbol`, `ÁRBOL` y `árbol` encuentran "Árbol", y `navideno` encuentra "navideño" (la ñ se trata como n). Se recortan los espacios; máximo 100 caracteres; sin caracteres de control. Los caracteres `%`, `_` y `\` no se buscan literalmente: se reemplazan por un espacio y después se colapsan los espacios (`papa_noel` busca `papa noel`, `100%` busca `100`). Si después de eso no queda nada (por ejemplo `q=%` o `q=_`), la respuesta es `200` sin resultados (`items: []`, `total: 0`), no el catálogo completo | sin búsqueda |
| `category` | string | Uno de `TREES`, `ORNAMENTS`, `LIGHTS`, `DECORATIONS`, `GIFTS`, `APPAREL` (exacto, en mayúsculas) | todas |
| `minPrice` | entero | Precio mínimo en **centavos**, inclusive. Solo dígitos, 0 a 100000000 | sin mínimo |
| `maxPrice` | entero | Precio máximo en **centavos**, inclusive. Solo dígitos, 0 a 100000000. Debe ser >= `minPrice` | sin máximo |
| `inStock` | `"true"` \| `"false"` | `true`: solo productos con stock > 0. `false`: sin filtro (incluye agotados) | sin filtro |
| `sort` | string | `newest` (más nuevos primero), `price_asc`, `price_desc`, `name_asc` | `newest` |
| `page` | entero | 1 a 10000 | `1` |
| `limit` | entero | Productos por página, 1 a 50 | `12` |

Los filtros se combinan (AND). Cada parámetro puede aparecer **una sola vez**.

- Respuesta `200` (`GET /api/products?q=luces&sort=price_asc`, con el seed):

```json
{
  "items": [
    {
      "id": "cmabc123def456ghi789jkl0",
      "slug": "luces-led-calidas-10m",
      "name": "Guirnalda de luces LED cálidas 10 m",
      "description": "Cien luces LED de luz cálida con 8 modos de destello. Apta para interior y exterior.",
      "priceCents": 2299900,
      "stock": 40,
      "imageUrl": "https://placehold.co/600x600/a16207/ffffff/png?text=Guirnalda%20de%20luces%20LED%20c%C3%A1lidas%2010%20m",
      "category": "LIGHTS",
      "categoryLabel": "Luces"
    },
    {
      "id": "cmabc123def456ghi789jkl1",
      "slug": "cortina-luces-led-colores",
      "name": "Cortina de luces LED de colores",
      "description": "Cortina de 3 x 2 m con luces multicolor para ventanas y paredes. Control remoto incluido.",
      "priceCents": 3999900,
      "stock": 12,
      "imageUrl": "https://placehold.co/600x600/a16207/ffffff/png?text=Cortina%20de%20luces%20LED%20de%20colores",
      "category": "LIGHTS",
      "categoryLabel": "Luces"
    }
  ],
  "page": 1,
  "limit": 12,
  "total": 2,
  "totalPages": 1
}
```

| Campo | Notas |
|---|---|
| `items` | Productos de la página pedida (ver [Objeto Product](#objeto-product)) |
| `page`, `limit` | Los valores aplicados (con defaults) |
| `total` | Cantidad total de productos que cumplen los filtros |
| `totalPages` | `Math.ceil(total / limit)`; `0` si no hay resultados |

Sin resultados (o una `page` mayor que `totalPages`) responde `200` con `"items": []`, no 404.

- Errores (`400`, se devuelve solo el primero; además `429` por el límite del catálogo, ver sección 4):

| Mensaje | Cuándo |
|---|---|
| `El parámetro q no puede repetirse` (o `category`, `minPrice`, `maxPrice`, `inStock`, `sort`, `page`, `limit`) | El parámetro aparece más de una vez (`?q=a&q=b`) |
| `La búsqueda debe tener como máximo 100 caracteres` | `q` demasiado largo |
| `La búsqueda contiene caracteres no permitidos` | `q` con caracteres de control |
| `La categoría no es válida (usá TREES, ORNAMENTS, LIGHTS, DECORATIONS, GIFTS, APPAREL)` | `category` desconocida |
| `El precio mínimo debe ser un número entero de centavos mayor o igual a 0` | `minPrice` negativo, decimal, no numérico o > 100000000 |
| `El precio máximo debe ser un número entero de centavos mayor o igual a 0` | Ídem `maxPrice` |
| `El precio mínimo no puede ser mayor que el máximo` | `minPrice > maxPrice` |
| `El filtro inStock debe ser "true" o "false"` | Otro valor |
| `El orden no es válido (usá newest, price_asc, price_desc o name_asc)` | `sort` desconocido |
| `La página debe ser un número entero entre 1 y 10000` | `page` fuera de rango o no entero |
| `El límite debe ser un número entero entre 1 y 50` | `limit` fuera de rango o no entero |

- Cookie: no la usa.
- Notas: los precios de los filtros van en centavos (si el usuario escribe "$20.000", mandá `2000000`; por ejemplo `?minPrice=2000000&maxPrice=5000000` trae productos de $20.000 a $50.000). Tiene el límite del catálogo (1200 respuestas fallidas por minuto por IP; las navegaciones normales no cuentan, ver sección 4).

### GET /api/products/categories

Lista todas las categorías con su etiqueta en español y cuántos productos activos tiene cada una. Sirve para armar el filtro de categorías.

- Auth: no (público). Sin parámetros.
- Respuesta `200` (con el seed). El orden es fijo e incluye las categorías con `count: 0`:

```json
{
  "categories": [
    { "value": "TREES", "label": "Árboles", "count": 3 },
    { "value": "ORNAMENTS", "label": "Adornos", "count": 3 },
    { "value": "LIGHTS", "label": "Luces", "count": 3 },
    { "value": "DECORATIONS", "label": "Decoración", "count": 3 },
    { "value": "GIFTS", "label": "Regalos", "count": 2 },
    { "value": "APPAREL", "label": "Indumentaria", "count": 2 }
  ]
}
```

- Errores: los generales (500) y `429 Demasiadas solicitudes, esperá un momento y volvé a intentar` (límite del catálogo, sección 4).
- Nota: `count` cuenta productos activos, incluidos los agotados.

### GET /api/products/:idOrSlug

Detalle de un producto, buscado por `id` o por `slug`. Es la página del producto: trae precio, stock e imagen.

- Auth: no (público).
- Params:

| Param | Reglas |
|---|---|
| `idOrSlug` | El `id` o el `slug` exactos del producto. Solo minúsculas, números y guiones, 1 a 100 caracteres. Cualquier otro valor responde 404 sin consultar. Se busca primero por `id` y después por `slug` (ningún slug puede tener forma de id) |

- Respuesta `200` (`GET /api/products/arbol-abeto-premium-210`, con el seed):

```json
{
  "product": {
    "id": "cmabc123def456ghi789jkl2",
    "slug": "arbol-abeto-premium-210",
    "name": "Árbol Abeto Premium 2,10 m",
    "description": "Abeto artificial de ramas densas con aspecto natural. Armado rápido en tres secciones.",
    "priceCents": 32999900,
    "stock": 0,
    "imageUrl": "https://placehold.co/600x600/166534/ffffff/png?text=%C3%81rbol%20Abeto%20Premium%202%2C10%20m",
    "category": "TREES",
    "categoryLabel": "Árboles"
  }
}
```

- Errores:

| Código | Mensaje | Cuándo |
|---|---|---|
| 404 | `Producto no encontrado` | No existe, está dado de baja o el parámetro tiene un formato inválido (mayúsculas, espacios, `/`, más de 100 caracteres...) |
| 400 | `Solicitud inválida` | La URL tiene una codificación `%` mal formada (por ejemplo `%E0%A4%A`) |
| 429 | `Demasiadas solicitudes, esperá un momento y volvé a intentar` | Límite del catálogo por IP (sección 4) |

- Cookie: no la usa.
- Nota: para URLs lindas usá el `slug` (`/productos/arbol-abeto-premium-210`) y pedí el detalle con ese mismo valor.

---

## 4. Límites de intentos (rate limits)

Los contadores viven en memoria de cada proceso del backend (se reinician al reiniciar). Los valores se pueden cambiar con variables de entorno (`RATE_LIMIT_*`, ver `.env.example`); estos son los **valores por defecto**:

| Limitador | Aplica a | Qué cuenta | Máx. | Ventana |
|---|---|---|---|---|
| Logins exitosos por IP | `POST /auth/login` | Logins con respuesta < 400, por IP | 50 | 15 min |
| Logins fallidos por IP + email | `POST /auth/login` | Respuestas >= 400 para la misma IP y el mismo email | 5 | 15 min |
| Logins fallidos por email | `POST /auth/login` | Respuestas >= 400 para ese email desde cualquier IP (solo si el body trae un email string) | 30 | 15 min |
| Registros exitosos por IP | `POST /auth/register` | Registros con respuesta < 400, por IP (los 400/409 no cuentan) | 20 | 60 min |
| Catálogo por IP | `GET /products`, `GET /products/categories`, `GET /products/:idOrSlug` (un solo contador compartido) | Solo respuestas fallidas (>= 400, por ejemplo 404 o 400), por IP; las respuestas < 400 no cuentan | 1200 (`RATE_LIMIT_CATALOG_IP_MAX`) | 1 min |

Detalles:

- Un login correcto no consume el contador de fallos, y los fallos no consumen el de éxitos.
- Los de auth devuelven `429` con `{ "error": "Demasiados intentos, esperá unos minutos y volvé a intentar" }`.
- El del catálogo devuelve `429` con `{ "error": "Demasiadas solicitudes, esperá un momento y volvé a intentar" }`. Solo cuentan las respuestas fallidas (>= 400), así que una navegación normal no lo consume, aunque muchos visitantes compartan IP. Al agotarse, todas las solicitudes al catálogo desde esa IP (también las válidas) reciben 429 hasta que termina el minuto. Solo frena escáneres.
- Las respuestas 429 llevan los headers estándar `RateLimit` y `RateLimit-Policy` (draft-8) con el tiempo restante, por si querés mostrar una cuenta regresiva.
- `/auth/logout`, `/auth/me` y `/health` no tienen limitador.

**Qué mostrar ante un 429:** el mensaje del backend tal cual, deshabilitar el botón de enviar y no reintentar automáticamente. Por ejemplo: "Demasiados intentos, esperá unos minutos y volvé a intentar".

---

## 5. Ejemplos de código TypeScript

### Helper `api`

```ts
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function api<T = void>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let res: Response;
  try {
    res = await fetch(`/api${path}`, { ...options, headers, credentials: 'include' });
  } catch {
    throw new ApiError(0, 'No pudimos conectar con el servidor. Revisá tu conexión.');
  }

  if (res.status === 204) return undefined as T;

  const data: unknown = await res.json().catch(() => undefined);

  if (!res.ok) {
    const message =
      data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error
        : 'Ocurrió un error inesperado';
    throw new ApiError(res.status, message); // el mensaje se puede mostrar directo
  }
  return data as T;
}
```

Uso: `api<...>('/auth/login', ...)` (el helper antepone `/api`).

### Register, login, logout y me

```ts
export interface User {
  id: string;
  email: string;
  role: 'CUSTOMER' | 'ADMIN';
}

export async function register(email: string, password: string): Promise<User> {
  const { user } = await api<{ user: User }>('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  return user; // ya queda logueado
}

export async function login(email: string, password: string): Promise<User> {
  const { user } = await api<{ user: User }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  return user;
}

export async function logout(): Promise<void> {
  await api('/auth/logout', { method: 'POST' }); // 204, siempre
}

export async function me(): Promise<User> {
  const { user } = await api<{ user: User }>('/auth/me');
  return user; // lanza ApiError con status 401 si no hay sesión
}
```

Manejo de errores en un formulario:

```ts
try {
  const user = await login(email, password);
  setUser(user);
} catch (err) {
  if (err instanceof ApiError) setFormError(err.message); // 400, 401, 429...
  else throw err;
}
```

Con axios: `axios.create({ baseURL: '/api', withCredentials: true })` y leé el mensaje en `err.response?.data?.error`.

### Catálogo: listado con filtros, categorías y detalle

```ts
// Product y ProductCategory: ver "Objeto Product" en la sección 2.

export interface ProductPage {
  items: Product[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface CategorySummary {
  value: ProductCategory;
  label: string;
  count: number;
}

export interface ProductFilters {
  q?: string;
  category?: ProductCategory;
  minPrice?: number; // centavos
  maxPrice?: number; // centavos
  inStock?: boolean;
  sort?: 'newest' | 'price_asc' | 'price_desc' | 'name_asc';
  page?: number;
  limit?: number;
}

export async function listProducts(filters: ProductFilters = {}): Promise<ProductPage> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    // Una sola vez cada parámetro (repetidos dan 400); vacíos se omiten.
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  const qs = params.toString();
  return api<ProductPage>(`/products${qs ? `?${qs}` : ''}`);
}

export async function listCategories(): Promise<CategorySummary[]> {
  const { categories } = await api<{ categories: CategorySummary[] }>('/products/categories');
  return categories;
}

export async function getProduct(idOrSlug: string): Promise<Product | null> {
  try {
    const { product } = await api<{ product: Product }>(`/products/${encodeURIComponent(idOrSlug)}`);
    return product;
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null; // mostrar "Producto no encontrado"
    throw err;
  }
}

const ars = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' });

export function formatPrice(priceCents: number): string {
  return ars.format(priceCents / 100); // 2299900 -> "$ 22.999,00"
}
```

Uso:

```ts
// Luces con stock, de $10,00 a $40,00, más baratas primero.
const page = await listProducts({ category: 'LIGHTS', inStock: true, minPrice: 2000000, maxPrice: 5000000, sort: 'price_asc' });
console.log(page.total, page.items.map((p) => `${p.name}: ${formatPrice(p.priceCents)}`));

// Búsqueda desde el buscador (los errores de validación se pueden mostrar tal cual).
try {
  const results = await listProducts({ q: searchText.trim(), page: 1 });
  render(results.items);
} catch (err) {
  if (err instanceof ApiError) showError(err.message);
  else throw err;
}

// Página de producto.
const product = await getProduct('arbol-abeto-premium-210');
if (!product) showNotFound();
else renderProduct(product, { soldOut: product.stock === 0 });
```

---

## 6. Flujo al iniciar la app

1. Al cargar, llamá a `me()`.
2. Si responde el usuario, guardalo en el estado de la app (memoria, no `localStorage`).
3. Si responde 401, no hay sesión: mostrá el login.
4. Tras `login` o `register` exitosos, guardá el `user` devuelto.
5. En logout, llamá a `logout()` y vaciá el estado local.

```ts
async function bootstrap(): Promise<User | null> {
  try {
    return await me();
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return null; // mostrar login
    throw err; // error de red o 500: mostrar un error general
  }
}

const user = await bootstrap();
if (user) showApp(user);
else showLogin();
```

---

## 7. Próximamente

Las funciones 4 a 10 de la consigna (carrito, cupones, checkout, pedidos, perfil, reseñas y administración) se irán documentando aquí a medida que se implementen.
