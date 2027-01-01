using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Windows.Forms;

namespace HoKuaBox
{
    /// <summary>視窗的位置、大小、全螢幕，以及拖出分頁時跟著滑鼠。</summary>
    sealed partial class MainForm
    {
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
            if (WindowState != FormWindowState.Minimized) lastState = WindowState;
            else if (shown && TrayEnabled) BeginInvoke(new Action(() => { if (WindowState == FormWindowState.Minimized) HideToTray(); }));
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
                    ["max"] = (WindowState == FormWindowState.Minimized ? lastState : WindowState) == FormWindowState.Maximized
                }), false);
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }
}
