using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;

namespace HoKuaBox
{
    /// <summary>畫面（web 資料夾）和程式之間的溝通。除了 IsSlow 的方法，都在同一個執行緒呼叫。</summary>
    public sealed class Api : IDisposable
    {
        static readonly Regex Key = new Regex("^[0-9a-f]{16}$");
        static readonly Regex Thumb = new Regex("^[0-9a-f]{16}/[0-9a-f]{16}$");
        static readonly Regex WebFile = new Regex(@"^([a-z]+/)?[A-Za-z0-9-]+\.(html|js|css|svg|woff2)$");

        readonly string dataDir, webDir, version;
        readonly Store store;
        readonly Action<string> push;
        readonly MediaServer server;
        readonly Dictionary<string, Func<Dictionary<string, object>, object>> methods;
        volatile Library library;
        bool imported;

        // 每個視窗有自己的 Api，用同一份 UserData。一個視窗存檔後，要通知其他視窗換成新的
        static readonly List<Api> open = new List<Api>();

        /// <summary>這個視窗一打開就要顯示的分頁，由畫面產生；一般啟動時是 null。</summary>
        public object StartTab;

        public string PageUrl => server.BaseUrl + "web/index.html";
        public string BaseUrl => server.BaseUrl;

        /// <param name="oldApps">以前的兩個程式放資料的地方（裡面有 comic-library-viewer、video-library-viewer）。</param>
        /// <param name="push">把訊息送到畫面；可能從背景執行緒呼叫。</param>
        public Api(string dataDir, string webDir, string oldApps, string version, Action<string> push)
        {
            this.dataDir = dataDir;
            this.webDir = webDir;
            this.version = version;
            this.push = push;
            store = new Store(UserData(dataDir));
            imported = OldApps.CopyTo(store, oldApps, dataDir);
            store.AutoBackup("daily-", DateTime.Now.ToString("yyyy-MM-dd"));
            server = new MediaServer(ResolveUrl);
            lock (open) open.Add(this);
            methods = new Dictionary<string, Func<Dictionary<string, object>, object>>
            {
                ["init"] = _ => Init(),
                ["save"] = a =>
                {
                    store.Save((string)a["name"], a["data"]);
                    Tell(new Dictionary<string, object> { ["event"] = "data", ["name"] = a["name"], ["data"] = a["data"] });
                    return null;
                },
                ["openLibrary"] = a => OpenLibrary((string)a["root"]),
                ["closeLibrary"] = _ => { library?.Dispose(); library = null; return null; },
                ["pages"] = a => Current(a).Pages((string)a["path"]) ?? throw new DirectoryNotFoundException("找不到這部漫畫，可能已經移動或刪除"),
                ["folders"] = a => Current(a).Folders(),
                ["createFolder"] = a => FileMover.CreateFolder(Current(a), (string)a["parent"], (string)a["name"]),
                ["move"] = a => Change(a, m => m.Move(((IEnumerable)a["items"]).Cast<Dictionary<string, object>>()
                    .Select(i => new KeyValuePair<string, string>((string)i["path"], (string)i["dest"])))),
                ["rename"] = a => Change(a, m => m.Rename((string)a["path"], (string)a["name"])),
                ["delete"] = a => Change(a, m => m.Delete(((IEnumerable)a["paths"]).Cast<string>(), Recycle), ((IEnumerable)a["paths"]).Cast<string>()),
                ["removeFont"] = a =>
                {
                    File.Delete(FontFile((string)a["file"]) ?? throw new FileNotFoundException("找不到這個字體"));
                    TellFonts();
                    return null;
                },
                ["lostRoots"] = a => ((IEnumerable)a["roots"]).Cast<string>().Where(r => !Directory.Exists(r)).ToArray(),
                ["videoFormat"] = a => VideoFormat.Read(VideoFile(a)).Codec,
                ["keyframes"] = a => VideoFormat.Read(VideoFile(a), true).Keyframes,
                ["resolutions"] = a => Resolutions((string)a["root"], ((IEnumerable)a["items"]).Cast<Dictionary<string, object>>()),
                ["missingCovers"] = a => ((IEnumerable)a["keys"]).Cast<string>().Where(k => !HasCover(k)).ToArray(),
                ["claimCover"] = a => { lock (claimed) return !HasCover((string)a["key"]) && claimed.Add((string)a["key"]); },
                ["saveCover"] = a =>
                {
                    SaveCover((string)a["key"], (string)a["data"], (bool)a["custom"]);
                    if ((bool)a["custom"]) Tell(new Dictionary<string, object> { ["event"] = "cover", ["key"] = a["key"] });
                    return null;
                },
            };
        }

        /// <summary>通知其他視窗。</summary>
        void Tell(Dictionary<string, object> message)
        {
            var text = Json.Write(message);
            lock (open) foreach (var other in open) if (other != this) other.push(text);
        }

        void TellFonts() => Tell(new Dictionary<string, object> { ["event"] = "fonts", ["fonts"] = Fonts() });

        /// <summary>值得備份的資料：設定、標籤、觀看紀錄、使用者自己選的封面。其他（自動封面等）都可以重新產生。</summary>
        public static string UserData(string dataDir) => Path.Combine(dataDir, "UserData");
        /// <summary>自動封面、掃描結果、WebView2 的資料。刪掉也會重新產生。</summary>
        public static string CacheDir(string dataDir) => Path.Combine(UserData(dataDir), "cache");

        // ---------- 備份 ----------

        public void Export(string file) => store.Export(file, Directory.Exists(CustomCovers)
            ? Directory.GetFiles(CustomCovers, "*.jpg").ToDictionary(Path.GetFileNameWithoutExtension, f => (object)Convert.ToBase64String(File.ReadAllBytes(f)))
            : null);

        /// <summary>讀取備份檔。封面在這裡合併（已經有的不覆蓋），其他由畫面合併；先把現在的資料留一份。</summary>
        public object Import(string file)
        {
            var data = OldApps.Convert(Store.Import(file));
            store.AutoBackup("before-import-", DateTime.Now.ToString("yyyy-MM-dd-HHmmss"));
            if (data.TryGetValue("covers", out var value) && value is Dictionary<string, object> covers)
                foreach (var cover in covers)
                    if (Key.IsMatch(cover.Key) && !File.Exists(CustomCover(cover.Key)))
                        WriteFile(CustomCover(cover.Key), Convert.FromBase64String((string)cover.Value));
            data.Remove("covers");
            return data;
        }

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

        // ---------- 呼叫 ----------

        /// <summary>把檔案和資料夾丟到資源回收筒的方法，由視窗程式提供。</summary>
        public Action<string[]> Recycle;

        /// <summary>問 Windows 影片的畫質（例如 AVI、WMV），由視窗程式提供。不知道時回傳空字串。</summary>
        public Func<string, string> SystemResolution = _ => "";

        /// <summary>影片代號 → 畫質，例如 1920x1080；看不出來是空字串。現在讀不到的檔案不列出來，下次再試。</summary>
        Dictionary<string, object> Resolutions(string root, IEnumerable<Dictionary<string, object>> items)
        {
            var found = new Dictionary<string, object>();
            foreach (var item in items)
                try
                {
                    var file = VideoFile(new Dictionary<string, object> { ["root"] = root, ["path"] = item["path"] });
                    var format = VideoFormat.Read(file);
                    found[(string)item["key"]] = format.Width > 0 && format.Height > 0 ? format.Width + "x" + format.Height : SystemResolution(file);
                }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            return found;
        }

        /// <summary>可能要花一段時間，不能擋住畫面的方法。</summary>
        public static bool IsSlow(string method) => method == "move" || method == "delete" || method == "rename"
            || method == "keyframes" || method == "resolutions" || method == "checkUpdate" || method == "installUpdate";

        /// <summary>加入只有視窗程式才能做的功能，例如選擇資料夾、全螢幕。</summary>
        public void Add(string name, Func<Dictionary<string, object>, object> method) => methods[name] = method;

        public string Handle(string message)
        {
            object id = null;
            try
            {
                var request = Json.Read(message);
                id = request["id"];
                var args = request.TryGetValue("args", out var a) ? a as Dictionary<string, object> : null;
                return Reply(id, methods[(string)request["method"]](args ?? new Dictionary<string, object>()));
            }
            catch (Exception e) { return ReplyError(id, e); }
        }

        public static string Reply(object id, object result) => Json.Write(new Dictionary<string, object> { ["id"] = id, ["result"] = result });
        public static string ReplyError(object id, Exception e) => Json.Write(new Dictionary<string, object> { ["id"] = id, ["error"] = e.Message });

        object Init()
        {
            var result = new Dictionary<string, object> { ["version"] = version, ["imported"] = imported };
            imported = false; // 畫面重新載入時不用再接一次
            foreach (var name in Store.Names) result[name] = store.Load(name);
            result["fonts"] = Fonts();
            result["tab"] = StartTab;
            return result;
        }

        // ---------- 媒體庫 ----------

        object OpenLibrary(string root)
        {
            if (library == null || !string.Equals(library.Root, Path.GetFullPath(root), StringComparison.OrdinalIgnoreCase))
            {
                library?.Dispose();
                library = new Library(root, Path.Combine(CacheDir(dataDir), "library"), OnChanged) { Progress = OnProgress };
                library.Start();
            }
            return Describe(library);
        }

        void OnChanged(Library source)
        {
            if (!ReferenceEquals(source, library)) return;
            var message = Describe(source);
            message["event"] = "library";
            push(Json.Write(message));
            if (!source.Missing) CleanThumbs(source);
        }

        void OnProgress(Library source, double value)
        {
            if (!ReferenceEquals(source, library)) return;
            push(Json.Write(new Dictionary<string, object>
                { ["event"] = "progress", ["root"] = source.Root, ["value"] = value, ["folders"] = source.FoldersSeen,
                  ["comics"] = source.ComicsSeen, ["videos"] = source.VideosSeen, ["sounds"] = source.SoundsSeen }));
        }

        static Dictionary<string, object> Describe(Library l) => new Dictionary<string, object>
        {
            ["root"] = l.Root, ["id"] = l.Id, ["tree"] = l.Tree, ["scanning"] = l.Scanning, ["missing"] = l.Missing
        };

        Library Current(Dictionary<string, object> args)
        {
            var current = library;
            if (current == null || current.Root != (string)args["root"]) throw new InvalidOperationException("媒體庫已經切換");
            return current;
        }

        /// <param name="paths">只會動到這些項目時，其他正在播放的影片不受影響。</param>
        object Change(Dictionary<string, object> args, Func<FileMover, object> action, IEnumerable<string> paths = null)
        {
            var current = Current(args);
            var files = paths?.Select(current.Resolve).Where(f => f != null).ToList();
            lock (open) foreach (var window in open) window.server.ReleaseFiles(files); // 放開程式自己正在讀的影片，不然會搬不動
            try { return action(new FileMover(current)); }
            finally { current.Recheck(); }
        }

        public void Recheck() => library?.Recheck();

        /// <summary>影片的完整路徑，給視窗程式用（用其他播放器開啟、做縮圖）。</summary>
        public static string VideoFile(Dictionary<string, object> args)
        {
            var full = ItemPath(args);
            if (!Library.IsVideo(full) || !File.Exists(full)) throw new FileNotFoundException("找不到這部影片，可能已經移動或刪除");
            return full;
        }

        /// <summary>影片、漫畫或資料夾的完整路徑。觀看紀錄可能屬於沒有打開的媒體庫，所以不用 library 查。</summary>
        public static string ItemPath(Dictionary<string, object> args)
        {
            var full = Path.GetFullPath(Path.Combine((string)args["root"], ((string)args["path"]).Replace('/', Path.DirectorySeparatorChar)));
            if (!File.Exists(full) && !Directory.Exists(full)) throw new FileNotFoundException("找不到這個項目，可能已經移動或刪除");
            return full;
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

        public void Dispose()
        {
            lock (open) open.Remove(this);
            library?.Dispose();
            server.Dispose();
        }
    }
}
