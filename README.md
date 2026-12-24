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
3. En **Authentication → URL Configuration**, configura el Site URL de la
   tienda y permite `http://localhost:3000/**` y el dominio de producción como
   Redirect URLs.
4. En **Authentication → Providers → Email**, exige confirmación de correo y
   configura la expiración del enlace/OTP a **300 segundos (5 minutos)**.
   Supabase aplica ese plazo a sus enlaces de autenticación por correo (incluidos
   recuperación e invitaciones). Configura SMTP propio para que los mensajes
   lleguen a tus clientes.
5. Ejecuta `supabase/cleanup_unverified.sql` en SQL Editor. Activa `pg_cron` si
   Supabase lo solicita. La tarea elimina cada minuto registros de clientes
   que aún no verificaron su correo y superaron los cinco minutos.
6. Crea tu propia cuenta de cliente, verifica el correo y, en SQL Editor,
   conviértela en administradora reemplazando el correo:

   ```sql
   update public.profiles
   set role = 'admin'
   where id = (
     select id from auth.users where email = lower('tu-correo@ejemplo.com')
   );
   ```

7. Completa `NEXT_PUBLIC_SITE_URL`, reinicia el servidor y usa **Ingresa o crea
   una cuenta**. La administradora verá la opción para invitar vendedoras; ellas
   reciben una invitación por correo y los clientes se registran desde el mismo
   panel. Los teléfonos se guardan normalizados y no se pueden repetir.

La cuenta no permite iniciar sesión antes de verificar el correo. Si el enlace
vence, el registro pendiente se elimina al siguiente ciclo de limpieza y el
cliente puede registrarse otra vez. La recuperación de contraseña envía un
enlace al correo registrado.
