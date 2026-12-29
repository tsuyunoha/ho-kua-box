using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;

namespace HoKuaBox
{
    /// <summary>畫面要讀的檔案：網址對應檔案、封面、匯入的字體。</summary>
    public sealed partial class Api
    {
        // ---------- 使用者匯入的字體 ----------

        static readonly string[] FontTypes = { ".ttf", ".otf", ".woff", ".woff2" };
        static bool IsFont(string name) => FontTypes.Contains(Path.GetExtension(name).ToLowerInvariant());
        string FontDir => Path.Combine(UserData(dataDir), "fonts");

        /// <summary>複製一份到 UserData/fonts，回傳檔名。</summary>
        public string ImportFont(string source)
        {
            if (!IsFont(source)) throw new ArgumentException("只能匯入 TTF、OTF、WOFF、WOFF2 字體");
            Directory.CreateDirectory(FontDir);
            var name = Path.GetFileName(source);
            for (var i = 2; File.Exists(Path.Combine(FontDir, name)); i++)
                name = Path.GetFileNameWithoutExtension(source) + " (" + i + ")" + Path.GetExtension(source);
            File.Copy(source, Path.Combine(FontDir, name));
            TellFonts();
            return name;
        }

        string[] Fonts() => Directory.Exists(FontDir) ? Directory.GetFiles(FontDir).Select(Path.GetFileName).Where(IsFont).ToArray() : new string[0];

        string FontFile(string name)
        {
            if (string.IsNullOrEmpty(name) || name != Path.GetFileName(name) || !IsFont(name)) return null;
            var file = Path.Combine(FontDir, name);
            return File.Exists(file) ? file : null;
        }

        // ---------- 畫面要讀的檔案 ----------

        static readonly object joining = new object();

        /// <summary>拆開的畫面檔案：有「檔名.parts」資料夾時，依檔名順序接成一個檔案送出。</summary>
        static string Joined(string file)
        {
            var dir = file + ".parts";
            if (!Directory.Exists(dir)) return file;
            lock (joining)
            {
                var bytes = Directory.GetFiles(dir).OrderBy(f => f, StringComparer.Ordinal).SelectMany(File.ReadAllBytes).ToArray();
                var folder = Path.Combine(Path.GetTempPath(), "HoKuaBox-web");
                var target = Path.Combine(folder, Path.GetFileName(file));
                Directory.CreateDirectory(folder);
                if (!File.Exists(target) || !File.ReadAllBytes(target).SequenceEqual(bytes)) File.WriteAllBytes(target, bytes);
                return target;
            }
        }

        /// <summary>
        /// 只允許五種：web/檔名（畫面）、font/檔名（匯入的字體）、cover/媒體庫代號/封面代號.jpg、image/媒體庫代號/相對路徑、video/媒體庫代號/相對路徑。其他回傳 null。
        /// </summary>
        string ResolveUrl(string path)
        {
            var i = path.IndexOf('/');
            if (i < 0) return null;
            var kind = path.Substring(0, i);
            var rest = path.Substring(i + 1);
            if (kind == "web") return WebFile.IsMatch(rest) ? Joined(Path.Combine(webDir, rest.Replace('/', Path.DirectorySeparatorChar))) : null;
            if (kind == "font") return FontFile(rest);
            if (kind == "cover")
            {
                if (!rest.EndsWith(".jpg")) return null;
                var key = rest.Substring(0, rest.Length - 4);
                if (!Thumb.IsMatch(key)) return null;
                var custom = CustomCover(key.Substring(17));
                return File.Exists(custom) ? custom : AutoCover(key);
            }
            var current = library;
            if (kind != "video" && kind != "image" || current == null || !rest.StartsWith(current.Id + "/")) return null;
            var rel = rest.Substring(current.Id.Length + 1);
            return (kind == "video" ? Library.IsVideo(rel) : Library.IsImage(rel)) ? current.Resolve(rel) : null;
        }

        // 自動封面可以隨時重做，用不到就清掉；使用者選的封面放在 UserData，不會自動刪除
        string AutoCover(string key) => Path.Combine(CacheDir(dataDir), "thumbs", key.Replace('/', Path.DirectorySeparatorChar) + ".jpg");
        /// <summary>閒置時已經做過的封面。每個只試一次，兩個視窗也不會同時做同一個。</summary>
        static readonly HashSet<string> claimed = new HashSet<string>();
        bool HasCover(string key) => !Thumb.IsMatch(key) || File.Exists(AutoCover(key)) || File.Exists(CustomCover(key.Substring(17)));
        string CustomCovers => Path.Combine(UserData(dataDir), "covers");
        string CustomCover(string key) => Path.Combine(CustomCovers, key + ".jpg");

        void SaveCover(string key, string data, bool custom)
        {
            const string prefix = "data:image/jpeg;base64,";
            if (!data.StartsWith(prefix)) throw new ArgumentException("封面格式不正確");
            WriteCover(key, Convert.FromBase64String(data.Substring(prefix.Length)), custom);
        }

        public void WriteCover(string key, byte[] jpeg, bool custom)
        {
            if (!Thumb.IsMatch(key)) throw new ArgumentException("封面格式不正確");
            WriteFile(custom ? CustomCover(key.Substring(17)) : AutoCover(key), jpeg);
        }

        static void WriteFile(string file, byte[] bytes)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(file));
            File.WriteAllBytes(file, bytes);
        }

        /// <summary>刪除這個媒體庫已經用不到的自動封面（只動程式自己的資料夾）。</summary>
        void CleanThumbs(Library source)
        {
            try
            {
                var folder = Path.Combine(CacheDir(dataDir), "thumbs", source.Id);
                if (!Directory.Exists(folder) || source.Tree == null) return;
                var used = new HashSet<string>();
                Collect(source.Tree, used);
                foreach (var file in Directory.GetFiles(folder, "*.jpg"))
                    if (!used.Contains(source.Id + "/" + Path.GetFileNameWithoutExtension(file))) File.Delete(file);
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }

        static void Collect(Dictionary<string, object> node, HashSet<string> used)
        {
            if (node.TryGetValue("t", out var t)) used.Add((string)t);
            if (node.TryGetValue("k", out var k))
                foreach (var child in ((List<object>)k).Cast<Dictionary<string, object>>()) Collect(child, used);
        }
    }
}
