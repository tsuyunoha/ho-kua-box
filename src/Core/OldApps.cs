using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading.Tasks;

namespace HoKuaBox
{
    /// <summary>接手合併前的兩個程式（漫畫閱讀器、影片庫）的資料。只複製，不會更動或刪除舊程式的檔案。</summary>
    static class OldApps
    {
        const string Comic = "comic-library-viewer", Video = "video-library-viewer";

        /// <summary>第一次打開時，把兩邊的標籤、紀錄、設定、封面複製過來。回傳有沒有找到舊資料。</summary>
        public static bool CopyTo(Store store, string oldApps, string dataDir)
        {
            if (store.HasData) return false;
            var all = new List<Dictionary<string, object>>();
            var thumbs = new List<KeyValuePair<string, string>>();
            // 兩邊都有的設定（主題、字體等）用漫畫閱讀器的，所以影片庫先放
            foreach (var app in new[] { Video, Comic })
            {
                var old = Path.Combine(oldApps, app);
                var user = Path.Combine(old, "UserData");
                var data = Load(app, new[] { user, old });
                if (data == null) continue;
                all.Add(Convert(data));
                foreach (var name in new[] { "fonts" }.Concat(app == Video ? new[] { "covers" } : new string[0]))
                    CopyFiles(Path.Combine(user, name), Path.Combine(dataDir, "UserData", name));
                if (app == Video) CopyFiles(Path.Combine(old, "my-covers"), Path.Combine(dataDir, "UserData", "covers"));
                CopyFile(Path.Combine(user, "window.json"), Path.Combine(dataDir, "UserData", "window.json"));
                thumbs.Add(new KeyValuePair<string, string>(Path.Combine(old, app == Video ? "covers" : "thumbs"), Path.Combine(Api.CacheDir(dataDir), "thumbs")));
            }
            if (all.Count == 0) return false;

            var settings = new Dictionary<string, object>();
            foreach (var item in all.Select(a => Part(a, "settings")).OfType<Dictionary<string, object>>())
            {
                var roots = List(settings, "roots").Concat(List(item, "roots")).Distinct().ToArray();
                foreach (var pair in item) settings[pair.Key] = pair.Value;
                settings["roots"] = roots;
            }
            foreach (var name in new[] { "tags", "folderCovers", "history" }) store.Save(name, all.SelectMany(a => List(a, name)).ToArray());
            store.Save("durations", all.Select(a => Part(a, "durations")).FirstOrDefault(d => d != null) ?? new Dictionary<string, object>());
            store.Save("settings", settings);
            // 做好的封面可能有幾千張，在背景慢慢複製；沒有複製到的，看到時會重新做
            Task.Run(() =>
            {
                foreach (var pair in thumbs)
                    if (Directory.Exists(pair.Key))
                        foreach (var folder in Directory.GetDirectories(pair.Key)) CopyFiles(folder, Path.Combine(pair.Value, Path.GetFileName(folder)));
            });
            return true;
        }

        static Dictionary<string, object> Load(string app, string[] folders)
        {
            var data = new Dictionary<string, object> { ["app"] = app };
            foreach (var name in new[] { "settings", "tags", "history", "durations", app == Comic ? "covers" : "folderCovers", "bookmarks" })
                foreach (var folder in folders)
                {
                    var value = Store.Load(folder, name);
                    if (value == null) continue;
                    data[name] = value;
                    break;
                }
            return data.Count > 1 ? data : null;
        }

        /// <summary>把舊程式的資料（或備份檔）換成現在的格式；已經是現在格式的不變。</summary>
        public static Dictionary<string, object> Convert(Dictionary<string, object> data)
        {
            var app = Part(data, "app") as string;
            if (app != Comic && app != Video) return data;
            // 最早的版本是書籤，變成「書籤」這個標籤
            if (Part(data, "tags") == null)
                data["tags"] = List(data, "bookmarks").OfType<Dictionary<string, object>>().Where(b => !string.IsNullOrEmpty(Part(b, "path") as string))
                    .Select(b => { b["tags"] = new object[] { "書籤" }; return (object)b; }).ToArray();
            data.Remove("bookmarks");
            if (app == Comic)
            {
                // 漫畫閱讀器的 covers 是指定的資料夾封面；現在這個名稱是使用者自己選的封面圖
                data["folderCovers"] = Part(data, "covers");
                data.Remove("covers");
                return data;
            }
            foreach (var item in List(data, "tags").Concat(List(data, "history")).OfType<Dictionary<string, object>>())
            {
                if (Part(item, "id") is string id && Part(item, "key") is string key) item["thumb"] = id + "/" + key;
                item.Remove("id");
                item.Remove("key");
            }
            foreach (var item in List(data, "history").OfType<Dictionary<string, object>>()) item["video"] = true;
            if (Part(data, "settings") is Dictionary<string, object> settings)
                foreach (var name in new[] { new[] { "card", "videoCard" }, new[] { "columns", "videoColumns" } })
                {
                    if (!settings.TryGetValue(name[0], out var value)) continue;
                    settings[name[1]] = value;
                    settings.Remove(name[0]);
                }
            return data;
        }

        static object Part(Dictionary<string, object> data, string name) => data.TryGetValue(name, out var value) ? value : null;
        static IEnumerable<object> List(Dictionary<string, object> data, string name) =>
            Part(data, name) is IEnumerable list && !(list is string) && !(list is IDictionary) ? list.Cast<object>() : Enumerable.Empty<object>();

        static void CopyFiles(string from, string to)
        {
            if (!Directory.Exists(from)) return;
            foreach (var file in Directory.GetFiles(from)) CopyFile(file, Path.Combine(to, Path.GetFileName(file)));
        }

        static void CopyFile(string from, string to)
        {
            try
            {
                if (!File.Exists(from) || File.Exists(to)) return;
                Directory.CreateDirectory(Path.GetDirectoryName(to));
                File.Copy(from, to);
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }
}
