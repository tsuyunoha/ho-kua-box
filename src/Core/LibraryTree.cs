using System.Collections.Generic;
using System.IO;
using System.Linq;

namespace HoKuaBox
{
    /// <summary>把掃描結果變成畫面用的目錄樹。</summary>
    public sealed partial class Library
    {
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
    }
}
