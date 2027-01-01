using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Windows.Forms;
using Microsoft.Win32;

namespace HoKuaBox
{
    /// <summary>開機自動開啟，以及開始功能表、桌面的捷徑。</summary>
    static class Shell
    {
        /// <summary>開機自動開啟時帶的參數。</summary>
        public const string StartupArg = "--startup";
        const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
        const string RunName = "HoKuaBox";
        const string ShortcutName = "Ho-Kua-Box 好看櫃.lnk";

        public static bool AutoStart
        {
            get { using (var key = Registry.CurrentUser.OpenSubKey(RunKey)) return key?.GetValue(RunName) != null; }
            set
            {
                using (var key = Registry.CurrentUser.CreateSubKey(RunKey))
                {
                    if (value) key.SetValue(RunName, "\"" + Application.ExecutablePath + "\" " + StartupArg);
                    else key.DeleteValue(RunName, false);
                }
            }
        }

        /// <summary>程式資料夾搬過位置後，開機自動開啟要指到新的位置。</summary>
        public static void RefreshAutoStart()
        {
            try { if (AutoStart) AutoStart = true; }
            catch (Exception) { /* 登錄檔不能寫入時維持原狀 */ }
        }

        public static void CreateShortcut(Environment.SpecialFolder folder)
        {
            // 用 IShellLinkW，非中文的 Windows 也能存中文檔名
            var link = (IShellLinkW)new ShellLink();
            try
            {
                link.SetPath(Application.ExecutablePath);
                link.SetWorkingDirectory(AppDomain.CurrentDomain.BaseDirectory);
                ((IPersistFile)link).Save(Path.Combine(Environment.GetFolderPath(folder), ShortcutName), true);
            }
            finally { Marshal.ReleaseComObject(link); }
        }

        [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
        class ShellLink { }

        // 方法的順序必須和 Windows 的定義完全一致，沒用到的也要保留
        [ComImport, Guid("000214F9-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IShellLinkW
        {
            void GetPath();
            void GetIDList();
            void SetIDList();
            void GetDescription();
            void SetDescription();
            void GetWorkingDirectory();
            void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string path);
            void GetArguments();
            void SetArguments();
            void GetHotkey();
            void SetHotkey();
            void GetShowCmd();
            void SetShowCmd();
            void GetIconLocation();
            void SetIconLocation();
            void SetRelativePath();
            void Resolve();
            void SetPath([MarshalAs(UnmanagedType.LPWStr)] string path);
        }
    }
}
