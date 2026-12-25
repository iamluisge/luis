# Winkel

Tienda en Next.js para Winkel, con catálogo, carrito y cuentas de cliente,
vendedora y administradora usando Supabase Auth y PostgreSQL.

## Requisitos

- Node.js 20.9 o superior
- npm

## Desarrollo local

```powershell
npm install
Copy-Item .env.example .env.local
npm run dev
```

Abre <http://localhost:3000>.

## Búsqueda por foto

La búsqueda visual necesita una clave de API de OpenAI. Añade `OPENAI_API_KEY`
a `.env.local` y reinicia el servidor:

```dotenv
OPENAI_API_KEY=tu_clave_de_api
```

Mantén esta clave solo en el servidor: no uses el prefijo `NEXT_PUBLIC_` ni la
compartas en el navegador o en el código. En producción, configura la misma
variable en el panel de variables de entorno del proveedor de hosting. Sin la
clave, el endpoint responde que la búsqueda por foto no está configurada.

## Recibir pedidos

El cierre de pedido se hace por WhatsApp. Añade a `.env.local` el número del
negocio con código de país, solo dígitos y sin `+`, espacios ni guiones:

```dotenv
NEXT_PUBLIC_WHATSAPP_NUMBER=18095551234
```

Reinicia el servidor después de cambiar la variable. El cliente revisa el pedido
y la dirección antes de abrir WhatsApp; no hay cobro en línea ni confirmación
automática de pedidos en esta versión.

## Antes de publicar

- Sustituye los productos, descripciones y precios de ejemplo en
  `app/data/products.ts` por el inventario real.
- Configura el WhatsApp comercial y define zonas, costos de entrega, cambios,
  devoluciones y condiciones de compra.
- Para aceptar tarjetas o guardar pedidos de forma centralizada, integra un
  proveedor de pagos y un backend con base de datos; todavía no están incluidos.
- Despliega la aplicación en un proveedor compatible con Next.js y configura
  allí `NEXT_PUBLIC_WHATSAPP_NUMBER`.
- En el panel del proveedor de hosting agrega `winkel.com.do` y configura los
  registros DNS que este indique en el panel donde administras el dominio.

La carpeta del proyecto no contiene credenciales. No compartas datos de pago ni
los guardes en el código fuente.

## Configurar cuentas con Supabase

1. Crea un proyecto Supabase y copia su Project URL, publishable key (o anon
   key) y service_role key a `.env.local` usando los nombres de `.env.example`.
   **La `SUPABASE_SERVICE_ROLE_KEY` es privada y nunca debe tener el prefijo
   `NEXT_PUBLIC_` ni compartirse en el navegador.**
2. En Supabase, abre **SQL Editor** y ejecuta
   `supabase/migrations/20261224010000_profiles.sql`.
3. Ejecuta en el mismo SQL Editor, en este orden:
   `supabase/migrations/20261224020000_inventory.sql` y después
   `supabase/migrations/20261225010000_product_cost_and_variant_photos.sql`.
   La segunda migración agrega costo privado, fotos por color y opciones de
   diseño/talla; crea también el bucket de fotos y sus permisos.
4. En **Authentication → URL Configuration**, configura el Site URL de la
   tienda y permite `http://localhost:3000/**`,
   `http://127.0.0.1:3000/**` y el dominio de producción como Redirect URLs.
5. En **Authentication → Providers → Email**, exige confirmación de correo y
   configura la expiración del enlace/OTP a **3600 segundos (1 hora)**.
   Supabase aplica ese plazo a sus enlaces de autenticación por correo (incluidos
   recuperación e invitaciones). Configura SMTP propio para que los mensajes
   lleguen a tus clientes.
6. Ejecuta `supabase/cleanup_unverified.sql` en SQL Editor. Activa `pg_cron` si
   Supabase lo solicita. La tarea elimina cada minuto registros de clientes
   que aún no verificaron su correo y superaron una hora. Si un enlace vence,
   solicita otro desde **Reenviar verificación** en el panel de cuenta.
7. Crea la cuenta que usarás como administradora desde **Crear cuenta de
   cliente**, verifica el correo y, en SQL Editor, asígnale el rol
   `admin` reemplazando el correo en esta consulta. Hasta completar estos
   pasos, ese correo no tendrá una cuenta administrativa ni podrá iniciar
   sesión con una contraseña que no haya creado:

   ```sql
   update public.profiles
   set role = 'admin'
   where id = (
     select id from auth.users where email = lower('tu-correo@ejemplo.com')
   );
   ```

8. Completa `NEXT_PUBLIC_SITE_URL`, reinicia el servidor y usa **Ingresa o crea
   una cuenta**. La administradora verá la opción para invitar vendedoras; ellas
   reciben una invitación por correo y los clientes se registran desde el mismo
   panel. Los teléfonos se guardan normalizados y no se pueden repetir.

El costo solo se devuelve al panel administrativo; nunca se publica en el
catálogo. El precio de venta y los precios por mayor deben ser iguales o mayores
que el costo. Las fotos se cargan en Supabase Storage y se asocian al color, por
lo que se comparten entre las tallas de una misma variante.

Al registrar un producto, escribe colores, diseños y tallas separados por
comas. Se generará una combinación con sus existencias para cada opción. Elige
varias fotos en el recuadro de cada color; al publicar, cada color debe tener al
menos una foto. En la tienda, los clientes pueden seleccionar color, diseño y
talla; el carrito conserva cada combinación por separado.

La cuenta no permite iniciar sesión antes de verificar el correo. Si el enlace
vence, usa **Reenviar verificación**; si el registro pendiente ya fue eliminado,
puedes crear la cuenta de nuevo. La recuperación de contraseña envía un enlace
al correo registrado.

Todos los roles inician sesión desde el mismo panel y pueden comprar en la
tienda. Las opciones de inventario e invitación de vendedoras solo aparecen en
una cuenta con rol `admin`. Si no puedes iniciar sesión, verifica el correo y
usa **Olvidé mi contraseña** si no recuerdas la clave. Para habilitar el acceso
administrativo, primero crea y verifica la cuenta y luego asígnale el rol
`admin` con la consulta SQL anterior.
