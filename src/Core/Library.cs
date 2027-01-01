using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace HoKuaBox
{
    /// <summary>一個媒體庫資料夾：掃描、監看變動、讀取檔案。目錄樹在 LibraryTree，快取在 LibraryCache，移動和刪除在 FileMover。</summary>
    public sealed partial class Library : IDisposable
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
        // 同一層的子資料夾同時讀，資料夾多、網路磁碟時比較快
        static readonly ParallelOptions Readers = new ParallelOptions { MaxDegreeOfParallelism = 8 };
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

        /// <summary>資料夾還在，而且一有變動就會知道，所以不用重新檢查。</summary>
        public bool Watching => watcher != null && !Missing;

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
                var rootDir = Load("", marks);
                if (rootDir != null) Visit("", rootDir, 0, marks, next, 0, 1);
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

        /// <summary>讀一個資料夾；沒有變動就沿用上次的。讀不到是 null。會在多個執行緒同時呼叫，只能讀不能改共用的資料。</summary>
        Dir Load(string rel, HashSet<string> marks)
        {
            if (disposed) return null;
            var full = FullPath(rel);
            try
            {
                var modified = Directory.GetLastWriteTimeUtc(full).Ticks;
                if (!dirs.TryGetValue(rel, out var dir) || dir.Modified != modified || marks.Contains(rel) || marks.Contains("*")
                    // 程式沒開的時候影片可能被換過，資料夾的時間不會變，所以第一次要重新看
                    || !checkedVideos && dir.Videos.Count > 0)
                    dir = Read(full, modified);
                return dir;
            }
            catch (IOException) { return null; }
            catch (UnauthorizedAccessException) { return null; }
        }

        void Visit(string rel, Dir dir, int depth, HashSet<string> marks, Dictionary<string, Dir> next, double from, double to)
        {
            if (disposed) return;
            next[rel] = dir;
            FoldersSeen++;
            if (dir.IsComic) ComicsSeen++;
            var sounds = dir.Videos.Count(v => IsSound(v.Name));
            SoundsSeen += sounds;
            VideosSeen += dir.Videos.Count - sounds;
            // 事先不知道總共有多少，所以把這一層的進度平均分給每個子資料夾
            var step = dir.Subs.Count == 0 ? 0 : (to - from) / dir.Subs.Count;
            var children = new Dir[depth < MaxDepth ? dir.Subs.Count : 0];
            Parallel.For(0, children.Length, Readers, i => children[i] = Load(Join(rel, dir.Subs[i]), marks));
            for (var i = 0; i < children.Length; i++)
                if (children[i] != null)
                    Visit(Join(rel, dir.Subs[i]), children[i], depth + 1, marks, next, from + step * i, from + step * (i + 1));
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
}
