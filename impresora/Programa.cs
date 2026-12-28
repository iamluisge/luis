using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Printing;
using System.IO;
using System.Linq;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

/// <summary>
/// Impresora Winkel: recibe del navegador, en esta misma computadora, lo que hay que imprimir y lo manda a la impresora
/// que le toca, sin la ventana de Windows. Solo atiende a la página de Winkel y no se puede alcanzar desde otro equipo.
/// </summary>
public static class Programa
{
    const string Direccion = "http://localhost:8377/";
    static readonly string[] Paginas = { "https://www.winkel.com.do", "https://winkel.com.do", "http://localhost:3000" };
    static readonly string[] Tipos = { "slip", "package", "barcode" };
    static readonly string Carpeta = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "WinkelImpresora");
    static readonly string Archivo = Path.Combine(Carpeta, "impresoras.json");
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 200 * 1024 * 1024 };
    static readonly object Turno = new object();

    public class Trabajo { public string kind; public string name; public List<Pagina> pages; }
    public class Pagina { public string image; public double width; public double height; }

    [STAThread]
    public static void Main()
    {
        bool primera;
        using (new Mutex(true, "WinkelImpresora", out primera))
        {
            if (!primera) return;
            Directory.CreateDirectory(Carpeta);
            var puerta = new HttpListener();
            puerta.Prefixes.Add(Direccion);
            puerta.Start();
            while (true)
            {
                var visita = puerta.GetContext();
                ThreadPool.QueueUserWorkItem(delegate { Atender(visita); });
            }
        }
    }

    static void Atender(HttpListenerContext visita)
    {
        try
        {
            string origen = visita.Request.Headers["Origin"];
            if (origen == null || !Paginas.Contains(origen)) { Responder(visita, 403, new { error = "NOT_ALLOWED" }); return; }
            visita.Response.Headers["Access-Control-Allow-Origin"] = origen;
            visita.Response.Headers["Vary"] = "Origin";
            visita.Response.Headers["Access-Control-Allow-Methods"] = "GET, POST";
            visita.Response.Headers["Access-Control-Allow-Headers"] = "Content-Type";
            visita.Response.Headers["Access-Control-Allow-Private-Network"] = "true";
            string pedido = visita.Request.HttpMethod + " " + visita.Request.Url.AbsolutePath;
            if (visita.Request.HttpMethod == "OPTIONS") { visita.Response.StatusCode = 204; visita.Response.Close(); return; }
            // Con este tipo, el navegador pide permiso antes de mandar nada desde otra página.
            if (visita.Request.HttpMethod == "POST" && !(visita.Request.ContentType ?? "").StartsWith("application/json")) { Responder(visita, 415, new { error = "NOT_JSON" }); return; }
            if (pedido == "GET /") Responder(visita, 200, new { printers = Impresoras(), chosen = Elegidas() });
            else if (pedido == "POST /elegir") { Elegir(Leer<Dictionary<string, string>>(visita)); Responder(visita, 200, new { chosen = Elegidas() }); }
            else if (pedido == "POST /imprimir")
            {
                string problema = Imprimir(Leer<Trabajo>(visita));
                if (problema == null) Responder(visita, 200, new { ok = true });
                else Responder(visita, 409, new { error = problema });
            }
            else Responder(visita, 404, new { error = "NOT_FOUND" });
        }
        catch (Exception error)
        {
            Anotar(error);
            try { Responder(visita, 500, new { error = "FAILED" }); } catch (Exception) { }
        }
    }

    static T Leer<T>(HttpListenerContext visita)
    {
        using (var texto = new StreamReader(visita.Request.InputStream, Encoding.UTF8)) return Json.Deserialize<T>(texto.ReadToEnd());
    }

    static void Responder(HttpListenerContext visita, int estado, object respuesta)
    {
        byte[] bytes = Encoding.UTF8.GetBytes(Json.Serialize(respuesta));
        visita.Response.StatusCode = estado;
        visita.Response.ContentType = "application/json; charset=utf-8";
        visita.Response.Headers["Cache-Control"] = "no-store";
        visita.Response.OutputStream.Write(bytes, 0, bytes.Length);
        visita.Response.Close();
    }

    static void Anotar(Exception error)
    {
        try
        {
            string registro = Path.Combine(Carpeta, "errores.txt");
            if (File.Exists(registro) && new FileInfo(registro).Length > 500000) File.Delete(registro);
            File.AppendAllText(registro, DateTime.Now.ToString("s") + " " + error + Environment.NewLine);
        }
        catch (IOException) { }
    }

    public class Impresora { public string name; public bool ready; [ScriptIgnore] public bool recibos; [ScriptIgnore] public bool etiquetas; }

    static List<Impresora> Impresoras()
    {
        var lista = new List<Impresora>();
        foreach (var una in Crudo.Impresoras())
        {
            string programa = una.programa ?? "", puerto = una.puerto ?? "";
            // Las que no son de papel no sirven aquí.
            if (puerto == "nul:" || puerto == "PORTPROMPT:" || puerto == "AD_Port") continue;
            lista.Add(new Impresora { name = una.nombre, ready = (una.atributos & Crudo.SinConexion) == 0, recibos = programa == "POS80", etiquetas = programa.StartsWith("4BARCODE") });
        }
        return lista;
    }

    /// <summary>La de facturas y la de etiquetas se reconocen solas; la de hojas de embalaje hay que elegirla.</summary>
    static Dictionary<string, string> Elegidas()
    {
        var lista = Impresoras();
        var guardadas = File.Exists(Archivo) ? Json.Deserialize<Dictionary<string, string>>(File.ReadAllText(Archivo)) : new Dictionary<string, string>();
        var elegidas = new Dictionary<string, string>();
        foreach (string tipo in Tipos)
        {
            string nombre;
            if (guardadas.TryGetValue(tipo, out nombre) && lista.Any(una => una.name == nombre)) { elegidas[tipo] = nombre; continue; }
            var sugerida = lista.FirstOrDefault(una => tipo == "slip" ? una.recibos : tipo == "barcode" && una.etiquetas);
            elegidas[tipo] = sugerida == null ? "" : sugerida.name;
        }
        return elegidas;
    }

    static void Elegir(Dictionary<string, string> nuevas)
    {
        var elegidas = Elegidas();
        var nombres = Impresoras().Select(una => una.name).ToList();
        foreach (var una in nuevas) if (Tipos.Contains(una.Key) && nombres.Contains(una.Value)) elegidas[una.Key] = una.Value;
        File.WriteAllText(Archivo, Json.Serialize(elegidas));
    }

    /// <summary>Devuelve el problema, o nulo si se mandó a imprimir.</summary>
    static string Imprimir(Trabajo trabajo)
    {
        if (trabajo == null || trabajo.pages == null || trabajo.pages.Count == 0 || trabajo.pages.Count > 600 || !Tipos.Contains(trabajo.kind)) return "INVALID";
        string nombre = Elegidas()[trabajo.kind];
        if (nombre == "") return "NOT_CHOSEN";
        var impresora = Impresoras().First(una => una.name == nombre);
        if (!impresora.ready) return "OFFLINE";
        var imagenes = trabajo.pages.Select(pagina => { using (var datos = new MemoryStream(Convert.FromBase64String(pagina.image))) using (var leida = Image.FromStream(datos)) return new Bitmap(leida); }).ToList();
        try
        {
            lock (Turno)
            {
                if (impresora.recibos) foreach (var imagen in imagenes) Crudo.Imprimir(nombre, "Winkel", Recibo.Dibujar(imagen));
                else ConWindows(nombre, trabajo.pages, imagenes);
            }
        }
        finally { foreach (var imagen in imagenes) imagen.Dispose(); }
        return null;
    }

    static void ConWindows(string nombre, List<Pagina> paginas, List<Bitmap> imagenes)
    {
        int van = 0;
        using (var documento = new PrintDocument())
        {
            documento.DocumentName = "Winkel";
            documento.PrinterSettings.PrinterName = nombre;
            documento.PrintController = new StandardPrintController();
            documento.QueryPageSettings += (quien, hoja) =>
            {
                hoja.PageSettings.Landscape = false;
                hoja.PageSettings.Margins = new Margins(0, 0, 0, 0);
                hoja.PageSettings.PaperSize = Papel(documento.PrinterSettings, paginas[van]);
            };
            documento.PrintPage += (quien, hoja) =>
            {
                var imagen = imagenes[van];
                var lienzo = hoja.Graphics;
                lienzo.PageUnit = GraphicsUnit.Pixel;
                // Punto por punto: si se suaviza, las barras se empastan.
                lienzo.InterpolationMode = InterpolationMode.NearestNeighbor;
                lienzo.PixelOffsetMode = PixelOffsetMode.Half;
                float izquierda = hoja.PageSettings.HardMarginX / 100f * lienzo.DpiX, arriba = hoja.PageSettings.HardMarginY / 100f * lienzo.DpiY;
                float ancho = (float)(paginas[van].width / 25.4 * lienzo.DpiX), alto = (float)(paginas[van].height / 25.4 * lienzo.DpiY);
                // Si solo se va por un punto, se deja como llegó.
                if (Math.Abs(ancho - imagen.Width) < 2) { ancho = imagen.Width; alto = imagen.Height; }
                lienzo.DrawImage(imagen, new RectangleF(-izquierda, -arriba, ancho, alto), new RectangleF(0, 0, imagen.Width, imagen.Height), GraphicsUnit.Pixel);
                hoja.HasMorePages = ++van < imagenes.Count;
            };
            documento.Print();
        }
    }

    static readonly Dictionary<string, PaperSize> Papeles = new Dictionary<string, PaperSize>();

    /// <summary>Preguntarle sus papeles a la impresora tarda: se hace una vez por tamaño. Solo se llama con el turno tomado.</summary>
    static PaperSize Papel(PrinterSettings impresora, Pagina pagina)
    {
        string clave = impresora.PrinterName + "|" + pagina.width + "|" + pagina.height;
        PaperSize papel;
        if (!Papeles.TryGetValue(clave, out papel)) Papeles[clave] = papel = Buscar(impresora, pagina);
        return papel;
    }

    static PaperSize Buscar(PrinterSettings impresora, Pagina pagina)
    {
        int ancho = (int)Math.Round(pagina.width / 25.4 * 100), alto = (int)Math.Round(pagina.height / 25.4 * 100);
        foreach (PaperSize una in impresora.PaperSizes) if (Math.Abs(una.Width - ancho) <= 4 && Math.Abs(una.Height - alto) <= 4) return una;
        return new PaperSize("Winkel", ancho, alto);
    }
}

public static class Crudo
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct Documento { public string nombre; public string salida; public string tipo; }
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool OpenPrinter(string nombre, out IntPtr impresora, IntPtr opciones);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern int StartDocPrinter(IntPtr impresora, int nivel, ref Documento documento);
    [DllImport("winspool.drv", SetLastError = true)]
    static extern bool WritePrinter(IntPtr impresora, byte[] datos, int largo, out int escritos);
    [DllImport("winspool.drv")]
    static extern bool EndDocPrinter(IntPtr impresora);
    [DllImport("winspool.drv")]
    static extern bool ClosePrinter(IntPtr impresora);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool EnumPrinters(int cuales, string nombre, int nivel, IntPtr datos, int largo, out int hacenFalta, out int cuantas);

    public const int SinConexion = 0x400;
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct Una
    {
        public string servidor, nombre, compartida, puerto, programa, comentario, lugar;
        public IntPtr opciones;
        public string separador, procesador, tipo, parametros;
        public IntPtr seguridad;
        public int atributos, prioridad, prioridadNormal, desde, hasta, estado, trabajos, velocidad;
    }

    /// <summary>Las de esta computadora y las de la red, sin pasar por WMI, que tarda más de medio segundo.</summary>
    public static List<Una> Impresoras()
    {
        const int locales = 2, conectadas = 4, faltaEspacio = 122;
        int largo = 0, cuantas = 0;
        for (int intento = 0; ; intento++)
        {
            IntPtr datos = Marshal.AllocHGlobal(Math.Max(largo, 1));
            try
            {
                if (EnumPrinters(locales | conectadas, null, 2, datos, largo, out largo, out cuantas))
                {
                    var lista = new List<Una>();
                    for (int van = 0; van < cuantas; van++) lista.Add((Una)Marshal.PtrToStructure(new IntPtr(datos.ToInt64() + (long)van * Marshal.SizeOf(typeof(Una))), typeof(Una)));
                    return lista;
                }
                int error = Marshal.GetLastWin32Error();
                if (error != faltaEspacio || intento == 5) throw new System.ComponentModel.Win32Exception(error);
            }
            finally { Marshal.FreeHGlobal(datos); }
        }
    }

    /// <summary>Le manda las órdenes a la impresora tal cual, sin que su programa de Windows las cambie.</summary>
    public static void Imprimir(string nombre, string titulo, byte[] datos)
    {
        IntPtr impresora;
        if (!OpenPrinter(nombre, out impresora, IntPtr.Zero)) throw new System.ComponentModel.Win32Exception();
        try
        {
            var documento = new Documento { nombre = titulo, tipo = "RAW" };
            if (StartDocPrinter(impresora, 1, ref documento) == 0) throw new System.ComponentModel.Win32Exception();
            int escritos;
            bool bien = WritePrinter(impresora, datos, datos.Length, out escritos);
            int error = Marshal.GetLastWin32Error();
            EndDocPrinter(impresora);
            if (!bien || escritos != datos.Length) throw new System.ComponentModel.Win32Exception(error);
        }
        finally { ClosePrinter(impresora); }
    }
}
