# christmas-ecommerce-backend

Backend de una tienda online de artículos navideños, hecho para una hackatón.

## Stack

- Node.js + Express + TypeScript.
- Base de datos: PostgreSQL con Prisma (`prisma/schema.prisma`).
- Tests con Vitest + Supertest en `tests/` (unitarios y de endpoints), ejecutados con `npm test`.
- Comandos: `npm run dev`, `npm test`, `npm run typecheck`.
- Despliegue: backend en Render (`render.yaml`) y base de datos en Supabase. Supabase expone el esquema `public` por su Data API: **cada tabla nueva lleva `ENABLE ROW LEVEL SECURITY` en su migración**.
- Pasarela de pago en sandbox: **Mercado Pago Checkout Pro** (sandbox, API REST con `fetch` nativo, sin SDK; `src/services/payment-gateway.ts`). Variables: `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET`, `MP_NOTIFICATION_URL`, `FRONTEND_URL`.
- Confirmación del pago: una orden pasa a `PAID` solo en `confirmPayment` (`src/services/order.service.ts`), con el pago leído de la API de Mercado Pago por el servidor: vía el webhook `POST /payments/webhook` (firma `x-signature` verificada y luego consulta del pago por id) o vía `POST /orders/:id/refresh-payment` del dueño (busca el pago aprobado por `external_reference`). Nunca por datos del cliente.

## Reglas

- Código, nombres y commits en inglés; mensajes para el usuario en español.
- Dinero siempre en **centavos (enteros)**, nunca en floats. La moneda es pesos argentinos (ARS).
- Todo precio, total y descuento se calcula **en el servidor**. Nunca se confía en precios, totales ni roles enviados por el cliente.
- Las contraseñas se guardan hasheadas (bcrypt o argon2), nunca en texto plano ni en respuestas o logs.
- Los secretos van en `.env` (que no se commitea); `.env.example` documenta las variables.
- Estructura: `src/routes` → `src/controllers` → `src/services` → acceso a datos. Validar entradas en el borde (rutas/controladores).

## Despliegue

- Frontend y backend van en hosts distintos, pero el frontend (Vercel o Netlify) hace un rewrite de `/api/*` hacia el backend. Para el navegador es el mismo sitio, así que la cookie de sesión es first-party.
- El frontend llama siempre a rutas relativas `/api/...` (por ejemplo `/api/auth/login`), nunca directo al dominio del backend.
- Sesión: cookie `httpOnly` `sid` con token opaco (en base solo se guarda su SHA-256). En producción: `NODE_ENV=production`, `COOKIE_SAMESITE=lax`, `COOKIE_SECURE=true`.
- No usar `COOKIE_SAMESITE=none`: Safari, Brave y Firefox estricto bloquean las cookies de terceros.
- `CORS_ORIGIN`: el dominio del frontend. El navegador manda ese `Origin` y la protección CSRF también lo usa.
- `TRUST_PROXY`: obligatorio en producción. Es el número de proxies entre el cliente y el backend: con el rewrite del frontend + el proxy de la plataforma del backend el valor típico es `2`; sin rewrite (solo la plataforma), `1`. Hay que verificarlo en la plataforma elegida (mirar `req.ip` una vez desplegado). Un valor de menos hace que todos los clientes compartan la IP del proxy del frontend (un escáner limita a todos); uno de más permite falsificar la IP con `X-Forwarded-For`. Nunca `true`. En `render.yaml` está como `sync: false`: hay que cargarlo en el panel de Render antes del primer deploy (sin él la app no arranca en producción).
- Los dominios de preview de Vercel/Netlify tienen otro origen y reciben 403 por la protección CSRF: al mentor hay que darle el dominio de producción (o agregar el de preview a `CORS_ORIGIN`).
- El build de Render (`render.yaml`) aplica las migraciones (`prisma:deploy`) y después corre el seed idempotente (`db:seed`, con `DIRECT_URL`). El seed solo crea los slugs que faltan y nunca modifica productos existentes: no pisa ediciones del admin porque el slug no se puede cambiar después de crear el producto, y no reactiva ni recrea productos dados de baja con `isActive=false`. Por eso el borrado desde el panel debe ser lógico (`isActive=false`), nunca un `DELETE`: un producto del seed borrado de verdad volvería a aparecer en el próximo deploy.
- La lista completa de variables está en `.env.example`.

## Requisitos obligatorios (consigna)

Un mentor recorre cada función contra su criterio de aceptación. **Cada una que falle resta 5 puntos; con más de 2 faltantes no se puede subir al podio.** Todo lo que esté online se escanea: un extra mal hecho suma hallazgos de seguridad. Prioridad: que las 10 funcionen y sean seguras antes que cualquier extra.

1. **Registro, login y logout**: crear cuenta con email y contraseña, iniciar sesión, cerrar sesión y volver a ingresar.
2. **Catálogo con búsqueda o filtro**: al menos 10 productos (seed) y una búsqueda o filtro que devuelva resultados.
3. **Detalle de producto**: cada producto expone precio, stock e imagen.
4. **Carrito**: agregar productos, cambiar cantidades y quitar ítems, con el total calculado en el servidor.
5. **Cupón de descuento**: un código válido aplica el descuento y uno inválido se rechaza.
6. **Checkout con pago en sandbox**: compra completa con la pasarela; la orden pasa a "pagada" **solo** con confirmación del lado del servidor (webhook verificado o consulta a la pasarela), nunca porque el cliente lo diga.
7. **Mis pedidos**: cada cliente ve solo sus propios pedidos.
8. **Perfil con dirección de envío**: el cliente edita su dirección y la ve reflejada en el pedido.
9. **Reseñas de productos**: un cliente logueado publica texto libre visible para otros usuarios.
10. **Panel de administración**: un admin da de alta, edita y borra productos (con imagen), cambia precios y ve todos los pedidos; un cliente no puede entrar.
