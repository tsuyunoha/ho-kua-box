using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;

namespace MediaLibraryViewer
{
    /// <summary>移動、改名、刪除影片和資料夾。絕不覆蓋既有檔案；有問題的項目跳過並說明原因，其他照常處理。</summary>
    public sealed class FileMover
    {
        readonly Library library;
        readonly List<object> done = new List<object>();
        readonly List<object> failed = new List<object>();

        public FileMover(Library library) { this.library = library; }

        Dictionary<string, object> Result() => new Dictionary<string, object> { ["done"] = done, ["failed"] = failed };
        void Fail(string path, string reason) => failed.Add(new Dictionary<string, object> { ["path"] = path, ["reason"] = reason });

        /// <param name="items">每一項是（要移動的項目, 目的地資料夾），都是相對路徑。</param>
        public object Move(IEnumerable<KeyValuePair<string, string>> items)
        {
            foreach (var item in items)
            {
                var name = item.Key.Split('/').Last();
                var source = Source(item.Key);
                if (source == null) continue;
                var parent = library.Resolve(item.Value);
                if (parent == null || !Directory.Exists(parent)) { Fail(item.Key, "找不到目的地資料夾"); continue; }
                if (IsSameOrInside(parent, source)) { Fail(item.Key, "不能移到自己裡面"); continue; }
                var target = Path.Combine(parent, name);
                if (Same(target, source)) continue; // 本來就在那裡
                if (Exists(target)) { Fail(item.Key, "目的地已經有同名的項目"); continue; }

                var error = TryMove(source, target);
                if (error != null) { Fail(item.Key, error); continue; }
                done.Add(new Dictionary<string, object> { ["from"] = item.Key, ["to"] = item.Value == "" ? name : item.Value + "/" + name });
            }
            return Result();
        }

        static string TryMove(string source, string target)
        {
            for (var attempt = 1; ; attempt++)
            {
                try
                {
                    if (Directory.Exists(source)) Directory.Move(source, target); else File.Move(source, target);
                    return null;
                }
                catch (Exception e) when (e is IOException || e is UnauthorizedAccessException)
                {
                    // 剛關掉的影片要一點時間才會放開，稍等再試
                    if (attempt < 8 && Exists(source) && !Exists(target)) { Thread.Sleep(200); continue; }
                    return "無法移動，可能有其他程式正在使用（" + e.Message.Trim() + "）";
                }
            }
        }

        /// <param name="recycle">把完整路徑丟到資源回收筒。</param>
        public object Delete(IEnumerable<string> paths, Action<string[]> recycle)
        {
            var sources = new List<KeyValuePair<string, string>>();
            foreach (var path in paths)
            {
                var full = Source(path);
                if (full != null) sources.Add(new KeyValuePair<string, string>(path, full));
            }
            if (sources.Count == 0) return Result();

            string error = null;
            try { recycle(sources.Select(s => s.Value).ToArray()); }
            catch (Exception e) { error = e.Message; }

            // 以檔案實際還在不在為準
            foreach (var s in sources)
            {
                if (Exists(s.Value)) Fail(s.Key, error ?? "沒有刪除，可能有其他程式正在使用");
                else done.Add(new Dictionary<string, object> { ["from"] = s.Key });
            }
            return Result();
        }

        string Source(string path)
        {
            var full = library.Resolve(path);
            if (full == null || Same(full, library.Root)) { Fail(path, "不能處理媒體庫以外的項目"); return null; }
            if (!Exists(full)) { Fail(path, "找不到這個項目，可能已經移動或刪除"); return null; }
            return full;
        }

        static bool Exists(string full) => Directory.Exists(full) || File.Exists(full);
        static string Trim(string path) => path.TrimEnd(Path.DirectorySeparatorChar);
        static bool Same(string a, string b) => string.Equals(Trim(a), Trim(b), StringComparison.OrdinalIgnoreCase);
        static bool IsSameOrInside(string path, string folder) =>
            (Trim(path) + Path.DirectorySeparatorChar).StartsWith(Trim(folder) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase);

        /// <summary>整理使用者輸入的名稱，不能用的就說明原因。</summary>
        static string CleanName(string name)
        {
            name = (name ?? "").Trim().TrimEnd('.', ' ');
            if (name == "") throw new ArgumentException("請輸入名稱");
            if (name.IndexOfAny("\\/:*?\"<>|".ToCharArray()) >= 0 || name.Any(char.IsControl))
                throw new ArgumentException("名稱不能包含 \\ / : * ? \" < > |");
            return name;
        }

        /// <param name="name">新名稱；影片不用寫副檔名，會保留原本的。</param>
        public object Rename(string path, string name)
        {
            name = CleanName(name);
            var source = Source(path);
            if (source == null) return Result();
            source = Trim(source);
            if (File.Exists(source)) name += Path.GetExtension(source);
            var target = Path.Combine(Path.GetDirectoryName(source), name);
            string error;
            if (Same(source, target))
            {
                // 只改大小寫：Windows 當成同一個名稱，要先改成別的再改回來
                var middle = source + "~" + Guid.NewGuid().ToString("N").Substring(0, 8);
                error = TryMove(source, middle);
                if (error == null && (error = TryMove(middle, target)) != null) TryMove(middle, source);
            }
            else if (Exists(target)) error = "已經有同名的項目";
            else error = TryMove(source, target);

            if (error != null) Fail(path, error);
            else
            {
                var slash = path.LastIndexOf('/');
                done.Add(new Dictionary<string, object> { ["from"] = path, ["to"] = path.Substring(0, slash + 1) + name });
            }
            return Result();
        }

        public static string CreateFolder(Library library, string parent, string name)
        {
            name = CleanName(name);
            var folder = library.Resolve(parent);
            if (folder == null || !Directory.Exists(folder)) throw new DirectoryNotFoundException("找不到上層資料夾");
            var full = Path.Combine(folder, name);
            if (Exists(full)) throw new IOException("已經有同名的項目");
            Directory.CreateDirectory(full);
            return parent == "" ? name : parent + "/" + name;
        }
    }

    /// <summary>Windows 的資源回收筒。</summary>
    public static class RecycleBin
    {
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        struct Operation
        {
            public IntPtr Window;
            public uint Function;
            public string From;
            public string To;
            public ushort Flags;
            [MarshalAs(UnmanagedType.Bool)] public bool Aborted;
            public IntPtr Mappings;
            public string Title;
        }

        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        static extern int SHFileOperationW(ref Operation operation);

        const uint Delete = 3;
        const ushort AllowUndo = 0x40, NoConfirmation = 0x10, NoErrorUi = 0x400, WarnIfPermanent = 0x4000;

        /// <summary>不能放進資源回收筒時（例如網路磁碟），Windows 會先詢問是否永久刪除。</summary>
        public static void Send(IntPtr window, string[] paths)
        {
            var operation = new Operation
            {
                Window = window,
                Function = Delete,
                From = string.Join("\0", paths) + "\0\0",
                Flags = AllowUndo | NoConfirmation | NoErrorUi | WarnIfPermanent
            };
            var code = SHFileOperationW(ref operation);
            if (operation.Aborted) throw new OperationCanceledException("已取消刪除");
            if (code != 0) throw new IOException($"Windows 無法刪除，可能有其他程式正在使用（0x{code:X}）");
        }
    }
}
