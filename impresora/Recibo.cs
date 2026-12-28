using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;

/// <summary>
/// La impresora de facturas (2CONNECT 2C-POS80-02) no entiende la orden de imagen «GS v 0» que manda el programa POS80
/// de Windows, y la imprime como letras. Aquí se le dibuja con «ESC *», que sí entiende, y se corta al final.
/// </summary>
public static class Recibo
{
    const int Alto = 24, Ancho = 576;

    public static byte[] Dibujar(Bitmap imagen)
    {
        int columnas = Math.Min(Ancho, imagen.Width), filas = imagen.Height;
        bool[,] negro = Puntos(imagen, columnas);
        // Lo blanco del final no gasta papel.
        while (filas > 0 && Vacia(negro, filas - 1, columnas)) filas--;
        var salida = new MemoryStream();
        // Cada renglón mide justo 24 puntos: así las franjas quedan pegadas.
        Poner(salida, 0x1B, 0x40, 0x1D, 0x50, 203, 203, 0x1B, 0x33, Alto);
        for (int arriba = 0; arriba < filas; arriba += Alto)
        {
            int hasta = 0;
            for (int x = columnas - 1; x >= 0 && hasta == 0; x--)
                for (int y = arriba; y < Math.Min(arriba + Alto, filas); y++)
                    if (negro[x, y]) { hasta = x + 1; break; }
            if (hasta > 0)
            {
                Poner(salida, 0x1B, 0x2A, 33, (byte)(hasta % 256), (byte)(hasta / 256));
                for (int x = 0; x < hasta; x++)
                    for (int parte = 0; parte < 3; parte++)
                    {
                        int valor = 0;
                        for (int punto = 0; punto < 8; punto++)
                        {
                            int y = arriba + parte * 8 + punto;
                            if (y < filas && negro[x, y]) valor |= 0x80 >> punto;
                        }
                        salida.WriteByte((byte)valor);
                    }
            }
            salida.WriteByte(0x0A);
        }
        // Avanza hasta la cuchilla y corta.
        Poner(salida, 0x1B, 0x32, 0x1D, 0x56, 66, 0);
        return salida.ToArray();
    }

    static bool Vacia(bool[,] negro, int y, int columnas)
    {
        for (int x = 0; x < columnas; x++) if (negro[x, y]) return false;
        return true;
    }

    static bool[,] Puntos(Bitmap imagen, int columnas)
    {
        var negro = new bool[columnas, imagen.Height];
        var datos = imagen.LockBits(new Rectangle(0, 0, imagen.Width, imagen.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        var fila = new byte[datos.Stride];
        for (int y = 0; y < imagen.Height; y++)
        {
            Marshal.Copy(new IntPtr(datos.Scan0.ToInt64() + (long)y * datos.Stride), fila, 0, fila.Length);
            for (int x = 0; x < columnas; x++) negro[x, y] = fila[x * 4 + 3] > 127 && (fila[x * 4] + fila[x * 4 + 1] + fila[x * 4 + 2]) < 450;
        }
        imagen.UnlockBits(datos);
        return negro;
    }

    static void Poner(Stream salida, params byte[] bytes) { salida.Write(bytes, 0, bytes.Length); }
}
