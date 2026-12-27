using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace HoKuaBox
{
    /// <summary>主視窗。畫面用 Windows 內建的 WebView2 顯示，檔案由這個程式讀取，不需要瀏覽器授權。</summary>
    sealed class MainForm : Form
    {
        // 啟動時先用上次主題的底色，才不會閃一下。顏色由畫面存在設定裡
        static readonly Color StartColor = ReadStartColor();
        static Color ReadStartColor()
        {
            try { return ColorTranslator.FromHtml((string)Program.ReadSettings(out _)["background"]); }
            catch (Exception) { return Color.FromArgb(35, 38, 36); }
        }

        readonly WebView2 view = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = StartColor };
        // 第一次執行時 WebView2 要準備幾秒，先告訴使用者程式有在動
        readonly Label starting = new Label
        {
            Dock = DockStyle.Fill, Text = Messages.Starting, TextAlign = ContentAlignment.MiddleCenter,
            ForeColor = Color.FromArgb(150, 147, 140), Font = new Font("Microsoft JhengHei UI", 13)
        };
        readonly Api api;
        readonly string windowFile = Path.Combine(Api.UserData(Program.DataDir), "window.json");
        readonly Fullscreen fullscreen;
        IntPtr window;
        DateTime lastCheck = DateTime.UtcNow;

        // 所有視窗共用同一個 WebView2，新的視窗才會很快打開。元件的位置只能在最前面指定一次，再指定會出錯
        static Task<CoreWebView2Environment> environment;
        static Task<CoreWebView2Environment> SharedEnvironment()
        {
            if (environment != null) return environment;
            CoreWebView2Environment.SetLoaderDllFolderPath(Program.AppDir);
            return environment = CoreWebView2Environment.CreateAsync(null, Path.Combine(Api.CacheDir(Program.DataDir), "webview"),
                new CoreWebView2EnvironmentOptions("--autoplay-policy=no-user-gesture-required"));
        }

        /// <param name="tab">從其他視窗拖出來的分頁；一般啟動時是 null。</param>
        /// <param name="size">從其他視窗拖出來時，用那個視窗的大小。</param>
        public MainForm(object tab = null, Size size = default)
        {
            fullscreen = new Fullscreen(this);
            Text = Messages.Title;
            BackColor = StartColor;
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            MinimumSize = new Size(640, 480);
            StartPosition = FormStartPosition.CenterScreen;
            if (tab == null) RestoreWindow(); else FollowMouse(size);
            Controls.Add(view);
            Controls.Add(starting);
            starting.BringToFront();

            api = new Api(Program.DataDir, Path.Combine(Program.AppDir, "web"),
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), Program.Version, Push);
            api.StartTab = tab;
            api.Add("newWindow", a =>
            {
                var bounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
                BeginInvoke(new Action(() => Program.Open(new MainForm(a["tab"], bounds.Size))));
                return null;
            });
            api.Add("fullscreen", a => { SetFullscreen((bool)a["on"]); return null; });
            // 全螢幕時畫面自己的標題列。先回答畫面再關閉
            api.Add("closeWindow", _ => { BeginInvoke(new Action(Close)); return null; });
            api.Add("minimizeWindow", _ => { WindowState = FormWindowState.Minimized; return null; });
            api.Add("pickFolder", a => Native.PickFolder(this, (string)a["title"]));
            api.Add("exportBackup", a => ExportBackup((string)a["title"]));
            api.Add("importBackup", a => ImportBackup((string)a["title"]));
            api.Add("importFont", a => ImportFont((string)a["title"]));
            api.Add("background", a => { SetBackground(ColorTranslator.FromHtml((string)a["color"])); return null; });
            api.Add("openUserData", _ => { Process.Start("explorer.exe", "\"" + Api.UserData(Program.DataDir) + "\""); return null; });
            api.Add("openExternal", a => { using (Process.Start(new ProcessStartInfo(Api.VideoFile(a)) { UseShellExecute = true })) return null; });
            // 直接打開 Microsoft Store 裡的 HEVC 視訊延伸模組：裝置製造商提供的免費版，或付費版
            api.Add("openHevcStore", a =>
            {
                var id = (bool)a["paid"] ? "9NMZLZ57R3T7" : "9N4WGH0Z6VHQ";
                using (Process.Start(new ProcessStartInfo("ms-windows-store://pdp/?ProductId=" + id) { UseShellExecute = true })) return null;
            });
            api.Add("openChrome", a =>
            {
                var chrome = Native.ChromePath() ?? throw new FileNotFoundException("找不到 Chrome");
                using (Process.Start(chrome, "\"" + new Uri(Api.VideoFile(a)).AbsoluteUri + "\"")) return null;
            });
            api.Add("checkUpdate", _ => Updater.Check(Program.Version));
            api.Add("installUpdate", _ =>
            {
                Updater.Install(AppDomain.CurrentDomain.BaseDirectory, Program.Version,
                    value => Push(Json.Write(new Dictionary<string, object> { ["event"] = "update", ["value"] = value })));
                BeginInvoke(new Action(Program.Restart));
                return null;
            });
            api.Add("reveal", a => { using (Process.Start("explorer.exe", "/select,\"" + Api.ItemPath(a) + "\"")) return null; });
            api.SystemResolution = Native.VideoResolution;
            api.Recycle = paths => RecycleBin.Send(window, paths);
            Load += async (s, e) => await StartView();
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            window = Handle;
            Native.DarkTitleBar(Handle, StartColor.GetBrightness() < 0.5);
        }

        async Task StartView()
        {
            try
            {
                await view.EnsureCoreWebView2Async(await SharedEnvironment());
            }
            catch (WebView2RuntimeNotFoundException)
            {
                var answer = MessageBox.Show(
                    Messages.NoWebView2,
                    Messages.Title, MessageBoxButtons.YesNo, MessageBoxIcon.Information);
                if (answer == DialogResult.Yes) Process.Start("https://go.microsoft.com/fwlink/p/?LinkId=2124703");
                Close();
                return;
            }
            catch (Exception e)
            {
                Program.ShowError(e);
                Close();
                return;
            }

            var core = view.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.IsSwipeNavigationEnabled = false;

            core.WebMessageReceived += OnMessage;
            core.NavigationStarting += (s, e) => { if (!e.Uri.StartsWith(api.BaseUrl)) e.Cancel = true; };
            core.NewWindowRequested += (s, e) => e.Handled = true;
            core.ProcessFailed += (s, e) =>
            {
                if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited) core.Reload();
            };
            core.DocumentTitleChanged += (s, e) => { if (core.DocumentTitle != "" && !core.DocumentTitle.StartsWith("127.")) Text = core.DocumentTitle; };
            core.Navigate(api.PageUrl);
            view.Focus();
        }

        void OnMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            if (!e.Source.StartsWith(api.BaseUrl)) return;
            var message = e.WebMessageAsJson;
            var request = Json.Read(message);
            starting.Visible = false;
            // 選資料夾、選檔案的視窗會停在原地等待，所以離開這個事件後再開
            if (Array.IndexOf(Dialogs, (string)request["method"]) >= 0)
            {
                BeginInvoke(new Action(() => Send(api.Handle(message))));
                return;
            }
            if ((string)request["method"] == "systemCover") { SystemCover(request); return; }
            // 在另一個執行緒處理，畫面才不會停住。關閉視窗時也會等它做完，不會只移動一半
            if (Api.IsSlow((string)request["method"])) { Background(() => Push(api.Handle(message)), false); return; }
            Send(api.Handle(message));
        }

        /// <summary>Windows 做縮圖可能要好幾秒，放到背景執行，畫面才不會停住。</summary>
        void SystemCover(Dictionary<string, object> request)
        {
            string file, key;
            var quiet = false;
            try
            {
                var args = (Dictionary<string, object>)request["args"];
                file = Api.VideoFile(args);
                key = (string)args["key"];
                quiet = args.TryGetValue("quiet", out var q) && q is true;
            }
            catch (Exception e) { Send(Api.ReplyError(request["id"], e)); return; }
            Background(() =>
            {
                try
                {
                    api.WriteCover(key, Native.SystemThumbnail(file), false);
                    Push(Api.Reply(request["id"], new Dictionary<string, object> { ["duration"] = Native.VideoSeconds(file) }));
                }
                catch (Exception e) { Push(Api.ReplyError(request["id"], e)); }
            }, true, quiet ? ThreadPriority.Lowest : ThreadPriority.Normal);
        }

        static void Background(ThreadStart work, bool canAbandon, ThreadPriority priority = ThreadPriority.Normal)
        {
            var thread = new Thread(work) { IsBackground = canAbandon, Priority = priority };
            thread.SetApartmentState(ApartmentState.STA);
            thread.Start();
        }

        static readonly string[] Dialogs = { "pickFolder", "exportBackup", "importBackup", "importFont" };
        const string BackupFilter = "JSON (*.json)|*.json";

        /// <returns>存檔的位置；取消時是 null。</returns>
        object ExportBackup(string title)
        {
            using (var dialog = new SaveFileDialog
            {
                Title = title, Filter = BackupFilter, FileName = "ho-kua-box-backup-" + DateTime.Now.ToString("yyyy-MM-dd") + ".json",
                InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments)
            })
            {
                if (dialog.ShowDialog(this) != DialogResult.OK) return null;
                api.Export(dialog.FileName);
                return dialog.FileName;
            }
        }

        object ImportBackup(string title)
        {
            using (var dialog = new OpenFileDialog { Title = title, Filter = BackupFilter })
                return dialog.ShowDialog(this) == DialogResult.OK ? api.Import(dialog.FileName) : null;
        }

        object ImportFont(string title)
        {
            using (var dialog = new OpenFileDialog { Title = title, Filter = "TTF, OTF, WOFF, WOFF2|*.ttf;*.otf;*.woff;*.woff2" })
                return dialog.ShowDialog(this) == DialogResult.OK ? api.ImportFont(dialog.FileName) : null;
        }

        void SetBackground(Color color)
        {
            BackColor = view.DefaultBackgroundColor = color;
            Native.DarkTitleBar(Handle, color.GetBrightness() < 0.5);
        }

        void Send(string json)
        {
            if (!IsDisposed && view.CoreWebView2 != null) view.CoreWebView2.PostWebMessageAsJson(json);
        }

        void Push(string json)
        {
            try { if (IsHandleCreated && !IsDisposed) BeginInvoke(new Action(() => Send(json))); }
            catch (InvalidOperationException) { /* 視窗正在關閉 */ }
        }

        // ---------- 視窗 ----------

        void SetFullscreen(bool on)
        {
            if (on == fullscreen.On) return;
            if (on) SaveWindow();
            fullscreen.Set(on);
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            if (fullscreen?.On == true && IsHandleCreated) BeginInvoke(new Action(fullscreen.Check));
        }

        /// <summary>剛從分頁拖出來：視窗跟著滑鼠走，放開左鍵就停在那裡。</summary>
        void FollowMouse(Size size)
        {
            StartPosition = FormStartPosition.Manual;
            // 滑鼠抓著標題列靠左的地方
            Point Place() => new Point(Cursor.Position.X - 140, Cursor.Position.Y - SystemInformation.CaptionHeight / 2 - 6);
            Bounds = new Rectangle(Place(), size);
            var timer = new System.Windows.Forms.Timer { Interval = 15 };
            timer.Tick += (s, e) =>
            {
                if (IsDisposed) { timer.Dispose(); return; }
                if (Native.LeftButtonDown()) { Location = Place(); return; }
                timer.Dispose();
                // 標題列不能停在螢幕外面，不然會抓不到
                var area = Screen.FromPoint(Cursor.Position).WorkingArea;
                Location = new Point(Left, Math.Max(area.Top, Math.Min(Top, area.Bottom - 80)));
                Activate();
            };
            timer.Start();
        }

        void RestoreWindow()
        {
            Size = new Size(1280, 860);
            try
            {
                if (!File.Exists(windowFile)) return;
                var w = Json.Read(File.ReadAllText(windowFile));
                var bounds = new Rectangle((int)w["x"], (int)w["y"], (int)w["w"], (int)w["h"]);
                foreach (var screen in Screen.AllScreens)
                {
                    var visible = Rectangle.Intersect(screen.WorkingArea, bounds);
                    if (visible.Width < 200 || visible.Height < 100) continue;
                    StartPosition = FormStartPosition.Manual;
                    Bounds = bounds;
                    break;
                }
                if ((bool)w["max"]) WindowState = FormWindowState.Maximized;
            }
            catch (Exception) { /* 視窗位置讀不到就用預設值 */ }
        }

        void SaveWindow()
        {
            if (fullscreen.On) return;
            try
            {
                var b = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
                Store.WriteAtomic(windowFile, Json.Write(new Dictionary<string, object>
                {
                    ["x"] = b.X, ["y"] = b.Y, ["w"] = b.Width, ["h"] = b.Height,
                    ["max"] = WindowState == FormWindowState.Maximized
                }), false);
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }

        protected override void OnActivated(EventArgs e)
        {
            base.OnActivated(e);
            if ((DateTime.UtcNow - lastCheck).TotalSeconds < 5) return;
            lastCheck = DateTime.UtcNow;
            api?.Recheck();
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            SaveWindow();
            base.OnFormClosing(e);
        }

        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            api.Dispose();
            base.OnFormClosed(e);
        }
    }
}
