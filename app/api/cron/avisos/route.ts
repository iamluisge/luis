import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { watchBalance } from "@/lib/ai-balance";
import { offerReturned } from "@/lib/assistant";
import { daysText } from "@/lib/calendar";
import { emailAccount, hasEmail } from "@/lib/email";
import { dueText, dueVariables, greet, inactiveText, routeText, routeVariables } from "@/lib/reminders";
import { publicSite } from "@/lib/deliveries";
import { sendOrderNotices, sendPriceNotices } from "@/lib/order-notices";
import { sendProblemNotices } from "@/lib/problem-notices";
import { reminderDays, reservedDays } from "@/lib/orders";
import { getAccessToken, getSupabaseClient, isAdmin } from "@/lib/supabase-server";
import { queueWhatsApp } from "@/lib/whatsapp-queue";
import { hasWhaticket } from "@/lib/whaticket";

export const runtime = "nodejs";
export const maxDuration = 60;

type Reserved = { id: string; number: number; units: number; created_at: string; customers: { first_name: string; phone: string | null; profile_id: string | null } };
type RouteNotice = { id: string; number: number; units: number; public_token: string; phone: string; route_notified_on: string; first_name: string; profile_id: string; place: string | null; delivery_days: number[] };
type Inactive = { id: string; first_name: string; phone: string; profile_id: string };
type Alert = { id: string; variant_id: string; inventory_variants: { stock: number; inventory_products: { id: string; name: string; is_listed: boolean } }; customers: { id: string; first_name: string; profile_id: string | null } };

async function isAllowed(request: NextRequest) {
  const token = getAccessToken(request);
  if (!token) return false;
  if (process.env.CRON_SECRET && token === process.env.CRON_SECRET) return true;
  const client = getSupabaseClient(token);
  return client !== null && isAdmin(client, token).catch(() => false);
}

/** Pregunta por WhatsApp a los clientes con un apartado en una ruta de hoy si quieren recibirlo. */
async function askRoutes(client: SupabaseClient) {
  // Si la página de responder no está publicada, el enlace no serviría.
  const page = await fetch(`${publicSite()}/confirmar/prueba`, { cache: "no-store", signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!page?.ok) throw new Error("La página para responder no está publicada.");
  const { data, error } = await client.rpc("claim_route_notices", { p_channel: "whatsapp" });
  if (error) throw error;
  const notices = data as RouteNotice[];
  if (notices.length === 0) return 0;
  try {
    return await queueWhatsApp(client, notices.map((notice) => ({ kind: "route", order_id: notice.id, phone: notice.phone, name: notice.first_name, body: greet(notice.first_name, routeText(notice)), variables: routeVariables(notice) })));
  } catch (cause) {
    // No entraron en la fila: quedan para que la vendedora los avise.
    const { error: freeError } = await client.from("customer_orders").update({ route_whatsapp_on: null, route_contacted_on: null }).in("id", notices.map((notice) => notice.id));
    if (freeError) throw freeError;
    throw cause;
  }
}

const day = 86_400_000;
/** Los apartados sin abono que se eliminan en dos días o menos y no se han avisado por ese medio. */
const aboutToExpire = (client: SupabaseClient, unsent: "due_contacted_at" | "reminded_at") => client
  .from("customer_orders")
  .select("id, number, units, created_at, customers(first_name, phone, profile_id)")
  .eq("status", "reserved")
  .eq("paid", 0)
  .gt("units", 0)
  .is(unsent, null)
  .lte("created_at", new Date(Date.now() - reminderDays * day).toISOString())
  .gt("created_at", new Date(Date.now() - reservedDays * day).toISOString())
  .order("created_at")
  .limit(100)
  .returns<Reserved[]>();

/** Avisa por WhatsApp de que el pedido está próximo a vencer. Un mensaje por pedido, y nunca de noche. */
async function askDue(client: SupabaseClient) {
  const hour = Number(new Intl.DateTimeFormat("en", { hour: "numeric", hourCycle: "h23", timeZone: "America/Santo_Domingo" }).format(new Date()));
  if (hour < 8 || hour >= 20) return 0;
  const { data, error } = await aboutToExpire(client, "due_contacted_at");
  if (error) throw error;
  const reachable = data.filter((order) => order.customers.phone);
  if (reachable.length === 0) return 0;
  // Se anotan antes de escribir: si la tarea corre dos veces a la vez, cada mensaje sale una sola vez.
  const { data: claimed, error: claimError } = await client.from("customer_orders").update({ due_contacted_at: new Date().toISOString() })
    .in("id", reachable.map((order) => order.id)).eq("status", "reserved").is("due_contacted_at", null).select("id");
  if (claimError) throw claimError;
  const mine = new Set(claimed.map(({ id }) => id));
  const orders = reachable.filter((order) => mine.has(order.id));
  if (orders.length === 0) return 0;
  try {
    return await queueWhatsApp(client, orders.map((order) => {
      const { first_name: name, phone } = order.customers;
      return { kind: "due", order_id: order.id, phone: phone!, name, body: greet(name, dueText(order)), variables: dueVariables({ ...order, first_name: name }) };
    }));
  } catch (cause) {
    const { error: freeError } = await client.from("customer_orders").update({ due_contacted_at: null }).in("id", orders.map((order) => order.id));
    if (freeError) throw freeError;
    throw cause;
  }
}

/** A quienes compraron y llevan 15 días sin volver. Los que fallan quedan libres para mañana. */
async function askInactive(client: SupabaseClient) {
  const claim = async (channel: "email" | "whatsapp") => {
    const { data, error } = await client.rpc("claim_inactive_customers", { p_channel: channel });
    if (error) throw error;
    return data as Inactive[];
  };
  const free = async (column: string, ids: string[]) => {
    const { error } = await client.from("customers").update({ [column]: null }).in("id", ids);
    if (error) throw error;
  };
  let sent = 0;
  // Sale solo si administración lo encendió en "Clientes por avisar", y pocos al día: lo decide la base de datos.
  if (hasWhaticket()) {
    const customers = await claim("whatsapp");
    try {
      if (customers.length > 0) sent += await queueWhatsApp(client, customers.map(({ id, phone, first_name: name }, index) => ({ kind: "inactive", customer_id: id, phone, name, body: inactiveText(name, index), variables: [name, publicSite()] })));
    } catch (cause) {
      console.error("No se pudo poner en fila a los clientes inactivos.", cause);
      await free("inactivity_whatsapp_at", customers.map((customer) => customer.id));
    }
  }
  if (hasEmail()) {
    const day = new Date().toISOString().slice(0, 10);
    for (const customer of await claim("email")) {
      try {
        await emailAccount(client, customer.profile_id, `inactivo-${customer.id}-${day}`, "¿Cómo va todo? Te esperamos en Winkel", `${inactiveText(customer.first_name, 0)} Entre aquí: ${publicSite()}`);
        sent += 1;
      } catch (cause) {
        console.error(`No se pudo escribir al cliente inactivo ${customer.id}.`, cause);
        await free("inactivity_email_at", [customer.id]);
      }
    }
  }
  return sent;
}

// Escribe a los clientes de la web: rutas que se confirman hoy, apartados con 7 días y productos que volvieron.
// Vercel lo llama una vez al día (vercel.json); al registrar una compra se llama
// también, para avisar enseguida. Cada aviso se envía una sola vez.
export async function GET(request: NextRequest) {
  if (!await isAllowed(request)) return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return NextResponse.json({ error: "Falta configurar el envío de avisos." }, { status: 503 });
  const client = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  watchBalance();
  // Pre-facturas que no salieron al confirmar el pedido.
  await sendOrderNotices(client).catch((cause) => console.error("No se pudieron enviar las pre-facturas pendientes.", cause));
  await sendPriceNotices(client).catch((cause) => console.error("No se pudieron avisar los cambios de precio.", cause));
  await sendProblemNotices(client).catch((cause) => console.error("No se pudo avisar de los problemas reportados.", cause));
  // Antes que los correos: a quien le escribe Winky no se le manda también el correo.
  const returned = await offerReturned(client).catch((cause) => { console.error("Winky no pudo avisar de lo que volvió.", cause); return 0; });
  const inactive = await askInactive(client).catch((cause) => { console.error("No se pudo escribir a los clientes inactivos.", cause); return 0; });
  const due = hasWhaticket() ? await askDue(client).catch((cause) => { console.error("No se pudo avisar por WhatsApp de los pedidos por vencer.", cause); return 0; }) : 0;
  const asked = returned + inactive + due + (hasWhaticket() ? await askRoutes(client).catch((cause) => { console.error("No se pudo avisar de las rutas por WhatsApp.", cause); return 0; }) : 0);
  if (!hasEmail()) return asked > 0 ? NextResponse.json({ sent: asked, failed: 0 }) : NextResponse.json({ error: "Falta configurar el envío de correos." }, { status: 503 });

  const [{ data: routes, error: routesError }, { data: orders, error }, { data: alerts, error: alertsError }] = await Promise.all([
    client.rpc("claim_route_notices", { p_channel: "email" }),
    aboutToExpire(client, "reminded_at"),
    client
      .from("stock_alerts")
      .select("id, variant_id, inventory_variants!inner(stock, inventory_products!inner(id, name, is_listed)), customers(id, first_name, profile_id)")
      .not("available_at", "is", null)
      .is("emailed_at", null)
      .is("seen_at", null)
      .is("seller_id", null)
      .gt("inventory_variants.stock", 0)
      .order("available_at")
      .limit(300)
      .returns<Alert[]>(),
  ]);
  if (error || alertsError || routesError) {
    console.error("No se pudieron cargar los avisos.", error ?? alertsError ?? routesError);
    return NextResponse.json({ error: "No se pudieron cargar los avisos." }, { status: 500 });
  }

  const store = publicSite();
  const email = (profileId: string, key: string, subject: string, text: string) => emailAccount(client, profileId, key, subject, text);

  let sent = asked;
  let failed = 0;
  for (const notice of routes as RouteNotice[]) {
    const place = notice.place ? `tu zona (${notice.place})` : "tu zona";
    try {
      await email(notice.profile_id, `ruta-${notice.id}-${notice.route_notified_on}`, "Hoy preparamos los pedidos de tu zona",
        `Hola, ${notice.first_name}:\n\nHoy estamos preparando los pedidos de ${place}. Tienes ${notice.units} ${notice.units === 1 ? "artículo apartado" : "artículos apartados"} en Winkel.\n\nSi deseas recibir tu pedido en esta entrega, finalízalo hoy mismo aquí: ${store}\n\n${notice.delivery_days.length ? `En tu zona entregamos los ${daysText(notice.delivery_days)}. ` : ""}Si lo finalizas después de hoy, saldrá en la próxima ruta.\n\nGracias por comprar en Winkel.`);
      sent += 1;
    } catch (cause) {
      failed += 1;
      console.error(`No se pudo avisar de la ruta al apartado ${notice.id}.`, cause);
      // Queda libre para el próximo intento de hoy.
      await client.from("customer_orders").update({ route_notified_on: null }).eq("id", notice.id);
    }
  }
  for (const order of orders) {
    try {
      if (!order.customers.profile_id) continue;
      await email(order.customers.profile_id, `apartado-${order.id}`, `Su pedido N.º ${order.number} en Winkel está próximo a vencer`,
        `${greet(order.customers.first_name, dueText(order).replace("en la página o respondiendo a este mensaje, y", `en ${store} o escribiéndonos por WhatsApp, y`))}\n\nGracias por preferirnos.\nWinkel`);
      const { error: markError } = await client.from("customer_orders").update({ reminded_at: new Date().toISOString() }).eq("id", order.id);
      if (markError) throw markError;
      sent += 1;
    } catch (cause) {
      failed += 1;
      console.error(`No se pudo avisar del apartado ${order.id}.`, cause);
    }
  }

  // Un correo por cliente y producto, aunque hayan vuelto varios colores o tallas.
  // Un diseño de una temporada apagada no sale en la web: avisarle lo llevaría a algo que no está. Sin 20270101080000_design_seasons.sql no hay ninguno.
  const { data: off } = await client.from("inventory_variants").select("id").eq("web_off", true).limit(1000);
  const hiddenDesigns = new Set(off?.map((variant) => variant.id));
  const groups = new Map<string, Alert[]>();
  for (const alert of alerts) {
    if (!alert.customers.profile_id || !alert.inventory_variants.inventory_products.is_listed || hiddenDesigns.has(alert.variant_id)) continue;
    const key = `${alert.customers.id}:${alert.inventory_variants.inventory_products.id}`;
    groups.set(key, [...groups.get(key) ?? [], alert]);
  }
  for (const group of groups.values()) {
    const [{ id, customers: customer, inventory_variants: { inventory_products: product } }] = group;
    try {
      await email(customer.profile_id!, `disponible-${id}`, `${product.name} ya está disponible en Winkel`,
        `Hola, ${customer.first_name}:\n\n${product.name} volvió a estar disponible. Cómpralo aquí antes de que se agote:\n${store}/?producto=${product.id}\n\nWinkel`);
      const { error: markError } = await client.from("stock_alerts").update({ emailed_at: new Date().toISOString() }).in("id", group.map((alert) => alert.id));
      if (markError) throw markError;
      sent += 1;
    } catch (cause) {
      failed += 1;
      console.error(`No se pudo enviar el aviso de disponibilidad ${id}.`, cause);
    }
  }
  return NextResponse.json({ sent, failed }, { status: failed ? 500 : 200 });
}
