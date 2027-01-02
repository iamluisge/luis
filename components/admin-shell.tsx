"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import ConfirmDialog from "@/components/confirm-dialog";
import Greeting from "@/components/greeting";
import { PanelLanguage, PanelTranslation } from "@/components/panel-language";
import NewYear from "@/components/new-year";
import NoticeToast from "@/components/notice-toast";
import StaffAccount from "@/components/staff-account";
import IdleWatch from "@/components/idle-watch";
import RemoteClock, { type RemoteToday } from "@/components/remote-clock";
import WhatsappGate from "@/components/staff-whatsapp";
import StaffWinky, { type StaffPending } from "@/components/staff-winky";
import { useLive } from "@/components/use-live";
import { reportBackground } from "@/lib/background-error";
import { loadReminders, type Reminders } from "@/lib/load-reminders";
import CreditAlerts, { type CreditMessage } from "@/components/credit-alerts";
import { isCreditAlert, messageKind } from "@/lib/news-looks";
import { playNotice, prepareNotice } from "@/lib/notice-sound";
import { loadNews } from "@/lib/staff-news";
import { closeSession, getSupabaseBrowserClient, signOutOfDevice } from "@/lib/supabase-browser";
import { isStaffRole, markStaffDevice, type StaffRole } from "@/lib/staff";

type Staff = { id: string; name: string; role: StaffRole; isOwner: boolean };
type Status = "loading" | "ready" | "forbidden" | "unavailable";
type MenuLink = { label: string; href: string; /** Otras palabras con las que alguien lo buscaría. */ words: string; roles?: StaffRole[]; owner?: boolean };
type MenuItem = { label: string; icon: string; href?: string; links?: MenuLink[]; roles?: StaffRole[]; notAdmin?: boolean };

// "roles" indica quién lo ve además de la administración; una sección sale si se ve alguno de sus enlaces.
// Una sección con un solo enlace para ese puesto sale como el enlace mismo: no hay que abrir nada.
const menu: MenuItem[] = [
  { label: "Dashboard", icon: "M4 18a9 9 0 1 1 16 0ZM12 14l4-5", href: "/admin", roles: ["packer", "seller", "delivery"] },
  { label: "En vivo", icon: "M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM8 16a6 6 0 0 1 0-8M16 8a6 6 0 0 1 0 8M5 19a10 10 0 0 1 0-14M19 5a10 10 0 0 1 0 14", href: "/admin/en-vivo" },
  { label: "Recibir pedidos", icon: "M4 6v12M7 6v12M10 6v12M13 6v12M16 6v12M20 6v12", href: "/admin/despacho", roles: ["delivery"], notAdmin: true },
  { label: "Mis entregas", icon: "M3 7h11v9H3ZM14 10h4l3 3v3h-7M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z", href: "/admin/entregas", roles: ["delivery"], notAdmin: true },
  { label: "Ruta del día", icon: "M6 21a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM18 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM8 19h7a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h7", href: "/admin/ruta", roles: ["delivery"], notAdmin: true },
  { label: "Mi cuadre", icon: "M3 7h18v12H3ZM12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 10h.01M18 16h.01", href: "/admin/cuadres", roles: ["delivery"], notAdmin: true },
  { label: "Novedades", icon: "M6 16V11a6 6 0 1 1 12 0v5l2 2H4ZM10 21h4", href: "/admin/novedades", roles: ["seller", "packer", "delivery"] },
  { label: "Ventas", icon: "M3 6h18v12H3ZM7 10h.01M11 10h.01M15 10h.01M8 14h8", links: [
    { label: "Pedidos", href: "/admin/pedidos", words: "facturas facturacion confirmados recolectando empacado anular cancelar pre-factura", roles: ["seller", "packer"] },
    { label: "Nuevo pedido", href: "/admin/pedidos/nuevo", words: "vender venta factura apartado carrito", roles: ["seller"] },
    { label: "Cambios y devoluciones", href: "/admin/devoluciones", words: "devolver garantia", roles: ["seller"] },
    { label: "Ofertas", href: "/admin/ofertas", words: "descuento rebaja promocion" },
  ] },
  { label: "Clientes", icon: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21c0-4 3-6 8-6s8 2 8 6", links: [
    { label: "Clientes", href: "/admin/clientes", words: "codigo telefono registrar mantenimiento", roles: ["seller"] },
    { label: "Enviar catálogo", href: "/admin/catalogo", words: "whatsapp mercancia disponible enlace link fotos mandar", roles: ["seller"] },
    { label: "Clientes por avisar", href: "/admin/avisos", words: "whatsapp mensajes rutas de hoy apartados por vencer", roles: ["seller"] },
    { label: "Clientes esperando", href: "/admin/esperando", words: "whatsapp responder conversaciones", roles: ["seller"] },
    { label: "Winky puntos y cupones", href: "/admin/puntos", words: "descuento premios" },
    { label: "Opiniones de clientes", href: "/admin/opiniones", words: "comentarios estrellas", roles: ["seller"] },
  ] },
  { label: "Entregas", icon: "M3 7h11v9H3ZM14 10h4l3 3v3h-7M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z", links: [
    { label: "Asignar pedidos al delivery", href: "/admin/despacho", words: "mensajero repartir" },
    { label: "Ruta del delivery", href: "/admin/ruta", words: "mapa orden de entrega" },
    { label: "Cuadres de delivery", href: "/admin/cuadres", words: "caja efectivo dinero revocar factura recibido en la tienda" },
    { label: "Rutas", href: "/admin/rutas", words: "zonas provincias dias envio mantenimiento" },
    { label: "Mercancía faltante", href: "/admin/faltante", words: "almacen grupos whatsapp suplidores pedir empacar", roles: ["packer"] },
    { label: "Reimprimir hojas", href: "/admin/hojas", words: "embalaje paquetes imprimir", roles: ["packer"] },
  ] },
  { label: "Mercancía", icon: "M12 3l8 4.5v9L12 21l-8-4.5v-9ZM4 7.5l8 4.5 8-4.5M12 12v9", links: [
    { label: "Productos", href: "/admin/productos", words: "inventario registrar articulo fotos tallas colores" },
    { label: "Existencias", href: "/admin/existencias", words: "inventario cantidad agotado stock", roles: ["seller"] },
    { label: "Ajustes de inventario", href: "/admin/ajustes", words: "corregir cantidad existencia conteo danado perdido" },
    { label: "Buscar por foto", href: "/admin/buscar", words: "imagen camara producto", roles: ["seller"] },
    { label: "Lista de precios", href: "/admin/precios", words: "mayorista detalle costo" },
    { label: "Publicación", href: "/admin/publicacion", words: "publicar grupo whatsapp nueva coleccion promocion" },
    { label: "Códigos de barra", href: "/admin/codigos", words: "etiquetas imprimir" },
    { label: "Registrar compra", href: "/admin/compras", words: "mercancia llego factura suplidor" },
    { label: "Historial de compras", href: "/admin/compras/historial", words: "anular compra" },
    { label: "Suplidores", href: "/admin/suplidores", words: "proveedores mantenimiento" },
  ] },
  { label: "Dinero", icon: "M5 21V3h14v18M3 21h18M9 7h.01M15 7h.01M9 11h.01M15 11h.01M10 21v-5h4v5", links: [
    { label: "Pagos y depósitos", href: "/admin/pagos", words: "transferencias comprobantes confirmar saldo" },
    { label: "Gastos y ganancias", href: "/admin/gastos", words: "finanzas contabilidad" },
    { label: "Reportes", href: "/admin/reportes", words: "ventas estadisticas mas vendidos" },
    { label: "Comisión por ventas", href: "/admin/comisiones", words: "porcentaje comisiones vendedoras" },
    { label: "Cuentas bancarias", href: "/admin/cuentas", words: "banco finanzas" },
  ] },
  { label: "Personal", icon: "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3 20c0-4 2-6 6-6s6 2 6 6M16 5a3 3 0 0 1 0 6M18 14c2 1 3 3 3 6", links: [
    { label: "Empleados", href: "/admin/empleados", words: "usuarios puesto contrasena rostro mantenimiento" },
    { label: "Asistencia", href: "/admin/asistencia", words: "horario entrada salida justificaciones pausar winky fuera de la computadora", roles: ["seller", "packer"] },
    { label: "Pagos de nómina", href: "/admin/nomina", words: "sueldo salario quincena" },
  ] },
  { label: "Configuración", icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.2 2.2M16.2 16.2l2.2 2.2M5.6 18.4l2.2-2.2M16.2 7.8l2.2-2.2", links: [
    { label: "Winky (WhatsApp)", href: "/admin/asistente", words: "asistente robot", roles: ["seller"], owner: true },
    { label: "Animaciones de Winky", href: "/admin/winky", words: "voz llegada", owner: true },
    { label: "Código máster", href: "/admin/codigo-master", words: "clave permiso", owner: true },
    { label: "Config. impresora", href: "/admin/impresora", words: "papel imprimir etiquetas" },
    { label: "Problemas reportados", href: "/admin/problemas", words: "ayuda errores quejas", owner: true },
  ] },
];

const pageIcon = (path: string) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='#fff' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'><path d='${path}'/></svg>`)}")`;

// La ventana de avisos sale al entrar: una vez por sesión del navegador y otra si cambia el día.
const welcomeKey = "winkel-avisos-vistos";
const storeDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santo_Domingo" }).format(new Date());

/** Quién entró, para dibujar el panel al momento al recargar. Lo que se puede ver o hacer lo decide siempre la base de datos. */
const staffKey = (id: string) => `winkel-panel-${id}`;
function savedStaff(id: string): Staff | null {
  try { return JSON.parse(window.sessionStorage.getItem(staffKey(id)) ?? "null") as Staff | null; } catch { return null; }
}

const StaffContext = createContext<Staff | null>(null);

export function useStaff() {
  const staff = useContext(StaffContext);
  if (!staff) throw new Error("useStaff solo funciona dentro del sistema interno.");
  return staff;
}

function Logo() {
  return <Image className="staff-logo" src="/winkel-logo-blanco.svg" alt="Winkel" width={680} height={220} priority />;
}

function Icon({ path }: { path: string }) {
  return <svg className="staff-icon" viewBox="0 0 24 24" aria-hidden="true"><path d={path} /></svg>;
}

function InstallNotice({ isAdmin, file }: { isAdmin: boolean; file: string }) {
  if (!isAdmin) return <section className="staff-card"><h2>Panel en preparación</h2><p>La administración está terminando de configurarlo. Vuelve a entrar más tarde.</p></section>;
  const project = process.env.NEXT_PUBLIC_SUPABASE_URL?.match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1] ?? "_";
  return (
    <section className="staff-card">
      <h2>Falta un paso: preparar la base de datos</h2>
      <ol>
        <li>Abre el archivo <strong>{file}</strong> del proyecto y copia todo su contenido.</li>
        <li>Pégalo en el editor SQL de Supabase y pulsa <strong>Run</strong> una sola vez.</li>
        <li>Vuelve aquí y pulsa <strong>Comprobar</strong>.</li>
      </ol>
      <div className="staff-form-buttons">
        <a className="staff-button" href={`https://supabase.com/dashboard/project/${project}/sql/new`} target="_blank" rel="noreferrer">Abrir Supabase</a>
        <button className="staff-button is-light" type="button" onClick={() => window.location.reload()}>Comprobar</button>
      </div>
    </section>
  );
}

function normalize(text: string) {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es");
}

/** Al cambiar de pantalla no se vuelve a contar lo que se contó hace un momento: esas consultas atrasaban a la pantalla nueva. */
const freshMs = 20_000;

/** Suena una vez cuando entran pedidos confirmados, sean uno o diez. Lo ya sonado se guarda: no se repite al recargar ni en otra pestaña. */
function ringFor(staffId: string, orders: string[]) {
  const key = `winkel-pedidos-sonaron-${staffId}`;
  const rung = (window.localStorage.getItem(key) ?? "").split(",");
  if (orders.every((order) => rung.includes(order)) || playNotice()) window.localStorage.setItem(key, orders.join());
}

export default function AdminShell({ children }: { children: ReactNode }) {
  const supabase = getSupabaseBrowserClient();
  const pathname = usePathname();
  const router = useRouter();
  const [status, setStatus] = useState<Status>("loading");
  const [staff, setStaff] = useState<Staff | null>(null);
  const [email, setEmail] = useState("");
  const [missingFile, setMissingFile] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [pendingOrders, setPendingOrders] = useState(0);
  const [dueOrders, setDueOrders] = useState(0);
  const [news, setNews] = useState(0);
  /** Los pedidos confirmados suman en el menú, pero no en el aviso de arriba: solo suenan. */
  const [quiet, setQuiet] = useState(0);
  const [credits, setCredits] = useState<CreditMessage[]>([]);
  const [pending, setPending] = useState<StaffPending | null>(null);
  /** Winky le está preguntando por qué no trabaja: lo demás espera. */
  const [questioned, setQuestioned] = useState(false);
  /** Se le está pidiendo su WhatsApp. */
  const [askingPhone, setAskingPhone] = useState(false);
  const [remoteToday, setRemoteToday] = useState<RemoteToday | null>(null);
  const [paymentsToReview, setPaymentsToReview] = useState(0);
  const [transfersToReview, setTransfersToReview] = useState(0);
  const [undelivered, setUndelivered] = useState(0);
  const [reminders, setReminders] = useState<Reminders | null>(null);
  const [welcomed, setWelcomed] = useState(true);
  const [menuSearch, setMenuSearch] = useState("");
  const countedAt = useRef(0);
  const newsAt = useRef(0);
  const countAgain = useRef<(() => void) | null>(null);
  const newsAgain = useRef<(() => void) | null>(null);
  /** La sección abierta: una sola a la vez. Vacía, ninguna; sin elegir, la de la página en que se está. */
  const [openGroup, setOpenGroup] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase) {
      setStatus("unavailable");
      return;
    }
    let active = true;
    async function loadStaff(client: NonNullable<typeof supabase>) {
      const { data, error } = await client.auth.getSession();
      if (!active) return;
      if (error) {
        reportBackground("No se pudo recuperar la sesión del sistema interno.", error);
        setStatus("unavailable");
        return;
      }
      if (!data.session) {
        markStaffDevice(false);
        window.location.replace("/?account=login");
        return;
      }
      const { user } = data.session;
      const saved = savedStaff(user.id);
      if (saved) {
        setEmail(user.email ?? "");
        setStaff(saved);
        setStatus("ready");
      }
      const [{ data: profile, error: profileError }, { error: installError }] = await Promise.all([
        client.from("profiles").select("full_name, role, is_owner").eq("id", user.id).maybeSingle(),
        client.from("staff_news_seen").select("kind").limit(1),
      ]);
      if (!active) return;
      if (profileError) {
        reportBackground("No se pudo comprobar el rol del sistema interno.", profileError);
        if (!saved) setStatus("unavailable");
        return;
      }
      if (!isStaffRole(profile?.role)) {
        window.sessionStorage.removeItem(staffKey(user.id));
        markStaffDevice(false);
        setStatus("forbidden");
        return;
      }
      markStaffDevice(true);
      setMissingFile(installError?.code === "PGRST205" ? "supabase/migrations/20261226200000_news_center.sql" : "");
      setEmail(user.email ?? "");
      const now: Staff = { id: user.id, name: profile.full_name || user.email || "", role: profile.role, isOwner: profile.is_owner === true };
      window.sessionStorage.setItem(staffKey(user.id), JSON.stringify(now));
      setStaff((current) => current && JSON.stringify(current) === JSON.stringify(now) ? current : now);
      setStatus("ready");
    }
    void loadStaff(supabase);
    const { data: listener } = supabase.auth.onAuthStateChange((event) => {
      if (event !== "SIGNED_OUT") return;
      markStaffDevice(false);
      window.location.replace("/?account=login");
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [supabase]);

  useEffect(() => {
    setMenuOpen(false);
    setMenuSearch("");
    setOpenGroup(null);
  }, [pathname]);

  // Avisa de los pedidos confirmados y de los apartados por vencer: al cambiar de pantalla y cada minuto.
  const isAdmin = staff?.role === "admin";
  const packs = isAdmin || staff?.role === "packer";
  const seesOrders = status === "ready" && !missingFile && staff !== null && staff.role !== "delivery";
  useEffect(() => {
    if (!supabase || !seesOrders) return;
    let active = true;
    async function count(client: NonNullable<typeof supabase>) {
      countedAt.current = Date.now();
      const { data, error } = await client.rpc("order_counts");
      if (error) return reportBackground("No se pudieron contar los pedidos.", error);
      if (!active) return;
      const counts = data as { confirmed?: number; payment_review?: number; due: number; transfers: number; deposits?: number };
      // Preparar los confirmados no le toca a la vendedora.
      setPendingOrders(packs ? counts.confirmed ?? 0 : 0);
      setDueOrders(counts.due);
      setPaymentsToReview((counts.payment_review ?? 0) + (counts.deposits ?? 0));
      setTransfersToReview(counts.transfers);
      if (!isAdmin) return;
      const { count: failed, error: failedError } = await client.from("delivery_attempts").select("id", { count: "exact", head: true }).is("reviewed_at", null);
      if (failedError) reportBackground("No se pudieron contar los pedidos no entregados.", failedError);
      else if (active) setUndelivered(failed ?? 0);
    }
    const refresh = () => void count(supabase);
    refresh();
    countAgain.current = refresh;
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener("winkel-orders", refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("winkel-orders", refresh);
    };
  }, [isAdmin, packs, seesOrders, supabase]);

  // Rutas que se confirman hoy, apartados por vencer y clientes que ya respondieron.
  const contactsCustomers = seesOrders && staff !== null && staff.role !== "packer";
  useEffect(() => {
    if (!contactsCustomers) return;
    let active = true;
    const refresh = () => void loadReminders().then((next) => {
      if (!active) return;
      setReminders(next);
      // Si hay una pregunta abierta, espera a la próxima vuelta: no le sale encima.
      const seen = window.sessionStorage.getItem(welcomeKey) === storeDay();
      setWelcomed((hidden) => seen || (hidden && document.querySelector(".staff-dialog") !== null));
    }, (error) => reportBackground("No se pudieron cargar los avisos de hoy.", error));
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [contactsCustomers]);

  // Las novedades pendientes de cada quien.
  const seesNews = status === "ready" && !missingFile;
  const staffId = staff?.id;
  useEffect(() => {
    if (!supabase || !seesNews || !staffId) return;
    let active = true;
    const refresh = async () => {
      newsAt.current = Date.now();
      const [{ data: messages, error }, topics] = await Promise.all([
        supabase.from("staff_messages").select("id, sender_name, body, inventory_variants(stock, inventory_products(name)), customers(first_name, last_name)").eq("recipient_id", staffId).is("done_at", null).order("created_at", { ascending: false }).limit(500)
          .returns<{ id: string; sender_name: string | null; body: string | null; inventory_variants: { stock: number; inventory_products: { name: string } } | null; customers: { first_name: string; last_name: string | null } | null }[]>(),
        loadNews(true).catch((cause) => { reportBackground("No se pudieron cargar las noticias.", cause); return []; }),
      ]);
      if (error) reportBackground("No se pudieron contar las novedades.", error);
      else if (active) {
        const open = topics.filter((topic) => topic.unseen > 0);
        setNews(messages.filter(({ body }) => !isCreditAlert(body)).length + open.length);
        setQuiet(open.some(({ kind }) => kind === "confirmed") ? 1 : 0);
        ringFor(staffId, open.find(({ kind }) => kind === "confirmed")?.items.map(({ key }) => key) ?? []);
        setCredits(messages.flatMap(({ id, body }) => body && isCreditAlert(body) ? [{ id, body }] : []));
        // Sin texto es un artículo que volvió: cuenta como novedad, no como mensaje de alguien.
        setPending({
          // Un reporte de la página ya lo anuncia su noticia, en rojo.
          messages: messages.filter(({ body }) => messageKind(body) === "message").map(({ id, sender_name: sender }) => ({ id, sender })),
          back: messages.flatMap(({ id, body, inventory_variants: variant, customers: customer }) => !body && variant && customer && variant.stock > 0
            ? [{ id, product: variant.inventory_products.name, customer: [customer.first_name, customer.last_name].filter(Boolean).join(" ") }] : []),
          topics: open.map(({ kind, items }) => ({ kind, keys: items.map(({ key }) => key) })),
        });
      }
    };
    const forget = prepareNotice();
    void refresh();
    newsAgain.current = () => void refresh();
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener("winkel-news", refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      forget();
      window.removeEventListener("winkel-news", refresh);
    };
  }, [seesNews, staffId, supabase]);

  // Un pedido que llega se anuncia enseguida, sin esperar el minuto.
  useLive(["orders", "deliveries", "customers"], () => countAgain.current?.(), { on: seesOrders });
  useLive(["orders", "deliveries", "products", "messages", "staff"], () => newsAgain.current?.(), { on: seesNews, gap: 5 });

  useEffect(() => {
    if (Date.now() - countedAt.current > freshMs) countAgain.current?.();
    if (Date.now() - newsAt.current > freshMs) newsAgain.current?.();
  }, [pathname]);

  useEffect(() => setCollapsed(window.localStorage.getItem("winkel-menu") === "collapsed"), []);

  useEffect(() => {
    if (!menuOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [menuOpen]);

  async function signOut() {
    if (!supabase || !staff) return;
    try {
      await signOutOfDevice(supabase, staff.name);
    } catch (error) {
      console.error("No se pudo cerrar la sesión del sistema interno.", error);
      return;
    }
    window.sessionStorage.removeItem(welcomeKey);
    markStaffDevice(false);
    window.location.replace("/?account=login");
  }

  /** No le contestó a Winky, o un administrador lo puso fuera de la computadora: se cierra la sesión, y para volver hay que escribir la contraseña. */
  const staffName = staff?.name;
  const expel = useCallback(async (paused = false) => {
    if (!supabase) return;
    await closeSession(supabase, staffName ?? "");
    window.sessionStorage.removeItem(welcomeKey);
    markStaffDevice(false);
    window.location.replace(paused ? "/?account=pausa" : "/?account=inactividad");
  }, [staffName, supabase]);

  function closeWelcome() {
    window.sessionStorage.setItem(welcomeKey, storeDay());
    setWelcomed(true);
  }

  function toggleCollapsed() {
    window.localStorage.setItem("winkel-menu", collapsed ? "open" : "collapsed");
    setCollapsed(!collapsed);
  }

  function toggleGroup(label: string, open: boolean) {
    if (collapsed) toggleCollapsed();
    setOpenGroup(collapsed || !open ? label : "");
  }

  if (status !== "ready" || !staff) {
    return (
      <main className="staff-gate">
        <Logo />
        {status === "loading" && <p>Verificando acceso…</p>}
        {status === "unavailable" && (
          <>
            <strong>No se pudo verificar tu acceso.</strong>
            <p>Comprueba tu conexión e inténtalo otra vez.</p>
            <button className="staff-button" type="button" onClick={() => window.location.reload()}>Reintentar</button>
          </>
        )}
        {status === "forbidden" && (
          <>
            <strong>Esta cuenta no tiene acceso al sistema.</strong>
            <p>Pide a la administración de Winkel que autorice tu cuenta.</p>
            <Link className="staff-button" href="/">Ir a la tienda</Link>
          </>
        )}
      </main>
    );
  }

  const allowed = (entry: MenuLink | MenuItem) => staff.role === "admin" ? !("notAdmin" in entry) && (staff.isOwner || !("owner" in entry)) : entry.roles?.includes(staff.role) ?? false;
  const pages = menu.flatMap<MenuLink | MenuItem>((item) => item.links ?? [item]).filter((entry) => entry.href === pathname);
  const denied = pages.length > 0 && !pages.some(allowed);
  const query = normalize(menuSearch.trim());
  /** Quien trabaja remoto no marca asistencia: ahí ve su tiempo. */
  const named = (link: MenuLink) => remoteToday && link.href === "/admin/asistencia" ? "Mi tiempo de trabajo" : link.label;
  const items = menu
    .map((item) => ({ ...item, links: item.links?.filter(allowed) }))
    .filter((item) => item.links ? item.links.length > 0 : allowed(item))
    .map((item): MenuItem => item.links?.length === 1 ? { label: named(item.links[0]), icon: item.icon, href: item.links[0].href } : item);
  // Al buscar salen las pantallas directas, sin secciones: se parecen por el nombre, la sección o lo que se hace en ellas.
  const wanted = query.split(/\s+/);
  const found = !query ? [] : menu.flatMap((item) => (item.links ? item.links.filter(allowed) : allowed(item) ? [{ label: item.label, href: item.href!, words: "" }] : []).map((link) => {
    const name = normalize(link.label);
    const all = `${name} ${normalize(item.label)} ${normalize(link.words)}`;
    return { ...link, label: named(link), icon: item.icon, group: item.links ? item.label : "", rank: name.startsWith(query) ? 0 : wanted.every((word) => name.includes(word)) ? 1 : wanted.every((word) => all.includes(word)) ? 2 : 3 };
  })).filter((link) => link.rank < 3).sort((first, second) => first.rank - second.rank);
  const section = menu.find((item) => (item.href === pathname && allowed(item)) || item.links?.some((link) => link.href === pathname));
  /** Cada sección tiene su color y su dibujo en el encabezado: también en las pantallas de adentro, que no están en el menú. */
  const area = section ?? menu.find((item) => item.links?.some((link) => pathname.startsWith(`${link.href}/`))) ?? menu[0];
  const pageName = section?.links?.find((link) => link.href === pathname)?.label ?? section?.label;
  const answered = reminders?.routes.flatMap((route) => route.customers).filter((order) => order.reply === "yes" || order.reply === "more").length ?? 0;
  const showWelcome = !welcomed && reminders !== null && (reminders.routes.length > 0 || reminders.due.length > 0);

  return (
    <StaffContext.Provider value={staff}>
      <PanelTranslation />
      <div className={`staff-app${menuOpen ? " menu-open" : ""}${collapsed ? " menu-collapsed" : ""}`}>
        <aside className="staff-sidebar" id="staff-menu">
          <Link className="staff-logo-link" href="/admin" aria-label="Winkel, ir al inicio"><Logo /></Link>
          <label className="staff-search">
            <Icon path="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM16 16l4 4" />
            <input type="search" aria-label="Buscar en el menú" placeholder="Buscar en el menú" value={menuSearch} onChange={(event) => setMenuSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && found.length > 0) router.push(found[0].href); }} />
          </label>
          <nav aria-label="Menú principal">
            {found.map((link) => <Link key={link.href} className="staff-item is-found" href={link.href} onClick={() => setMenuSearch("")}><Icon path={link.icon} /><span>{link.label}{link.group && <small>{link.group}</small>}</span></Link>)}
            {!query && items.map((item) => {
              if (item.href) {
                return <Link key={item.label} className="staff-item" href={item.href} title={item.label} aria-current={pathname === item.href ? "page" : undefined}><Icon path={item.icon} /><span>{item.label}{news > 0 && item.href === "/admin/novedades" && <b className="staff-count">{news}</b>}{pendingOrders > 0 && item.href === "/admin/pedidos" && <b className="staff-count">{pendingOrders}</b>}</span></Link>;
              }
              const active = item.label === section?.label;
              const open = openGroup === null ? active : openGroup === item.label;
              return (
                <div key={item.label}>
                  <button className={`staff-item${active ? " is-active" : ""}`} type="button" title={item.label} aria-expanded={open} onClick={() => toggleGroup(item.label, open)}>
                    <Icon path={item.icon} /><span>{item.label}{pendingOrders > 0 && item.label === "Ventas" && <b className="staff-count">{pendingOrders}</b>}</span><Icon path="M9 6l6 6-6 6" />
                  </button>
                  {open && (
                    <div className="staff-sublist">
                      {item.links?.map((link) => <Link key={link.label} href={link.href} aria-current={pathname === link.href ? "page" : undefined}>{link.label}{pendingOrders > 0 && link.href === "/admin/pedidos" && <b className="staff-count">{pendingOrders}</b>}</Link>)}
                    </div>
                  )}
                </div>
              );
            })}
            {query && found.length === 0 && <p>No hay opciones con ese nombre.</p>}
          </nav>
        </aside>
        <button className="staff-backdrop" type="button" aria-label="Cerrar menú" onClick={() => setMenuOpen(false)} />
        <div className="staff-main">
          <header className="staff-topbar">
            <button className="staff-icon-button staff-menu-toggle" type="button" aria-label="Abrir menú" aria-expanded={menuOpen} aria-controls="staff-menu" onClick={() => setMenuOpen(true)}><Icon path="M4 7h16M4 12h16M4 17h16" /></button>
            <button className="staff-icon-button staff-collapse" type="button" aria-label={collapsed ? "Ampliar menú" : "Reducir menú"} aria-expanded={!collapsed} aria-controls="staff-menu" onClick={toggleCollapsed}><Icon path="M4 5h16v14H4ZM10 5v14" /></button>
            <strong className="staff-page-name">{pageName}</strong>
            <Link className="staff-icon-button" href="/?ver=tienda" target="_blank" aria-label="Ver la tienda web" title="Ver la tienda web"><Icon path="M4 10v10h16V10M3 10l2-6h14l2 6ZM10 20v-6h4v6" /></Link>
            <PanelLanguage />
            <StaffAccount remoteToday={remoteToday} staff={staff} email={email} onSignOut={() => void signOut()} />
            <button className="staff-icon-button" type="button" aria-label="Cerrar sesión" title="Cerrar sesión" onClick={() => void signOut()}><Icon path="M14 4h5v16h-5M4 12h11M11 8l4 4-4 4" /></button>
          </header>
          <main className="staff-content" data-area={area.label} style={{ "--page-icon": pageIcon(area.icon) } as CSSProperties}>{remoteToday && <RemoteClock today={remoteToday} size={pathname === "/admin" || pathname === "/admin/asistencia" ? "full" : "small"} />}<CreditAlerts messages={credits} />{news - quiet > 0 && pathname !== "/admin/novedades" && <p className="staff-due" role="status"><strong>{news - quiet === 1 ? "Tienes 1 novedad pendiente." : `Tienes ${news - quiet} novedades pendientes.`}</strong> <Link href="/admin/novedades">Ver novedades</Link></p>}{staff.role === "admin" && pathname !== "/admin/pagos" && paymentsToReview > 0 && <p className="staff-due" role="status"><span><strong>{paymentsToReview === 1 ? "Hay 1 pago" : `Hay ${paymentsToReview} pagos`} por revisar.</strong> El pedido espera a que confirmes la transferencia.</span> <Link href="/admin/pagos">Revisar pagos</Link></p>}{staff.role === "admin" && pathname !== "/admin/pagos" && transfersToReview > 0 && <p className="staff-due" role="status"><span><strong>{transfersToReview === 1 ? "Hay 1 transferencia" : `Hay ${transfersToReview} transferencias`} de un delivery por confirmar.</strong> El delivery espera para entregar el pedido.</span> <Link href="/admin/pagos">Revisar</Link></p>}{undelivered > 0 && <p className="staff-due" role="status"><span><strong>{undelivered === 1 ? "Hay 1 pedido que no se pudo" : `Hay ${undelivered} pedidos que no se pudieron`} entregar.</strong> Mira la prueba y decide si sale otra vez.</span> <Link href="/admin/pedidos?estado=packed">Revisar</Link></p>}{dueOrders > 0 && <p className="staff-due" role="alert"><span><strong>{dueOrders === 1 ? "Hay 1 apartado" : `Hay ${dueOrders} apartados`} con 7 días o más.</strong> Avísale al cliente para darle salida: a los 9 días se elimina solo.</span> <Link href={contactsCustomers ? "/admin/avisos" : "/admin/pedidos"}>Avisar a todos</Link></p>}{answered > 0 && pathname !== "/admin/avisos" && <p className="staff-due is-good" role="status"><span><strong>{answered === 1 ? "1 cliente respondió que quiere" : `${answered} clientes respondieron que quieren`} su pedido de hoy.</strong> Escríbele, valida el pedido y finalízalo.</span> <Link href="/admin/avisos">Ver quiénes son</Link></p>}{denied ? <p className="staff-card">Tu puesto no tiene acceso a esta pantalla.</p> : !missingFile || pathname === "/admin/impresora" ? children : <InstallNotice file={missingFile} isAdmin={staff.role === "admin"} />}</main>
        </div>
        <StaffWinky key={`winky-${staff.id}`} staffId={staff.id} pending={questioned || askingPhone ? null : pending} />
        {!staff.isOwner && staff.role !== "delivery" && <IdleWatch key={`actividad-${staff.id}`} onAsking={setQuestioned} onExpire={expel} onToday={setRemoteToday} />}
        <NoticeToast />
        <ConfirmDialog />
        <Greeting key={staff.id} staff={{ id: staff.id, name: staff.name }} />
        <NewYear key={`ano-${staff.id}`} staff hidden={showWelcome || questioned || askingPhone} />
        {!staff.isOwner && <WhatsappGate key={`whatsapp-${staff.id}`} onOpen={setAskingPhone} />}
        {showWelcome && !askingPhone && (
          <div className="staff-dialog">
            <div className="welcome-dialog" role="dialog" aria-modal="true" aria-labelledby="welcome-title">
              <h2 id="welcome-title">{reminders.routes.length > 0 ? "Hoy se están preparando los pedidos de:" : "Avisos de hoy"}</h2>
              {reminders.routes.length > 0 && <ul>{reminders.routes.map((route) => <li key={route.id}><strong>{route.name}</strong><span>{route.customers.length === 0 ? "Sin apartados abiertos" : route.customers.length === 1 ? "1 cliente con apartado" : `${route.customers.length} clientes con apartado`}</span></li>)}</ul>}
              {reminders.routes.length > 0 && <p>Comunícate con tus clientes de estas zonas para finalizar sus pedidos hoy.</p>}
              {reminders.due.length > 0 && <p className="voucher-alert"><strong>{reminders.due.length === 1 ? "Tienes 1 apartado próximo a vencer." : `Tienes ${reminders.due.length} apartados próximos a vencer.`}</strong> Puedes avisarles a todos a la vez por WhatsApp.</p>}
              <div className="staff-form-buttons"><Link className="staff-button" href="/admin/avisos" onClick={closeWelcome}>Ver la lista y escribirles</Link><button className="staff-button is-light" type="button" autoFocus onClick={closeWelcome}>Ahora no</button></div>
            </div>
          </div>
        )}
      </div>
    </StaffContext.Provider>
  );
}
