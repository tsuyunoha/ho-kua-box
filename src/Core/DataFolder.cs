using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;

namespace HoKuaBox
{
    /// <summary>決定資料放在哪裡，並把 2.x（媒體庫）放在 LocalAppData 的資料搬過來。</summary>
    public static class DataFolder
    {
        /// <param name="programDir">程式所在的資料夾，資料放在裡面的 UserData。</param>
        /// <param name="oldDir">2.x 放資料的地方。</param>
        /// <param name="spareDir">程式資料夾不能寫入時（例如 Program Files）改用這裡。</param>
        public static string Prepare(string programDir, string oldDir, string spareDir)
        {
            var dir = CanWrite(Api.UserData(programDir)) ? programDir : spareDir;
            var target = Api.UserData(dir);
            var old = Api.UserData(oldDir);
            var empty = !new Store(target).HasData;
            if (empty && Directory.Exists(old)) MoveUserData(old, target);
            // 已經搬完，剩下可以重新產生的。封面可能有幾千張，在背景搬，沒搬完下次再繼續
            if (Directory.Exists(oldDir) && !Directory.Exists(old)) Task.Run(() => MoveRest(oldDir, dir));
            return dir;
        }

        static bool CanWrite(string folder)
        {
            try
            {
                Directory.CreateDirectory(folder);
                var file = Path.Combine(folder, "write-test.tmp");
                File.WriteAllText(file, "");
                File.Delete(file);
                return true;
            }
            catch (IOException) { return false; }
            catch (UnauthorizedAccessException) { return false; }
        }

        /// <summary>先複製到旁邊並核對，全部成功才換上去、刪掉舊的。中途失敗時舊的都還在，下次會重來。</summary>
        static void MoveUserData(string old, string target)
        {
            var temp = target + ".moving";
            if (Directory.Exists(temp)) Directory.Delete(temp, true);
            Copy(old, temp);
            foreach (var file in Files(old))
                if (!File.ReadAllBytes(Path.Combine(old, file)).SequenceEqual(File.ReadAllBytes(Path.Combine(temp, file))))
                    throw new IOException("資料沒有完整複製：" + file);
            Directory.Delete(target, true); // 這時候是空的
            Directory.Move(temp, target);
            try { Directory.Delete(old, true); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }

        static void MoveRest(string oldDir, string dir)
        {
            try
            {
                Copy(Path.Combine(oldDir, "thumbs"), Path.Combine(Api.CacheDir(dir), "thumbs"));
                Copy(Path.Combine(oldDir, "cache"), Path.Combine(Api.CacheDir(dir), "library"));
                Directory.Delete(oldDir, true);
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }

        static string[] Files(string folder) => Directory.GetFiles(folder, "*", SearchOption.AllDirectories)
            .Select(f => f.Substring(folder.Length).TrimStart(Path.DirectorySeparatorChar)).ToArray();

        static void Copy(string from, string to)
        {
            if (!Directory.Exists(from)) return;
            foreach (var file in Files(from))
            {
                var copy = Path.Combine(to, file);
                if (File.Exists(copy)) continue;
                Directory.CreateDirectory(Path.GetDirectoryName(copy));
                // 複製到一半關掉程式時，不會留下不完整的檔案
                File.Copy(Path.Combine(from, file), copy + ".tmp", true);
                File.Move(copy + ".tmp", copy);
            }
        }
    }
}
