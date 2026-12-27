using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace MediaLibraryViewer
{
    /// <summary>
    /// 全螢幕。拿掉外框和改變大小在同一步完成，不經過「還原」「最大化」，Windows 才不會播放好幾段動畫。
    /// 原本是最大化的視窗，全螢幕時仍然算是最大化，離開時直接放回原來的位置。
    /// </summary>
    sealed class Fullscreen
    {
        const int Style = -16, ExStyle = -20;
        const int Frame = 0x00C00000 /* 標題列 */ | 0x00040000 /* 可以拖曳的邊框 */;
        const int ExFrame = 0x1 | 0x100 | 0x200 | 0x20000;
        const uint NoOrder = 0x4, NoActivate = 0x10, FrameChanged = 0x20;

        readonly Form form;
        Rectangle before;
        int style, exStyle;

        public bool On { get; private set; }

        public Fullscreen(Form form) { this.form = form; }

        public void Set(bool on)
        {
            if (on == On) return;
            var h = form.Handle;
            if (on)
            {
                GetWindowRect(h, out var r);
                before = Rectangle.FromLTRB(r.Left, r.Top, r.Right, r.Bottom);
                style = GetWindowLong(h, Style);
                exStyle = GetWindowLong(h, ExStyle);
                On = true;
                SetWindowLong(h, Style, style & ~Frame);
                SetWindowLong(h, ExStyle, exStyle & ~ExFrame);
                Mark(h, true);
                Cover();
            }
            else
            {
                On = false;
                Mark(h, false);
                // 只放回外框，其他的（例如現在有沒有最大化）照現在的樣子
                SetWindowLong(h, Style, GetWindowLong(h, Style) | style & Frame);
                SetWindowLong(h, ExStyle, GetWindowLong(h, ExStyle) | exStyle & ExFrame);
                Move(h, before);
            }
        }

        /// <summary>從最小化回來，或螢幕的解析度改變時，重新蓋滿螢幕。</summary>
        public void Check()
        {
            if (On && form.WindowState != FormWindowState.Minimized && form.Bounds != Screen.FromHandle(form.Handle).Bounds) Cover();
        }

        void Cover() => Move(form.Handle, Screen.FromHandle(form.Handle).Bounds);

        static void Move(IntPtr h, Rectangle r) => SetWindowPos(h, IntPtr.Zero, r.X, r.Y, r.Width, r.Height, NoOrder | NoActivate | FrameChanged);

        /// <summary>告訴工作列這個視窗是全螢幕，工作列才不會蓋在上面。</summary>
        static void Mark(IntPtr h, bool on)
        {
            try
            {
                var bar = (ITaskbarList2)new TaskbarList();
                try { bar.HrInit(); bar.MarkFullscreenWindow(h, on); } finally { Marshal.ReleaseComObject(bar); }
            }
            catch (Exception) { /* 沒有工作列時 Windows 會自己判斷 */ }
        }

        [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left, Top, Right, Bottom; }
        [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out Rect rect);
        [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int index);
        [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h, int index, int value);
        [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int height, uint flags);

        [ComImport, Guid("56FDF344-FD6D-11d0-958A-006097C9A090")] class TaskbarList { }

        [ComImport, Guid("602D4995-B13A-429b-A66E-1935E44F4317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface ITaskbarList2
        {
            void HrInit();
            void AddTab(IntPtr h);
            void DeleteTab(IntPtr h);
            void ActivateTab(IntPtr h);
            void SetActiveAlt(IntPtr h);
            void MarkFullscreenWindow(IntPtr h, [MarshalAs(UnmanagedType.Bool)] bool on);
        }
    }
}
