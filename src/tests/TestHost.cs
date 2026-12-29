// 測試用：不開視窗，直接用標準輸入輸出呼叫 Api。只有測試會用到，不會打包進程式。
using System;
using System.IO;
using System.Text;
using HoKuaBox;

static class TestHost
{
    static void Main(string[] args)
    {
        var output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
        var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
        Action<string> send = text => { lock (output) output.WriteLine(text); };
        var api = new Api(args[0], args[1], args[2], "test", send);
        // Linux 沒有資源回收筒，改搬到測試資料夾
        var trash = Path.Combine(args[0], "trash");
        Directory.CreateDirectory(trash);
        api.Recycle = files =>
        {
            foreach (var f in files) if (Directory.Exists(f)) Directory.Move(f, Path.Combine(trash, Path.GetFileName(f))); else File.Move(f, Path.Combine(trash, Path.GetFileName(f)));
        };
        // 測試時不開選檔案的視窗，固定用同一個檔案
        var backup = Path.Combine(args[0], "..", "backup.json");
        api.Add("exportBackup", _ => { api.Export(backup); return backup; });
        api.Add("importBackup", _ => api.Import(backup));
        api.Add("importFont", _ => api.ImportFont(Path.Combine(args[0], "..", "font.ttf")));
        api.Add("background", _ => null);
        // 假裝 GitHub 上有新版
        api.Add("checkUpdate", _ => File.Exists(Path.Combine(args[0], "..", "newest")) ? null : "9.9.9");
        api.Add("installUpdate", _ => { send("{\"event\":\"update\",\"value\":0.42}"); return null; });
        // 放了 system.jpg 時，假裝 Windows 有縮圖
        var thumbnail = Path.Combine(args[0], "..", "system.jpg");
        Func<Api, Func<System.Collections.Generic.Dictionary<string, object>, object>> systemCover = target => a =>
        {
            if (!File.Exists(thumbnail)) throw new Exception("沒有縮圖");
            target.WriteCover((string)a["key"], File.ReadAllBytes(thumbnail), false);
            return new System.Collections.Generic.Dictionary<string, object> { ["duration"] = 3725.4 };
        };
        api.Add("systemCover", systemCover(api));
        // 第二個視窗：訊息前面加上 2
        Api second = null;
        api.Add("newWindow", a =>
        {
            second = new Api(args[0], args[1], args[2], "test", text => send("2" + text)) { StartTab = a["tab"] };
            second.Add("background", _ => null);
            second.Add("systemCover", systemCover(second));
            send("{\"window\":" + Json.Write(second.PageUrl) + "}");
            return null;
        });
        send("{\"page\":" + Json.Write(api.PageUrl) + "}");
        string line;
        while ((line = input.ReadLine()) != null)
        {
            if (line == "recheck") api.Recheck();
            else if (line[0] == '2') send("2" + second.Handle(line.Substring(1)));
            else send(api.Handle(line));
        }
        second?.Dispose();
        api.Dispose();
    }
}
