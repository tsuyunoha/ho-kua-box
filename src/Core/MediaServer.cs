using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

namespace MediaLibraryViewer
{
    /// <summary>
    /// 把畫面、圖片和影片交給視窗顯示。只在這台電腦內部（127.0.0.1）開放，網址帶有每次啟動都不同的亂數，其他電腦連不到，其他程式也猜不到。
    /// 影片動輒數 GB，所以依播放器要求的範圍一段一段送，不會整部讀進記憶體。
    /// </summary>
    public sealed class MediaServer : IDisposable
    {
        readonly TcpListener listener = new TcpListener(IPAddress.Loopback, 0);
        readonly Func<string, string> resolve;
        readonly Dictionary<TcpClient, string> streaming = new Dictionary<TcpClient, string>(); // 連線 → 檔案
        readonly string token, authority;
        volatile bool disposed;

        /// <summary>網址開頭，結尾有斜線。</summary>
        public string BaseUrl => "http://" + authority + "/" + token + "/";

        /// <param name="resolve">把相對網址（已解碼）轉成檔案；不允許的回傳 null。</param>
        public MediaServer(Func<string, string> resolve)
        {
            this.resolve = resolve;
            var bytes = new byte[16];
            using (var random = RandomNumberGenerator.Create()) random.GetBytes(bytes);
            token = BitConverter.ToString(bytes).Replace("-", "").ToLowerInvariant();
            listener.Start();
            authority = "127.0.0.1:" + ((IPEndPoint)listener.LocalEndpoint).Port;
            new Thread(Accept) { IsBackground = true, Name = "media" }.Start();
        }

        /// <summary>中斷正在傳送的影片，放開檔案。移動或刪除前呼叫。</summary>
        /// <param name="paths">只放開這些檔案或資料夾；null 是全部。</param>
        public void ReleaseFiles(ICollection<string> paths = null)
        {
            lock (streaming)
                foreach (var item in streaming)
                    if (paths == null || paths.Any(p => string.Equals(item.Value, p, StringComparison.OrdinalIgnoreCase)
                        || item.Value.StartsWith(p + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)))
                        try { item.Key.Close(); } catch { }
        }

        void Accept()
        {
            while (!disposed)
            {
                try
                {
                    var client = listener.AcceptTcpClient();
                    new Thread(() => Serve(client)) { IsBackground = true, Name = "media client" }.Start();
                }
                catch (Exception) { if (!disposed) Thread.Sleep(50); }
            }
        }

        void Serve(TcpClient client)
        {
            try
            {
                using (client)
                using (var stream = client.GetStream())
                {
                    client.NoDelay = true;
                    client.ReceiveTimeout = 60000;
                    var input = new BufferedStream(stream, 4096);
                    while (!disposed && Respond(client, input, stream)) { }
                }
            }
            catch (Exception) { /* 播放器跳到別的位置或關閉時會直接斷線，這是正常的 */ }
        }

        bool Respond(TcpClient client, Stream input, Stream output)
        {
            var request = ReadLine(input);
            if (string.IsNullOrEmpty(request)) return false;
            string host = null, range = null, line;
            while ((line = ReadLine(input)) != "")
            {
                if (line == null) return false;
                if (line.StartsWith("Host:", StringComparison.OrdinalIgnoreCase)) host = line.Substring(5).Trim();
                if (line.StartsWith("Range:", StringComparison.OrdinalIgnoreCase)) range = line.Substring(6).Trim();
            }

            var parts = request.Split(' ');
            if (parts.Length != 3 || parts[0] != "GET" || host != authority) return Fail(output, "403 Forbidden");
            var url = parts[1].Split('?')[0];
            if (!url.StartsWith("/" + token + "/", StringComparison.Ordinal)) return Fail(output, "403 Forbidden");
            var file = resolve(Uri.UnescapeDataString(url.Substring(token.Length + 2)));
            if (file == null) return Fail(output, "404 Not Found");

            FileStream source;
            // 允許其他程式同時使用這個檔案，播放時不會擋住複製或改名
            try { source = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 1 << 16); }
            catch (Exception e) when (e is IOException || e is UnauthorizedAccessException) { return Fail(output, "404 Not Found"); }

            lock (streaming) streaming[client] = file;
            try
            {
                using (source)
                {
                    long length = source.Length, start = 0, end = length - 1;
                    var partial = range != null && ParseRange(range, length, out start, out end);
                    if (range != null && !partial) return Fail(output, "416 Range Not Satisfiable", "Content-Range: bytes */" + length + "\r\n");
                    Head(output, partial ? "206 Partial Content" : "200 OK", ContentType(file), end - start + 1,
                        partial ? "Content-Range: bytes " + start + "-" + end + "/" + length + "\r\n" : "");
                    source.Position = start;
                    var buffer = new byte[1 << 16];
                    for (var left = end - start + 1; left > 0;)
                    {
                        var read = source.Read(buffer, 0, (int)Math.Min(buffer.Length, left));
                        if (read <= 0) return false;
                        output.Write(buffer, 0, read);
                        left -= read;
                    }
                }
                return true;
            }
            finally { lock (streaming) streaming.Remove(client); }
        }

        static bool ParseRange(string text, long length, out long start, out long end)
        {
            start = 0;
            end = length - 1;
            if (!text.StartsWith("bytes=")) return false;
            var parts = text.Substring(6).Split('-');
            if (parts.Length != 2) return false;
            if (parts[0] == "")
            {
                if (!long.TryParse(parts[1], out var last) || last <= 0) return false;
                start = Math.Max(0, length - last);
            }
            else
            {
                if (!long.TryParse(parts[0], out start)) return false;
                if (parts[1] != "")
                {
                    if (!long.TryParse(parts[1], out end)) return false;
                    end = Math.Min(end, length - 1);
                }
            }
            return start >= 0 && start <= end;
        }

        static bool Fail(Stream output, string status, string extra = "")
        {
            Head(output, status, "text/plain", 0, extra);
            return true;
        }

        static void Head(Stream output, string status, string type, long length, string extra)
        {
            var head = Encoding.ASCII.GetBytes("HTTP/1.1 " + status + "\r\nContent-Type: " + type + "\r\nContent-Length: " + length +
                "\r\nAccept-Ranges: bytes\r\nCache-Control: no-store\r\nCross-Origin-Resource-Policy: same-origin\r\n" + extra + "\r\n");
            output.Write(head, 0, head.Length);
        }

        static string ReadLine(Stream input)
        {
            var bytes = new List<byte>();
            int b;
            while ((b = input.ReadByte()) >= 0)
            {
                if (b == '\n') return Encoding.ASCII.GetString(bytes.ToArray()).TrimEnd('\r');
                if (bytes.Count > 32768) return null;
                bytes.Add((byte)b);
            }
            return null;
        }

        static string ContentType(string file)
        {
            switch (Path.GetExtension(file).ToLowerInvariant())
            {
                case ".html": return "text/html; charset=utf-8";
                case ".js": return "text/javascript; charset=utf-8";
                case ".css": return "text/css; charset=utf-8";
                case ".jpg": case ".jpeg": return "image/jpeg";
                case ".png": return "image/png";
                case ".webp": return "image/webp";
                case ".gif": return "image/gif";
                case ".bmp": return "image/bmp";
                case ".avif": return "image/avif";
                case ".svg": return "image/svg+xml";
                case ".ttf": return "font/ttf";
                case ".otf": return "font/otf";
                case ".woff": return "font/woff";
                case ".woff2": return "font/woff2";
                case ".mp4": case ".m4v": return "video/mp4";
                case ".mkv": case ".webm": return "video/webm";
                case ".mp3": return "audio/mpeg";
                case ".m4a": return "audio/mp4";
                case ".flac": return "audio/flac";
                case ".wav": return "audio/wav";
                case ".ogg": case ".opus": return "audio/ogg";
                case ".aac": return "audio/aac";
                case ".mov": return "video/quicktime";
                default: return "application/octet-stream";
            }
        }

        public void Dispose()
        {
            disposed = true;
            listener.Stop();
            ReleaseFiles();
        }
    }
}
