using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;

namespace HoKuaBox
{
    /// <summary>從 GitHub 的 Release 更新程式。只在使用者按下按鈕時連線，不會動到 UserData。</summary>
    public static class Updater
    {
        public const string Restarted = "--updated";
        const string Root = "ho-kua-box", Exe = "HoKuaBox.exe", Zip = "ho-kua-box-windows-x64.zip", Work = ".update";
        /// <summary>測試時換成自己的網址。</summary>
        public static string Feed = "https://api.github.com/repos/tsuyunoha/ho-kua-box/releases/latest";
        /// <summary>程式要關閉了，不要再下載。</summary>
        public static volatile bool Stop;

        /// <returns>比現在新的版本號；已經是最新版時是 null。</returns>
        public static string Check(string current) => Newer(Latest(), current);

        static string Newer(Dictionary<string, object> release, string current)
        {
            var tag = ((string)release["tag_name"]).TrimStart('v');
            return new Version(tag) > new Version(current) ? tag : null;
        }

        static Dictionary<string, object> Latest()
        {
            try
            {
                using (var response = Get(Feed))
                using (var reader = new StreamReader(response.GetResponseStream())) return Json.Read(reader.ReadToEnd());
            }
            catch (WebException e) { throw new IOException("連不上 GitHub，請稍後再試（" + e.Message + "）"); }
        }

        static WebResponse Get(string url)
        {
            var request = (HttpWebRequest)WebRequest.Create(url);
            request.UserAgent = "HoKuaBox"; // GitHub 規定要有
            request.Timeout = request.ReadWriteTimeout = 30000;
            return request.GetResponse();
        }

        /// <summary>下載、核對、換掉檔案。完成後要重新打開程式。失敗時會換回原本的檔案。</summary>
        public static void Install(string programDir, string current, Action<double> progress)
        {
            var release = Latest();
            if (Newer(release, current) == null) throw new InvalidOperationException("已經是最新版");
            var asset = ((IEnumerable)release["assets"]).Cast<Dictionary<string, object>>().FirstOrDefault(a => (string)a["name"] == Zip)
                ?? throw new FileNotFoundException("這個版本沒有可以下載的檔案");
            var hash = asset.TryGetValue("digest", out var digest) ? digest as string : null;
            if (hash == null || !hash.StartsWith("sha256:")) throw new InvalidDataException("無法確認下載的檔案是否正確");

            var work = Path.Combine(programDir, Work);
            try
            {
                if (Directory.Exists(work)) Directory.Delete(work, true);
                Directory.CreateDirectory(work);
            }
            catch (UnauthorizedAccessException) { throw new IOException("程式的資料夾不能寫入，請到 GitHub 下載新版再覆蓋"); }
            var zip = Path.Combine(work, Zip);
            Download((string)asset["browser_download_url"], zip, Convert.ToInt64(asset["size"]), progress);
            using (var sha = SHA256.Create())
            using (var file = File.OpenRead(zip))
                if (!string.Equals(BitConverter.ToString(sha.ComputeHash(file)).Replace("-", ""), hash.Substring(7), StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("下載的檔案不完整，請再試一次");

            var extracted = Path.Combine(work, "new");
            ZipFile.ExtractToDirectory(zip, extracted);
            var source = Path.Combine(extracted, Root);
            if (!File.Exists(Path.Combine(source, Exe)) || !File.Exists(Path.Combine(source, "app", "web", "index.html")))
                throw new InvalidDataException("下載的檔案不完整，請再試一次");
            Replace(source, programDir, Path.Combine(work, "old"));
        }

        static void Download(string url, string file, long size, Action<double> progress)
        {
            try
            {
                using (var response = Get(url))
                using (var input = response.GetResponseStream())
                using (var output = File.Create(file))
                {
                    var buffer = new byte[81920];
                    long done = 0;
                    var told = DateTime.MinValue;
                    for (int n; (n = input.Read(buffer, 0, buffer.Length)) > 0;)
                    {
                        if (Stop) throw new OperationCanceledException();
                        output.Write(buffer, 0, n);
                        done += n;
                        if ((DateTime.UtcNow - told).TotalMilliseconds < 300) continue;
                        told = DateTime.UtcNow;
                        progress(Math.Min(1, (double)done / size));
                    }
                }
            }
            catch (WebException e) { throw new IOException("下載中斷，請再試一次（" + e.Message + "）"); }
        }

        /// <summary>執行中的 exe 和元件不能覆蓋，但可以搬走，所以舊的先搬到 backup，再放新的。</summary>
        static void Replace(string source, string programDir, string backup)
        {
            var added = new List<string>();
            var moved = new List<string>();
            try
            {
                var files = Files(source).Where(f => f.Split(Path.DirectorySeparatorChar)[0] != "UserData").ToList();
                // 新版已經沒有的元件也拿掉；app 以外的檔案可能是使用者自己放的，不要動
                var gone = Files(Path.Combine(programDir, "app")).Select(f => Path.Combine("app", f)).Except(files, StringComparer.OrdinalIgnoreCase);
                foreach (var file in files.Concat(gone).ToList())
                {
                    if (File.Exists(Path.Combine(programDir, file)))
                    {
                        Move(Path.Combine(programDir, file), Path.Combine(backup, file));
                        moved.Add(file);
                    }
                    if (!File.Exists(Path.Combine(source, file))) continue;
                    Move(Path.Combine(source, file), Path.Combine(programDir, file));
                    added.Add(file);
                }
            }
            catch (Exception)
            {
                foreach (var file in added) File.Delete(Path.Combine(programDir, file));
                foreach (var file in moved) Move(Path.Combine(backup, file), Path.Combine(programDir, file));
                throw;
            }
        }

        static void Move(string from, string to)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(to));
            File.Move(from, to);
        }

        static IEnumerable<string> Files(string folder) => Directory.GetFiles(folder, "*", SearchOption.AllDirectories)
            .Select(f => f.Substring(folder.Length).TrimStart(Path.DirectorySeparatorChar));

        /// <summary>刪掉上次更新留下的檔案。舊的程式可能還沒完全結束，所以多試幾次。</summary>
        public static void Clean(string programDir) => Task.Run(() =>
        {
            var work = Path.Combine(programDir, Work);
            for (var i = 0; i < 20 && Directory.Exists(work); i++)
                try { Directory.Delete(work, true); }
                catch (Exception e) when (e is IOException || e is UnauthorizedAccessException) { Thread.Sleep(500); }
        });
    }
}
