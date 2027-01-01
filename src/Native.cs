using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Win32;

namespace HoKuaBox
{
    static class Native
    {
        [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
        [DllImport("user32.dll")] public static extern bool AllowSetForegroundWindow(int processId);
        [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
        [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
        [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int attr, ref int value, int size);

        [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);

        [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);

        /// <summary>滑鼠主要的按鍵現在是不是按著。左右鍵對調時，實際上是右鍵。</summary>
        public static bool LeftButtonDown() => GetAsyncKeyState(SystemInformation.MouseButtonsSwapped ? 2 : 1) < 0;

        /// <summary>螢幕有放大比例時，文字和圖片仍然清楚。</summary>
        public static void UseSharpText()
        {
            try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (EntryPointNotFoundException) { }
        }

        /// <summary>電腦裡的 Chrome；沒有安裝是 null。</summary>
        public static string ChromePath()
        {
            foreach (var hive in new[] { Registry.CurrentUser, Registry.LocalMachine })
                using (var key = hive.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe"))
                    if (key?.GetValue("") is string file && File.Exists(file.Trim('"'))) return file.Trim('"');
            return null;
        }

        public static void DarkTitleBar(IntPtr h, bool dark)
        {
            var on = dark ? 1 : 0;
            try { DwmSetWindowAttribute(h, 20, ref on, 4); } catch { /* 舊版 Windows 沒有這個功能 */ }
        }

        /// <summary>Windows 新式的選擇資料夾視窗。取消時回傳 null。</summary>
        public static string PickFolder(IWin32Window owner, string title)
        {
            var dialog = (IFileOpenDialog)new FileOpenDialog();
            try
            {
                dialog.GetOptions(out var options);
                dialog.SetOptions(options | 0x20 /* 選資料夾 */ | 0x40 /* 只限檔案系統 */);
                dialog.SetTitle(title);
                if (dialog.Show(owner.Handle) != 0) return null;
                dialog.GetResult(out var item);
                item.GetDisplayName(0x80058000, out var path);
                return path;
            }
            finally { Marshal.ReleaseComObject(dialog); }
        }

        /// <summary>Windows 檔案總管顯示的影片縮圖（JPEG）。沒有縮圖時會丟出例外。</summary>
        public static byte[] SystemThumbnail(string file)
        {
            var factory = ShellItem<IShellItemImageFactory>(file);
            var handle = IntPtr.Zero;
            try
            {
                var error = factory.GetImage(new Size(480, 360), 0x8 /* 只要縮圖，不要檔案圖示 */, out handle);
                if (error != 0) Marshal.ThrowExceptionForHR(error);
                using (var image = Image.FromHbitmap(handle))
                using (var memory = new MemoryStream())
                {
                    image.Save(memory, ImageFormat.Jpeg);
                    return memory.ToArray();
                }
            }
            finally
            {
                if (handle != IntPtr.Zero) DeleteObject(handle);
                Marshal.ReleaseComObject(factory);
            }
        }

        /// <summary>Windows 記錄的影片長度（秒）。不知道時是 0。</summary>
        public static double VideoSeconds(string file)
        {
            IShellItem2 item = null;
            try
            {
                item = ShellItem<IShellItem2>(file);
                var key = new PropertyKey { Format = new Guid("64440490-4C8B-11D1-8B70-080036B11A03"), Id = 3 };
                return item.GetUInt64(ref key, out var value) == 0 ? value / 1e7 : 0;
            }
            catch (Exception) { return 0; }
            finally { if (item != null) Marshal.ReleaseComObject(item); }
        }

        /// <summary>Windows 記錄的畫質，例如 1920x1080。不知道時是空字串。</summary>
        public static string VideoResolution(string file)
        {
            IShellItem2 item = null;
            try
            {
                item = ShellItem<IShellItem2>(file);
                var key = new PropertyKey { Format = new Guid("64440491-4C8B-11D1-8B70-080036B11A03"), Id = 3 };
                item.GetUInt32(ref key, out var width);
                key.Id = 4;
                item.GetUInt32(ref key, out var height);
                return width > 0 && height > 0 ? width + "x" + height : "";
            }
            catch (Exception) { return ""; }
            finally { if (item != null) Marshal.ReleaseComObject(item); }
        }

        static T ShellItem<T>(string path)
        {
            var id = typeof(T).GUID;
            SHCreateItemFromParsingName(path, IntPtr.Zero, ref id, out var item);
            return (T)item;
        }

        [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
        static extern void SHCreateItemFromParsingName(string path, IntPtr context, ref Guid id, [MarshalAs(UnmanagedType.Interface)] out object item);
        [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr handle);

        [ComImport, Guid("BCC18B79-BA16-442F-80C4-8A59C30C463B"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IShellItemImageFactory
        {
            [PreserveSig] int GetImage(Size size, int flags, out IntPtr bitmap);
        }

        [StructLayout(LayoutKind.Sequential)]
        struct PropertyKey { public Guid Format; public uint Id; }

        // 方法的順序必須和 Windows 的定義完全一致，沒用到的也要保留
        [ComImport, Guid("7E9FB0D3-919F-4307-AB2E-9B1860310C93"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IShellItem2
        {
            void BindToHandler(IntPtr context, ref Guid handler, ref Guid riid, out IntPtr result);
            void GetParent(out IntPtr item);
            void GetDisplayName(uint form, out IntPtr name);
            void GetAttributes(uint mask, out uint attributes);
            void Compare(IntPtr item, uint hint, out int order);
            void GetPropertyStore(int flags, ref Guid riid, out IntPtr store);
            void GetPropertyStoreWithCreateObject(int flags, IntPtr create, ref Guid riid, out IntPtr store);
            void GetPropertyStoreForKeys(IntPtr keys, uint count, int flags, ref Guid riid, out IntPtr store);
            void GetPropertyDescriptionList(ref PropertyKey type, ref Guid riid, out IntPtr list);
            void Update(IntPtr context);
            void GetProperty(ref PropertyKey key, IntPtr value);
            void GetCLSID(ref PropertyKey key, out Guid value);
            void GetFileTime(ref PropertyKey key, out long value);
            void GetInt32(ref PropertyKey key, out int value);
            void GetString(ref PropertyKey key, out IntPtr value);
            void GetUInt32(ref PropertyKey key, out uint value);
            [PreserveSig] int GetUInt64(ref PropertyKey key, out ulong value);
        }

        [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
        class FileOpenDialog { }

        // 方法的順序必須和 Windows 的定義完全一致，沒用到的也要保留
        [ComImport, Guid("42F85136-DB7E-439C-85F1-E4075D135FC8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IFileOpenDialog
        {
            [PreserveSig] int Show(IntPtr parent);
            void SetFileTypes(uint count, IntPtr types);
            void SetFileTypeIndex(uint index);
            void GetFileTypeIndex(out uint index);
            void Advise(IntPtr events, out uint cookie);
            void Unadvise(uint cookie);
            void SetOptions(uint options);
            void GetOptions(out uint options);
            void SetDefaultFolder(IShellItem item);
            void SetFolder(IShellItem item);
            void GetFolder(out IShellItem item);
            void GetCurrentSelection(out IShellItem item);
            void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string name);
            void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string name);
            void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
            void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string text);
            void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
            void GetResult(out IShellItem item);
        }

        [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IShellItem
        {
            void BindToHandler(IntPtr context, ref Guid handler, ref Guid riid, out IntPtr result);
            void GetParent(out IShellItem item);
            void GetDisplayName(uint form, [MarshalAs(UnmanagedType.LPWStr)] out string name);
        }
    }
}
