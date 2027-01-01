using System;
using System.Windows.Forms;

namespace HoKuaBox
{
    /// <summary>最小化時縮到右下角的通知區域。視窗隱藏起來，工作列和 Alt+Tab 都不會出現。</summary>
    sealed partial class MainForm
    {
        NotifyIcon tray;
        bool startHidden; // 開機時直接縮到右下角
        bool shown;       // 畫面有沒有出現過
        FormWindowState lastState;

        public static bool TrayEnabled => Program.ReadSettings(out _).TryGetValue("minimizeToTray", out var on) && on is true;

        void HideToTray()
        {
            if (tray == null)
            {
                var menu = new ContextMenuStrip();
                menu.Items.Add(Messages.TrayOpen, null, (s, e) => Reveal());
                menu.Items.Add(Messages.TrayExit, null, (s, e) => Close());
                tray = new NotifyIcon { Icon = Icon, Text = Messages.Title, ContextMenuStrip = menu };
                tray.MouseClick += (s, e) => { if (e.Button == MouseButtons.Left) Reveal(); };
            }
            tray.Visible = true;
            Hide();
        }

        /// <summary>從右下角叫回來，或再次打開程式時移到最前面。</summary>
        public void Reveal()
        {
            if (tray != null) tray.Visible = false;
            Show();
            if (WindowState == FormWindowState.Minimized) Native.ShowWindow(Handle, 9); // 回到最小化之前的樣子
            Activate();
            Native.SetForegroundWindow(Handle);
        }

        protected override void SetVisibleCore(bool value)
        {
            if (startHidden)
            {
                // 先不顯示，畫面等第一次打開時才載入
                startHidden = false;
                if (!IsHandleCreated) CreateHandle();
                HideToTray();
                return;
            }
            base.SetVisibleCore(value);
        }
    }
}
