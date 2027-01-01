using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Threading;
using System.Windows.Forms;

namespace HoKuaBox
{
    static class Program
    {
        public static string Version => Application.ProductVersion;
        /// <summary>裡面的 UserData 放所有資料。平常就是程式自己的資料夾；不能寫入時才放到 LocalAppData。</summary>
        public static string DataDir { get; private set; }
        static readonly string OldDataDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "media-library-viewer");

        /// <summary>畫面出現之前先看一下使用者的設定。第一次使用或讀不到時是空的。</summary>
        public static Dictionary<string, object> ReadSettings(out bool exists)
        {
            exists = false;
            try
            {
                var file = Path.Combine(Api.UserData(DataDir ?? OldDataDir), "settings.json");
                if (File.Exists(file))
                {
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
        static void Main(string[] args)
        {
            // 設定檔也在 app 裡，必須在使用任何視窗功能之前指定
            AppDomain.CurrentDomain.SetData("APP_CONFIG_FILE", Path.Combine(AppDir, "HoKuaBox.exe.config"));
            AppDomain.CurrentDomain.AssemblyResolve += LoadComponent;
            Native.UseSharpText();
            Run(Array.IndexOf(args, Updater.Restarted) >= 0, Array.IndexOf(args, Shell.StartupArg) >= 0);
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
        static void Run(bool updated, bool startup)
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

            using (var mutex = new Mutex(true, "ho-kua-box-single-instance", out var first))
            {
                // 更新後重新打開時，等舊的那一個完全結束
                if (!first && updated)
                    try { first = mutex.WaitOne(20000); }
                    catch (AbandonedMutexException) { first = true; }
                if (!first) { if (!startup) ActivateExisting(); return; }
                if (Directory.Exists(Api.UserData(OldDataDir)) && Mutex.TryOpenExisting("media-library-viewer-single-instance", out var old))
                {
                    old.Dispose();
                    MessageBox.Show(Messages.OldVersionOpen, "Ho-Kua-Box", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    return;
                }
                try
                {
                    DataDir = DataFolder.Prepare(AppDomain.CurrentDomain.BaseDirectory, OldDataDir,
                        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ho-kua-box"));
                    Updater.Clean(AppDomain.CurrentDomain.BaseDirectory);
                    using (var signal = new EventWaitHandle(false, EventResetMode.AutoReset, ShowSignal))
                    {
                        Open(new MainForm(startHidden: startup && MainForm.TrayEnabled));
                        Shell.RefreshAutoStart();
                        ListenForShow(signal);
                        Application.Run(windows);
                    }
                }
                catch (Exception e) { ShowError(e); }
                GC.KeepAlive(mutex);
            }
        }

        // 分頁可以拖出去變成獨立的視窗，全部關閉後程式才結束
        static readonly ApplicationContext windows = new ApplicationContext();
        static int count;
        static readonly List<MainForm> forms = new List<MainForm>(); // 包含縮到右下角、看不到的

        public static void Open(MainForm window)
        {
            count++;
            forms.Add(window);
            window.FormClosed += (s, e) => { forms.Remove(window); if (--count > 0) return; Updater.Stop = true; windows.ExitThread(); };
            window.Show();
        }

        // 再次打開程式時，由新的那一個通知這裡把視窗叫出來（縮到右下角時抓不到視窗代碼）
        const string ShowSignal = "ho-kua-box-show";

        static void ListenForShow(EventWaitHandle signal)
        {
            var ui = SynchronizationContext.Current;
            ThreadPool.RegisterWaitForSingleObject(signal,
                (s, timedOut) => ui.Post(_ => { foreach (var form in forms.ToArray()) form.Reveal(); }, null), null, -1, false);
        }

        /// <summary>更新完成：打開新的 exe，再關掉所有視窗。</summary>
        public static void Restart()
        {
            using (Process.Start(Application.ExecutablePath, Updater.Restarted)) { }
            foreach (var form in forms.ToArray()) form.Close();
        }

        static void ActivateExisting()
        {
            Native.AllowSetForegroundWindow(-1);
            if (EventWaitHandle.TryOpenExisting(ShowSignal, out var signal))
            {
                using (signal) signal.Set();
                return;
            }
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
