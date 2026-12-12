# christmas-ecommerce-backend

Backend de una tienda online de artículos navideños, hecho para una hackatón.

## Stack

- Node.js + Express + TypeScript.
- Base de datos: PostgreSQL con Prisma (`prisma/schema.prisma`).
- Tests con Vitest + Supertest en `tests/` (unitarios y de endpoints), ejecutados con `npm test`.
- Comandos: `npm run dev`, `npm test`, `npm run typecheck`.
- Pasarela de pago en sandbox: **por definir**. Cuando se elija, anotarla aquí.

## Reglas

- Código, nombres y commits en inglés; mensajes para el usuario en español.
- Dinero siempre en **centavos (enteros)**, nunca en floats.
- Todo precio, total y descuento se calcula **en el servidor**. Nunca se confía en precios, totales ni roles enviados por el cliente.
- Las contraseñas se guardan hasheadas (bcrypt o argon2), nunca en texto plano ni en respuestas o logs.
- Los secretos van en `.env` (que no se commitea); `.env.example` documenta las variables.
- Estructura: `src/routes` → `src/controllers` → `src/services` → acceso a datos. Validar entradas en el borde (rutas/controladores).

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
