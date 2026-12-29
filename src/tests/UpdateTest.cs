// 測試資料搬家和更新程式。用法：mono updatetest.exe 空的暫存資料夾
using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Security.Cryptography;
using System.Threading;
using HoKuaBox;

static class UpdateTest
{
    static string tmp;
    static int failed;

    static void Step(string name, Action test)
    {
        try { test(); Console.WriteLine("✓ " + name); }
        catch (Exception e) { failed++; Console.WriteLine("✗ " + name + "\n  " + e); }
    }
    static void Assert(bool ok, string what) { if (!ok) throw new Exception(what); }
    static void Throws(string text, Action action)
    {
        try { action(); } catch (Exception e) { Assert(e.Message.Contains(text), e.ToString()); return; }
        throw new Exception("應該要失敗：" + text);
    }
    static string P(params string[] parts) => Path.Combine(new[] { tmp }.Concat(parts).ToArray());
    static void Write(string text, params string[] parts) { Directory.CreateDirectory(Path.GetDirectoryName(P(parts))); File.WriteAllText(P(parts), text); }
    static string Read(params string[] parts) => File.ReadAllText(P(parts));
    static void Until(string what, Func<bool> ok) { for (var i = 0; i < 100; i++) { if (ok()) return; Thread.Sleep(50); } throw new Exception("等不到：" + what); }

    static int Main(string[] args)
    {
        tmp = args[0];
        Step("2.x 的資料搬進程式資料夾，舊的清掉", () =>
        {
            Write("[1]", "a", "old", "UserData", "tags.json");
            Write("封面", "a", "old", "UserData", "covers", "x.jpg");
            Write("縮圖", "a", "old", "thumbs", "id", "y.jpg");
            Write("掃描", "a", "old", "cache", "id-3.json");
            Write("瀏覽器", "a", "old", "webview", "z");
            Assert(DataFolder.Prepare(P("a", "app"), P("a", "old"), P("a", "spare")) == P("a", "app"), "位置");
            Assert(Read("a", "app", "UserData", "tags.json") == "[1]" && Read("a", "app", "UserData", "covers", "x.jpg") == "封面", "內容");
            Until("舊資料夾清掉", () => !Directory.Exists(P("a", "old")));
            Assert(Read("a", "app", "UserData", "cache", "thumbs", "id", "y.jpg") == "縮圖" && Read("a", "app", "UserData", "cache", "library", "id-3.json") == "掃描", "封面和掃描結果");
            Assert(!Directory.Exists(P("a", "app", "UserData.moving")), "暫存");
        });
        Step("已經有資料時不覆蓋，舊的也留著", () =>
        {
            Write("新", "b", "app", "UserData", "tags.json"); Write("舊", "b", "old", "UserData", "tags.json");
            DataFolder.Prepare(P("b", "app"), P("b", "old"), P("b", "spare"));
            Assert(Read("b", "app", "UserData", "tags.json") == "新" && Read("b", "old", "UserData", "tags.json") == "舊", "內容");
        });
        Step("上次搬到一半中斷，會重新搬", () =>
        {
            Write("[1]", "c", "old", "UserData", "tags.json"); Write("壞", "c", "app", "UserData.moving", "tags.json");
            DataFolder.Prepare(P("c", "app"), P("c", "old"), P("c", "spare"));
            Assert(Read("c", "app", "UserData", "tags.json") == "[1]", "內容");
        });
        Step("程式資料夾不能寫入時，改放備用的地方", () =>
        {
            Write("這是檔案，所以裡面不能建立資料夾", "d", "app");
            Assert(DataFolder.Prepare(P("d", "app"), P("d", "old"), P("d", "spare")) == P("d", "spare"), "位置");
            Assert(Directory.Exists(P("d", "spare", "UserData")), "資料夾");
        });

        // 假的 GitHub
        Write("新 exe", "feed", "ho-kua-box", "HoKuaBox.exe");
        Write("新畫面", "feed", "ho-kua-box", "app", "web", "index.html");
        Write("新檔案", "feed", "ho-kua-box", "app", "web", "added.js");
        Write("不該出現", "feed", "ho-kua-box", "UserData", "tags.json");
        ZipFile.CreateFromDirectory(P("feed"), P("new.zip"));
        var zip = File.ReadAllBytes(P("new.zip"));
        string hash;
        using (var sha = SHA256.Create()) hash = BitConverter.ToString(sha.ComputeHash(zip)).Replace("-", "").ToLowerInvariant();
        string tag = "v3.1.0", digest = "sha256:" + hash;
        var server = new HttpListener();
        const string site = "http://127.0.0.1:18761/";
        server.Prefixes.Add(site);
        server.Start();
        new Thread(() =>
        {
            while (true)
            {
                var c = server.GetContext();
                var body = c.Request.Url.AbsolutePath == "/zip" ? zip : System.Text.Encoding.UTF8.GetBytes(
                    "{\"tag_name\":\"" + tag + "\",\"assets\":[{\"name\":\"ho-kua-box-windows-x64.zip\",\"size\":" + zip.Length + ",\"digest\":\"" + digest + "\",\"browser_download_url\":\"" + site + "zip\"}]}");
                c.Response.OutputStream.Write(body, 0, body.Length);
                c.Response.Close();
            }
        }) { IsBackground = true }.Start();
        Updater.Feed = site;

        Action<string> program = name =>
        {
            Write("舊 exe", name, "HoKuaBox.exe"); Write("舊畫面", name, "app", "web", "index.html"); Write("舊檔案", name, "app", "web", "gone.js");
            Write("我的標籤", name, "UserData", "tags.json"); Write("我的筆記", name, "note.txt");
        };
        Action<string> untouched = name => Assert(Read(name, "HoKuaBox.exe") == "舊 exe" && Read(name, "app", "web", "index.html") == "舊畫面"
            && Read(name, "app", "web", "gone.js") == "舊檔案" && !File.Exists(P(name, "app", "web", "added.js")) && Read(name, "UserData", "tags.json") == "我的標籤", "原本的檔案");
        Step("比較版本號", () => Assert(Updater.Check("3.0.9") == "3.1.0" && Updater.Check("3.1.0") == null && Updater.Check("3.10.0") == null, "版本"));
        Step("更新：換掉程式，資料不動", () =>
        {
            program("e");
            var last = 0.0;
            Updater.Install(P("e"), "3.0.0", v => last = v);
            Assert(Read("e", "HoKuaBox.exe") == "新 exe" && Read("e", "app", "web", "index.html") == "新畫面" && Read("e", "app", "web", "added.js") == "新檔案", "新的檔案");
            Assert(!File.Exists(P("e", "app", "web", "gone.js")), "不用的檔案");
            Assert(Read("e", "UserData", "tags.json") == "我的標籤" && Read("e", "note.txt") == "我的筆記", "使用者的檔案");
            Assert(last > 0, "進度");
            Updater.Clean(P("e"));
            Until("暫存清掉", () => !Directory.Exists(P("e", ".update")));
        });
        Step("下載的檔案不對時不更新", () =>
        {
            program("f"); digest = "sha256:" + new string('0', 64);
            Throws("不完整", () => Updater.Install(P("f"), "3.0.0", _ => { })); untouched("f");
            digest = ""; Throws("無法確認", () => Updater.Install(P("f"), "3.0.0", _ => { })); untouched("f");
            digest = "sha256:" + hash;
        });
        Step("換到一半失敗時，換回原本的檔案", () =>
        {
            program("g"); Directory.CreateDirectory(P("g", "app", "web", "added.js")); // 同名的資料夾，新檔案放不進去
            try { Updater.Install(P("g"), "3.0.0", _ => { }); throw new Exception("應該要失敗"); } catch (IOException) { }
            Directory.Delete(P("g", "app", "web", "added.js"));
            untouched("g");
        });
        Step("連不上時說明原因", () => { Updater.Feed = "http://127.0.0.1:1/"; Throws("連不上 GitHub", () => Updater.Check("3.0.0")); });
        Console.WriteLine(failed == 0 ? "全部通過" : failed + " 項失敗");
        return failed == 0 ? 0 : 1;
    }
}
