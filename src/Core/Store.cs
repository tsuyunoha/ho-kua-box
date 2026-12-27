using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;

namespace HoKuaBox
{
    public static class Json
    {
        static JavaScriptSerializer New() => new JavaScriptSerializer { MaxJsonLength = int.MaxValue, RecursionLimit = 200 };
        public static string Write(object value) => New().Serialize(value);
        public static Dictionary<string, object> Read(string text) => New().Deserialize<Dictionary<string, object>>(text);
        public static object ReadAny(string text) => New().DeserializeObject(text);
    }

    /// <summary>設定、標籤、觀看紀錄、影片長度、指定的資料夾封面。每種一個 JSON 檔，並保留一份上一版 (.bak)。</summary>
    public sealed class Store
    {
        public static readonly string[] Names = { "settings", "tags", "history", "durations", "resolutions", "folderCovers" };
        const string App = "ho-kua-box";
        static readonly string[] Readable = { App, "media-library-viewer", "comic-library-viewer", "video-library-viewer" };
        const int KeepBackups = 10;
        readonly string folder;

        public Store(string folder)
        {
            this.folder = folder;
            Directory.CreateDirectory(folder);
        }

        /// <summary>已經用過了，不是第一次打開。</summary>
        public bool HasData => Array.Exists(Names, n => File.Exists(Path.Combine(folder, n + ".json")));

        public object Load(string name) => Load(folder, name);

        public static object Load(string folder, string name)
        {
            var file = Path.Combine(folder, name + ".json");
            foreach (var path in new[] { file, file + ".bak" })
            {
                try { if (File.Exists(path)) return Json.ReadAny(File.ReadAllText(path, Encoding.UTF8)); }
                catch (Exception) { /* 檔案損壞時改讀備份 */ }
            }
            return null;
        }

        public void Save(string name, object data)
        {
            if (Array.IndexOf(Names, name) < 0) throw new ArgumentException("未知的資料名稱");
            WriteAtomic(Path.Combine(folder, name + ".json"), Json.Write(data), true);
        }

        // ---------- 備份 ----------

        /// <summary>把設定、標籤、觀看紀錄存成一個檔案。covers 是使用者自己選的封面（代號 → Base64），每天的自動備份不包含。</summary>
        public void Export(string file, Dictionary<string, object> covers = null)
        {
            var all = new Dictionary<string, object> { ["app"] = App, ["format"] = 1, ["date"] = DateTime.Now.ToString("yyyy-MM-dd HH:mm") };
            foreach (var name in new[] { "settings", "tags", "history", "folderCovers" }) all[name] = Load(name);
            if (covers != null) all["covers"] = covers;
            WriteAtomic(file, Json.Write(all), false);
        }

        public static Dictionary<string, object> Import(string file)
        {
            Dictionary<string, object> all = null;
            try { all = Json.Read(File.ReadAllText(file, Encoding.UTF8)); }
            catch (ArgumentException) { }
            catch (InvalidOperationException) { }
            if (all == null || !all.TryGetValue("app", out var app) || Array.IndexOf(Readable, app as string) < 0) throw new InvalidDataException("這不是好看櫃的備份檔");
            return all;
        }

        /// <summary>在 backups 資料夾留一份。同名的不覆蓋，每種只保留最近幾份。</summary>
        public void AutoBackup(string prefix, string stamp)
        {
            try
            {
                if (!File.Exists(Path.Combine(folder, "tags.json")) && !File.Exists(Path.Combine(folder, "history.json"))
                    && !File.Exists(Path.Combine(folder, "folderCovers.json"))) return;
                var backups = Path.Combine(folder, "backups");
                var file = Path.Combine(backups, prefix + stamp + ".json");
                if (File.Exists(file)) return;
                Export(file);
                var old = Directory.GetFiles(backups, prefix + "*.json");
                Array.Sort(old, StringComparer.Ordinal);
                for (var i = 0; i < old.Length - KeepBackups; i++) File.Delete(old[i]);
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }

        /// <summary>先寫暫存檔再替換，寫到一半當機也不會弄壞原本的檔案。</summary>
        public static void WriteAtomic(string file, string text, bool backup)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(file));
            var temp = file + ".tmp";
            File.WriteAllText(temp, text, new UTF8Encoding(false));
            if (File.Exists(file)) File.Replace(temp, file, backup ? file + ".bak" : null);
            else File.Move(temp, file);
        }
    }
}
