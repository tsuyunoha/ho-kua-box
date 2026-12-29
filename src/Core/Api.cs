using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;

namespace HoKuaBox
{
    /// <summary>畫面（web 資料夾）和程式之間的溝通。網址對應檔案、封面和字體在 ApiFiles。除了 IsSlow 的方法，都在同一個執行緒呼叫。</summary>
    public sealed partial class Api : IDisposable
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
        // 切換到別的媒體庫後，之前打開過的繼續在背後監看，切回來就不用重新掃描
        readonly Dictionary<string, Library> resting = new Dictionary<string, Library>(StringComparer.OrdinalIgnoreCase);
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
                ["closeLibrary"] = a => { CloseLibrary((string)a["root"]); return null; },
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
            var full = Path.GetFullPath(root);
            if (library != null && string.Equals(library.Root, full, StringComparison.OrdinalIgnoreCase)) return Describe(library);

            var last = library;
            if (resting.TryGetValue(full, out var next)) resting.Remove(full);
            if (next != null && !next.Watching) { next.Dispose(); next = null; }
            if (next != null) library = next;
            else
            {
                library = new Library(root, Path.Combine(CacheDir(dataDir), "library"), OnChanged) { Progress = OnProgress };
                library.Start();
            }
            if (last != null) { if (last.Watching && OnFixedDrive(last.Root)) resting[last.Root] = last; else last.Dispose(); }
            return Describe(library);
        }

        /// <summary>隨身碟和網路磁碟不留著監看：會擋住退出，變動也不一定會通知。</summary>
        static bool OnFixedDrive(string root)
        {
            try { return new DriveInfo(Path.GetPathRoot(root)).DriveType == DriveType.Fixed; }
            catch (Exception e) when (e is ArgumentException || e is IOException) { return false; }
        }

        /// <summary>從清單移除時，不再監看這個媒體庫。</summary>
        void CloseLibrary(string root)
        {
            var full = Path.GetFullPath(root);
            if (resting.TryGetValue(full, out var idle)) { resting.Remove(full); idle.Dispose(); }
            if (library == null || !string.Equals(library.Root, full, StringComparison.OrdinalIgnoreCase)) return;
            library.Dispose();
            library = null;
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

        public void Dispose()
        {
            lock (open) open.Remove(this);
            library?.Dispose();
            foreach (var idle in resting.Values) idle.Dispose();
            server.Dispose();
        }
    }
}
