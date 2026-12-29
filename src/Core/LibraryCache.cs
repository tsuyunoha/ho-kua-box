using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;

namespace HoKuaBox
{
    /// <summary>掃描結果的快取。</summary>
    public sealed partial class Library
    {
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
    }
}
