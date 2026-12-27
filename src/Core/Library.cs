using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

namespace MediaLibraryViewer
{
    /// <summary>一個媒體庫資料夾：掃描、監看變動、產生目錄樹。這裡只讀取，移動和刪除在 FileMover。</summary>
    public sealed class Library : IDisposable
    {
        sealed class Video { public string Name, Key; public long Size; }

        sealed class Dir
        {
            public long Modified;
            public int Images;
            public string Cover;
            public long Stamp;
            public List<string> Subs = new List<string>();
            public List<Video> Videos = new List<Video>();

            /// <summary>圖片要不要當成一部漫畫。和影片放在一起的少數幾張圖通常是海報，不列出來。</summary>
            public bool IsComic => Images > 0 && (Videos.Count == 0 || Images >= PosterLimit);
        }

        const int PosterLimit = 5;

        const int MaxDepth = 16;
        static readonly HashSet<string> ImageExts = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            { ".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".avif" };
        static readonly HashSet<string> VideoExts = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                ".mp4", ".m4v", ".mkv", ".webm", ".avi", ".mov", ".wmv", ".flv"
            };
        static readonly HashSet<string> SoundExts = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            { ".mp3", ".m4a", ".flac", ".wav", ".ogg", ".opus", ".aac" };

        public readonly string Root;
        public readonly string Id;
        readonly string cacheFile, oldCacheFile;
        readonly Action<Library> changed;
        readonly object scanLock = new object();
        readonly object dirtyLock = new object();
        readonly HashSet<string> dirty = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        readonly Timer timer;
        Dictionary<string, Dir> dirs = new Dictionary<string, Dir>(StringComparer.OrdinalIgnoreCase);
        FileSystemWatcher watcher;
        DateTime firstDirty = DateTime.MaxValue;
        volatile bool disposed;
        bool checkedVideos;

        /// <summary>目錄樹；還沒掃描過時是 null。</summary>
        public volatile Dictionary<string, object> Tree;
        public volatile bool Scanning = true;
        public volatile bool Missing;

        /// <summary>第一次建立時的進度：完成比例（0 到 1）。</summary>
        public Action<Library, double> Progress;
        /// <summary>這次檢查到目前為止找到的數量。</summary>
        public int FoldersSeen { get; private set; }
        public int ComicsSeen { get; private set; }
        public int VideosSeen { get; private set; }
        public int SoundsSeen { get; private set; }
        DateTime lastProgress;
        string lastTree;

        public Library(string root, string cacheDir, Action<Library> changed)
        {
            Root = Path.GetFullPath(root);
            Id = Hash(Root.ToLowerInvariant());
            cacheFile = Path.Combine(cacheDir, Id + "-3.json");
            oldCacheFile = Path.Combine(cacheDir, Id + "-2.json"); // 2.5 以前，沒有記錄檔案大小
            this.changed = changed;
            timer = new Timer(_ => Scan(), null, Timeout.Infinite, Timeout.Infinite);
            LoadCache();
        }

        public void Start()
        {
            StartWatcher();
            timer.Change(0, Timeout.Infinite);
        }

        /// <summary>重新檢查。網路磁碟等不會通知變動的地方，靠視窗切回來時呼叫這個。</summary>
        public void Recheck()
        {
            if (disposed) return;
            if (watcher == null) StartWatcher();
            try { timer.Change(0, Timeout.Infinite); } catch (ObjectDisposedException) { }
        }

        // ---------- 監看 ----------

        void StartWatcher()
        {
            try
            {
                if (!Directory.Exists(Root)) return;
                var w = new FileSystemWatcher(Root)
                {
                    IncludeSubdirectories = true,
                    NotifyFilter = NotifyFilters.FileName | NotifyFilters.DirectoryName | NotifyFilters.LastWrite | NotifyFilters.Size,
                    InternalBufferSize = 65536
                };
                w.Created += (s, e) => Mark(e.FullPath);
                w.Deleted += (s, e) => Mark(e.FullPath);
                w.Changed += (s, e) => Mark(e.FullPath);
                w.Renamed += (s, e) => { Mark(e.OldFullPath); Mark(e.FullPath); };
                w.Error += (s, e) =>
                {
                    // 變動太多來不及記錄，或磁碟被拔除：重建監看並完整檢查
                    try { w.Dispose(); } catch { }
                    if (ReferenceEquals(watcher, w)) watcher = null;
                    if (disposed) return;
                    StartWatcher();
                    lock (dirtyLock) dirty.Add("*");
                    timer.Change(1000, Timeout.Infinite);
                };
                w.EnableRaisingEvents = true;
                watcher = w;
            }
            catch { watcher = null; }
        }

        void Mark(string full)
        {
            if (disposed) return;
            var rel = Relative(full);
            lock (dirtyLock)
            {
                dirty.Add(rel);
                dirty.Add(ParentOf(rel));
                var now = DateTime.UtcNow;
                if (firstDirty == DateTime.MaxValue) firstDirty = now;
                // 複製大量檔案時，等安靜 0.7 秒再掃描，但最多等 3 秒
                var wait = Math.Min(700, Math.Max(0, 3000 - (now - firstDirty).TotalMilliseconds));
                timer.Change((int)wait, Timeout.Infinite);
            }
        }

        // ---------- 掃描 ----------

        void Scan()
        {
            if (disposed) return;
            if (!Monitor.TryEnter(scanLock)) { timer.Change(500, Timeout.Infinite); return; }
            try
            {
                HashSet<string> marks;
                lock (dirtyLock)
                {
                    marks = new HashSet<string>(dirty, StringComparer.OrdinalIgnoreCase);
                    dirty.Clear();
                    firstDirty = DateTime.MaxValue;
                }

                if (!Directory.Exists(Root))
                {
                    var notify = !Missing || Scanning;
                    Missing = true;
                    Scanning = false;
                    if (notify) changed(this);
                    return;
                }

                var next = new Dictionary<string, Dir>(StringComparer.OrdinalIgnoreCase);
                FoldersSeen = ComicsSeen = VideosSeen = SoundsSeen = 0;
                Visit("", 0, marks, next, 0, 1);
                if (disposed) return;

                dirs = next;
                checkedVideos = true;
                var tree = Build("", RootName(), 0) ?? Folder(RootName(), "", new List<object>());
                var json = Json.Write(tree);
                var notifyChange = json != lastTree || Scanning || Missing;
                if (json != lastTree || !File.Exists(cacheFile)) SaveCache();
                lastTree = json;
                Tree = tree;
                Scanning = false;
                Missing = false;
                if (notifyChange) changed(this);
            }
            catch (Exception)
            {
                // 掃描途中資料夾被移走等情況：稍後再試一次
                if (!disposed) timer.Change(2000, Timeout.Infinite);
            }
            finally { Monitor.Exit(scanLock); }
        }

        void Visit(string rel, int depth, HashSet<string> marks, Dictionary<string, Dir> next, double from, double to)
        {
            if (disposed || depth > MaxDepth) return;
            var full = FullPath(rel);
            Dir dir;
            try
            {
                var modified = Directory.GetLastWriteTimeUtc(full).Ticks;
                if (!dirs.TryGetValue(rel, out dir) || dir.Modified != modified || marks.Contains(rel) || marks.Contains("*")
                    // 程式沒開的時候影片可能被換過，資料夾的時間不會變，所以第一次要重新看
                    || !checkedVideos && dir.Videos.Count > 0)
                    dir = Read(full, modified);
            }
            catch (IOException) { return; }
            catch (UnauthorizedAccessException) { return; }

            next[rel] = dir;
            FoldersSeen++;
            if (dir.IsComic) ComicsSeen++;
            var sounds = dir.Videos.Count(v => IsSound(v.Name));
            SoundsSeen += sounds;
            VideosSeen += dir.Videos.Count - sounds;
            // 事先不知道總共有多少，所以把這一層的進度平均分給每個子資料夾
            var step = dir.Subs.Count == 0 ? 0 : (to - from) / dir.Subs.Count;
            for (var i = 0; i < dir.Subs.Count; i++)
                Visit(Join(rel, dir.Subs[i]), depth + 1, marks, next, from + step * i, from + step * (i + 1));
            Report(to);
        }

        void Report(double value)
        {
            var now = DateTime.UtcNow;
            if (!Scanning || disposed || (now - lastProgress).TotalMilliseconds < 150) return;
            lastProgress = now;
            Progress?.Invoke(this, value);
        }

        static Dir Read(string full, long modified)
        {
            var dir = new Dir { Modified = modified };
            FileInfo cover = null;
            foreach (var info in new DirectoryInfo(full).EnumerateFileSystemInfos())
            {
                if ((info.Attributes & (FileAttributes.Hidden | FileAttributes.System)) != 0) continue;
                if (info is DirectoryInfo) { dir.Subs.Add(info.Name); continue; }
                if (IsVideo(info.Name))
                    // 代號只看大小和修改時間，所以移動或改名後，封面、標籤和觀看紀錄還認得出來
                    dir.Videos.Add(new Video { Name = info.Name, Size = ((FileInfo)info).Length, Key = Hash(((FileInfo)info).Length + "|" + info.LastWriteTimeUtc.Ticks) });
                if (!IsImage(info.Name)) continue;
                dir.Images++;
                if (cover == null || NaturalOrder.Instance.Compare(info.Name, cover.Name) < 0) cover = (FileInfo)info;
            }
            dir.Subs.Sort(NaturalOrder.Instance);
            dir.Videos.Sort((a, b) => NaturalOrder.Instance.Compare(a.Name, b.Name));
            if (cover != null)
            {
                dir.Cover = cover.Name;
                dir.Stamp = cover.LastWriteTimeUtc.Ticks ^ cover.Length;
            }
            return dir;
        }

        // 節點的欄位：n 名稱、p 相對路徑、c 是漫畫、g 頁數、m 是影片、s 影片的檔案大小、v 封面取自哪個檔案、t 封面代號、k 子項目（有 k 的是資料夾）、e 裡面沒有漫畫也沒有影片
        Dictionary<string, object> Build(string rel, string name, int depth)
        {
            if (depth > MaxDepth || !dirs.TryGetValue(rel, out var dir)) return null;
            var folders = new List<object>();
            var comics = new List<object>();
            var hasItems = false;
            foreach (var sub in dir.Subs)
            {
                var child = Build(Join(rel, sub), sub, depth + 1);
                if (child == null) continue;
                hasItems |= !child.ContainsKey("e");
                (child.ContainsKey("k") ? folders : comics).Add(child);
            }

            if (dir.IsComic)
            {
                var self = new Dictionary<string, object>
                {
                    ["n"] = name, ["p"] = rel, ["c"] = 1, ["g"] = dir.Images,
                    ["v"] = Join(rel, dir.Cover),
                    ["t"] = Id + "/" + Hash(name + "/" + dir.Cover + "|" + dir.Stamp)
                };
                // 最上層資料夾一定要當成目錄，不然沒有地方可以列出來
                if (!hasItems && dir.Videos.Count == 0 && rel != "") return self;
                comics.Insert(0, self);
                hasItems = true;
            }

            folders.AddRange(comics);
            foreach (var video in dir.Videos)
            {
                hasItems = true;
                var path = Join(rel, video.Name);
                folders.Add(new Dictionary<string, object>
                    { ["n"] = Path.GetFileNameWithoutExtension(video.Name), ["p"] = path, ["m"] = 1, ["v"] = path, ["t"] = Id + "/" + video.Key, ["s"] = video.Size });
            }
            var node = Folder(name, rel, folders);
            if (!hasItems) node["e"] = 1;
            return node;
        }

        static Dictionary<string, object> Folder(string name, string rel, List<object> children)
        {
            var node = new Dictionary<string, object> { ["n"] = name, ["p"] = rel, ["k"] = children };
            var first = children.Cast<Dictionary<string, object>>().FirstOrDefault(c => c.ContainsKey("t"));
            if (first != null)
            {
                node["v"] = first["v"];
                node["t"] = first["t"];
            }
            return node;
        }

        /// <summary>可以當移動目的地的資料夾：除了漫畫本身以外的都可以，包含空的。</summary>
        public List<string> Folders() => dirs.Where(d => d.Key != "" && (d.Value.Images == 0 || d.Value.Videos.Count > 0)).Select(d => d.Key).ToList();

        /// <summary>某一話的所有頁面檔名，依檔名順序。</summary>
        public List<string> Pages(string rel)
        {
            var full = Resolve(rel);
            if (full == null || !Directory.Exists(full)) return null;
            var list = new DirectoryInfo(full).EnumerateFiles()
                .Where(f => (f.Attributes & (FileAttributes.Hidden | FileAttributes.System)) == 0 && IsImage(f.Name))
                .Select(f => f.Name).ToList();
            list.Sort(NaturalOrder.Instance);
            return list;
        }

        /// <summary>把相對路徑轉成完整路徑；跑出媒體庫範圍的一律回傳 null。</summary>
        public string Resolve(string rel)
        {
            try
            {
                var full = Path.GetFullPath(FullPath(rel ?? ""));
                var root = Root.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
                return (full.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar)
                    .StartsWith(root, StringComparison.OrdinalIgnoreCase) ? full : null;
            }
            catch { return null; }
        }

        public static bool IsImage(string name) => ImageExts.Contains(Path.GetExtension(name));

        /// <summary>音樂先和影片用同一種方式處理。</summary>
        public static bool IsVideo(string name) => VideoExts.Contains(Path.GetExtension(name)) || IsSound(name);

        static bool IsSound(string name) => SoundExts.Contains(Path.GetExtension(name));

        // ---------- 快取：下次開啟時先顯示上次的書庫，再於背景檢查 ----------

        void LoadCache()
        {
            try
            {
                var file = File.Exists(cacheFile) ? cacheFile : oldCacheFile;
                if (!File.Exists(file)) return;
                if (file == oldCacheFile) dirty.Add("*"); // 先顯示舊的，再把每個資料夾重新看一次
                var data = Json.Read(File.ReadAllText(file, Encoding.UTF8));
                foreach (var pair in data)
                {
                    var a = ((IEnumerable)pair.Value).Cast<object>().ToArray();
                    dirs[pair.Key] = new Dir
                    {
                        Modified = long.Parse((string)a[0]), Images = Convert.ToInt32(a[1]), Cover = (string)a[2],
                        Stamp = long.Parse((string)a[3]), Subs = ((IEnumerable)a[4]).Cast<string>().ToList(),
                        Videos = ((IEnumerable)a[5]).Cast<object[]>().Select(v => new Video { Name = (string)v[0], Key = (string)v[1], Size = v.Length > 2 ? Convert.ToInt64(v[2]) : 0 }).ToList()
                    };
                }
                Tree = Build("", RootName(), 0);
                if (Tree != null) lastTree = Json.Write(Tree);
            }
            catch
            {
                dirs = new Dictionary<string, Dir>(StringComparer.OrdinalIgnoreCase);
                Tree = null;
            }
        }

        void SaveCache()
        {
            try
            {
                var data = dirs.ToDictionary(p => p.Key, p => (object)new object[]
                    { p.Value.Modified.ToString(), p.Value.Images, p.Value.Cover, p.Value.Stamp.ToString(), p.Value.Subs,
                      p.Value.Videos.Select(v => new object[] { v.Name, v.Key, v.Size }).ToArray() });
                Store.WriteAtomic(cacheFile, Json.Write(data), false);
                File.Delete(oldCacheFile);
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }

        // ---------- 工具 ----------

        string RootName()
        {
            var name = Path.GetFileName(Root.TrimEnd(Path.DirectorySeparatorChar));
            return string.IsNullOrEmpty(name) ? Root : name;
        }

        string FullPath(string rel) => rel == "" ? Root : Path.Combine(Root, rel.Replace('/', Path.DirectorySeparatorChar));

        string Relative(string full)
        {
            var root = Root.TrimEnd(Path.DirectorySeparatorChar);
            return full.Length <= root.Length ? "" : full.Substring(root.Length + 1).Replace(Path.DirectorySeparatorChar, '/');
        }

        static string Join(string rel, string name) => rel == "" ? name : rel + "/" + name;

        static string ParentOf(string rel)
        {
            var i = rel.LastIndexOf('/');
            return i < 0 ? "" : rel.Substring(0, i);
        }

        static string Hash(string text)
        {
            using (var sha = SHA256.Create())
                return string.Concat(sha.ComputeHash(Encoding.UTF8.GetBytes(text)).Take(8).Select(b => b.ToString("x2")));
        }

        public void Dispose()
        {
            disposed = true;
            timer.Dispose();
            try { watcher?.Dispose(); } catch { }
        }
    }

    /// <summary>和 Windows 檔案總管相同的排序，例如 2 排在 10 前面。</summary>
    public sealed class NaturalOrder : IComparer<string>
    {
        public static readonly NaturalOrder Instance = new NaturalOrder();
        static readonly bool Windows = Environment.OSVersion.Platform == PlatformID.Win32NT;

        [DllImport("shlwapi.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
        static extern int StrCmpLogicalW(string a, string b);

        public int Compare(string a, string b)
        {
            var result = Windows ? StrCmpLogicalW(a, b) : Portable(a, b);
            return result != 0 ? result : string.CompareOrdinal(a, b);
        }

        static int Portable(string a, string b)
        {
            int i = 0, j = 0;
            while (i < a.Length && j < b.Length)
            {
                if (IsDigit(a[i]) && IsDigit(b[j]))
                {
                    var x = Number(a, ref i);
                    var y = Number(b, ref j);
                    if (x.Length != y.Length) return x.Length - y.Length;
                    var c = string.CompareOrdinal(x, y);
                    if (c != 0) return c;
                }
                else
                {
                    var c = char.ToLowerInvariant(a[i++]).CompareTo(char.ToLowerInvariant(b[j++]));
                    if (c != 0) return c;
                }
            }
            return (a.Length - i) - (b.Length - j);
        }

        static bool IsDigit(char c) => c >= '0' && c <= '9';

        static string Number(string s, ref int i)
        {
            var start = i;
            while (i < s.Length && IsDigit(s[i])) i++;
            return s.Substring(start, i - start).TrimStart('0');
        }
    }
}
