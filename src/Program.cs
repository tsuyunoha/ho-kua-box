using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Threading;
using System.Windows.Forms;

namespace MediaLibraryViewer
{
    static class Program
    {
        public static string Version => Application.ProductVersion;
        public static string DataDir => Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "media-library-viewer");

        /// <summary>畫面出現之前先看一下使用者的設定。第一次使用或讀不到時是空的。</summary>
        public static Dictionary<string, object> ReadSettings(out bool exists)
        {
            exists = false;
            try
            {
                foreach (var folder in new[] { Api.UserData(DataDir) })
                {
                    var file = Path.Combine(folder, "settings.json");
                    if (!File.Exists(file)) continue;
                    exists = true;
                    return Json.Read(File.ReadAllText(file));
                }
            }
            catch (Exception) { }
            return new Dictionary<string, object>();
        }

        /// <summary>元件和畫面放在 app 資料夾，最外層只留 exe。</summary>
        public static readonly string AppDir = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app");

        [STAThread]
        static void Main()
        {
            // 設定檔也在 app 裡，必須在使用任何視窗功能之前指定
            AppDomain.CurrentDomain.SetData("APP_CONFIG_FILE", Path.Combine(AppDir, "media-library-viewer.exe.config"));
            AppDomain.CurrentDomain.AssemblyResolve += LoadComponent;
            Native.UseSharpText();
            Run();
        }

        static readonly Dictionary<string, Assembly> loaded = new Dictionary<string, Assembly>();

        static Assembly LoadComponent(object sender, ResolveEventArgs e)
        {
            var name = new AssemblyName(e.Name).Name;
            lock (loaded)
            {
                if (loaded.TryGetValue(name, out var assembly)) return assembly;
                var file = Path.Combine(AppDir, name + ".dll");
                if (!File.Exists(file)) return null;
                // 用內容載入：從網路下載的 DLL 會被 Windows 標記，直接載入會被擋
                return loaded[name] = Assembly.Load(File.ReadAllBytes(file));
            }
        }

        // 和 Main 分開，這樣開始執行時才會去找 WebView2 元件
        [MethodImpl(MethodImplOptions.NoInlining)]
        static void Run()
        {
            if (!File.Exists(Path.Combine(AppDir, "web", "index.html")))
            {
                MessageBox.Show(Messages.NoAppFolder,
                    Messages.Title, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.ThreadException += (s, e) => ShowError(e.Exception);

            using (var mutex = new Mutex(true, "media-library-viewer-single-instance", out var first))
            {
                if (!first) { ActivateExisting(); return; }
                try { Open(new MainForm()); Application.Run(windows); }
                catch (Exception e) { ShowError(e); }
                GC.KeepAlive(mutex);
            }
        }

        // 分頁可以拖出去變成獨立的視窗，全部關閉後程式才結束
        static readonly ApplicationContext windows = new ApplicationContext();
        static int count;

        public static void Open(Form window)
        {
            count++;
            window.FormClosed += (s, e) => { if (--count == 0) windows.ExitThread(); };
            window.Show();
        }

        static void ActivateExisting()
        {
            var me = Process.GetCurrentProcess();
            foreach (var p in Process.GetProcessesByName(me.ProcessName))
            {
                if (p.Id == me.Id || p.MainWindowHandle == IntPtr.Zero) continue;
                if (Native.IsIconic(p.MainWindowHandle)) Native.ShowWindow(p.MainWindowHandle, 9);
                Native.SetForegroundWindow(p.MainWindowHandle);
            }
        }

        public static void ShowError(Exception e) => MessageBox.Show(
            Messages.Error + "\n\n" + Version + "\n" + e, Messages.Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
    }
}
