# Plantillas de WhatsApp de Winkel

Solo hacen falta si Winkel cambia a la conexión oficial de WhatsApp. Con la conexión por código QR no se usan.

Se crean en WhaTicket con la conexión oficial, en idioma español. Meta las revisa antes de permitir su uso.
Copia cada texto tal cual, con los números entre llaves. Meta pide un ejemplo para cada número: están debajo de cada texto.
Cuando estén aprobadas, el identificador de cada una se pone en Vercel, en la variable indicada.

## 1. Pedir la ubicación
- Nombre: winkel_ubicacion
- Categoría: Utilidad
- Variable en Vercel: WHATICKET_TEMPLATE_LOCATION

Hola, {{1}}. Somos Winkel. Tu pedido número {{2}} sale para entrega {{3}}. Toca este enlace y envíanos la ubicación donde lo vas a recibir: {{4}} Así llegamos más rápido.

Ejemplos: 1 = María, 2 = 125, 3 = mañana, 4 = https://www.winkel.com.do/ubicacion/ejemplo

## 2. Prefactura y cambios del pedido
- Nombre: winkel_pedido
- Categoría: Utilidad
- Variable en Vercel: WHATICKET_TEMPLATE_ORDER

Hola, {{1}}. Te escribimos de Winkel sobre tu compra. {{2}} Aquí puedes ver tu prefactura con todos los artículos y el total: {{3}} Gracias por comprar en Winkel.

Ejemplos: 1 = María, 2 = Confirmamos tu pedido N.º 125 por RD$4,150.00., 3 = https://www.winkel.com.do/prefactura/ejemplo

## 3. Apartado por vencer
- Nombre: winkel_apartado_por_vencer
- Categoría: Utilidad
- Variable en Vercel: WHATICKET_TEMPLATE_DUE

Hola, {{1}}. Le escribimos de Winkel porque su pedido número {{2}}, de {{3}}, está próximo a vencer: se elimina el {{4}}. Si lo va a recibir, por favor finalícelo; si desea agregar algo más, está a tiempo; y si ya no lo desea, por favor anúlelo. Puede responder a este mensaje y le ayudamos.

Ejemplos: 1 = María, 2 = 125, 3 = 6 artículos, 4 = domingo, 27 de diciembre

## 4. Hoy se prepara la ruta
- Nombre: winkel_ruta_de_hoy
- Categoría: Utilidad
- Variable en Vercel: WHATICKET_TEMPLATE_ROUTE

Hola, {{1}}. Hoy estamos preparando los pedidos de tu zona en Winkel. ¿Deseas recibir tu apartado número {{2}}, de {{3}}, en esta entrega? Responde hoy en este enlace: {{4}} Ahí mismo puedes decirnos si quieres agregar algo más.

Ejemplos: 1 = María, 2 = 125, 3 = 6 artículos, 4 = https://www.winkel.com.do/confirmar/ejemplo

## 5. Mayorista sin comprar
- Nombre: winkel_te_esperamos
- Categoría: Marketing
- Variable en Vercel: WHATICKET_TEMPLATE_INACTIVE

Hola, {{1}}. Hace unos días que no pasas por Winkel y queremos saber si todo va bien. Tenemos mercancía disponible con tus precios de mayorista. Mira lo que hay en {{2}} o responde a este mensaje y te ayudamos con tu próximo pedido.

Ejemplos: 1 = María, 2 = https://www.winkel.com.do

## 6. Problema reportado en la página (opcional, llega a administración)
- Nombre: winkel_problema
- Categoría: Utilidad
- Variable en Vercel: WHATICKET_TEMPLATE_PROBLEM

Hola, {{1}}. Un cliente reportó el problema número {{2}} en la página de Winkel. Lo que escribió: {{3}} Lo reportó: {{4}}. Mira las fotos y videos aquí: {{5}} Es un aviso automático del sistema.

Ejemplos: 1 = Administración, 2 = 1, 3 = No puedo agregar un producto al carrito., 4 = María, 5 = https://www.winkel.com.do/admin/problemas

## 7. Cambió un precio en su apartado
- Nombre: winkel_cambio_de_precio
- Categoría: Utilidad
- Variable en Vercel: WHATICKET_TEMPLATE_PRICE

Hola, {{1}}. Te escribimos de Winkel sobre tu apartado. {{2}} Si tienes alguna duda, responde a este mensaje.

Ejemplos: 1 = María, 2 = Cambió el precio de un artículo que tienes en tu apartado N.º 125: Termo grande: antes RD$900.00, ahora RD$950.00. El total ahora es RD$2,150.00.

## 8. Avisos del sistema (solo para el dueño)
- Nombre: winkel_aviso_del_sistema
- Categoría: Utilidad
- Variable en Vercel: WHATICKET_TEMPLATE_SYSTEM

Hola, {{1}}. Aviso del sistema de Winkel: {{2}} Es un aviso automático del sistema.

Ejemplos: 1 = Administración, 2 = Ya van 80 de los 100 correos que se pueden enviar hoy.
