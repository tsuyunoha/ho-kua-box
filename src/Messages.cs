using System;
using System.Globalization;

namespace HoKuaBox
{
    /// <summary>畫面出現之前要顯示的文字。其他文字都在 app/web/lang。</summary>
    static class Messages
    {
        static readonly int language = Array.IndexOf(new[] { "zh-Hant", "en", "ja", "ko" }, Language());

        static string Pick(params string[] texts) => texts[Math.Min(Math.Max(language, 0), texts.Length - 1)];

        // 和 app/web/lang.js 的 choose 一樣：選過的語言；從舊版更新的維持中文；第一次用就看 Windows 的語言
        static string Language()
        {
            var settings = Program.ReadSettings(out var exists);
            if (exists) return settings.TryGetValue("language", out var chosen) ? chosen as string : "zh-Hant";
            var system = CultureInfo.CurrentUICulture.TwoLetterISOLanguageName;
            return system == "zh" ? "zh-Hant" : system == "ja" || system == "ko" ? system : "en";
        }

        public static string Title => Pick("好看櫃", "Ho-Kua-Box");

        public static string Starting => Pick(
            "正在啟動好看櫃…\n第一次會需要幾秒鐘",
            "Starting Ho-Kua-Box…\nThe first start takes a few seconds",
            "Ho-Kua-Box を起動しています…\n初回は数秒かかります",
            "Ho-Kua-Box를 시작하는 중…\n처음에는 몇 초 정도 걸립니다");

        public static string TrayOpen => Pick("打開好看櫃", "Open Ho-Kua-Box", "Ho-Kua-Box を開く", "Ho-Kua-Box 열기");

        public static string TrayExit => Pick("結束", "Exit", "終了", "종료");

        public static string NoWebView2 => Pick(
            "這台電腦缺少 Windows 的 WebView2 元件（Windows 11 和更新過的 Windows 10 通常已內建）。\n\n要開啟微軟的下載頁面嗎？",
            "This computer is missing the WebView2 component (usually included in Windows 11 and up-to-date Windows 10).\n\nOpen the Microsoft download page?",
            "このパソコンには WebView2 がありません（Windows 11 と更新済みの Windows 10 には通常含まれています）。\n\nMicrosoft のダウンロードページを開きますか？",
            "이 컴퓨터에 WebView2가 없습니다(Windows 11과 업데이트된 Windows 10에는 보통 포함되어 있습니다).\n\nMicrosoft 다운로드 페이지를 열까요?");

        public static string OldVersionOpen => Pick(
            "舊版的「媒體庫」還開著。請先關閉它，再打開好看櫃，標籤和設定才能完整搬過來。",
            "The older Media Library is still open. Close it first, then open Ho-Kua-Box so your tags and settings can be moved.",
            "旧バージョンの「メディアライブラリ」が開いています。閉じてから Ho-Kua-Box を開いてください。",
            "이전 버전의 ‘미디어 라이브러리’가 열려 있습니다. 닫은 뒤 Ho-Kua-Box를 열어 주세요.");

        public static string NoAppFolder => Pick(
            "找不到 app 資料夾。請把 zip 完整解壓縮，並讓 exe 和 app 資料夾放在一起。",
            "The app folder is missing. Extract the whole zip and keep the exe next to the app folder.",
            "app フォルダーが見つかりません。zip をすべて展開し、exe と app フォルダーを同じ場所に置いてください。",
            "app 폴더를 찾을 수 없습니다. zip을 모두 압축 해제하고 exe와 app 폴더를 같은 위치에 두세요.");

        public static string Error => Pick(
            "程式發生錯誤，請把這段文字回報給作者：",
            "Something went wrong. Please send this text to the author:",
            "エラーが発生しました。次の内容を作者に報告してください：",
            "오류가 발생했습니다. 아래 내용을 제작자에게 알려 주세요:");
    }
}
