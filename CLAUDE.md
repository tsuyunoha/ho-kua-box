# 好看櫃：程式地圖
漫畫、影片、音樂的 Windows 媒體庫（C# 視窗加 WebView2 網頁畫面）。
## 改程式前
- 只讀下表相關的檔案，找不到先搜尋。改完功能、加檔案時順手更新。開發細節在 `docs/DEVELOPMENT.md`。
- `app/web/X.parts/` 的小檔依檔名順序接成 `X`，同一組是同一個閉包；新增用兩位數編號。
- `Library`、`Api`、`MainForm` 是 `partial`，各檔欄位互通。
## app/web（P = `.js.parts/`）
| 要改什麼 | 檔案 |
|---|---|
| 書庫狀態、資料夾封面、卡片、右鍵改名 | library P 01～04 |
| 換畫面、鍵盤、畫面繪製和進度 | library P 05～07 |
| 開啟媒體庫和掃描更新、接回資料、搜尋、同步 | library P 08～11 |
| 漫畫閱讀：設定值、開關、直式、單頁、翻頁、工具列 | reader P 01～06 |
| 播放：讀取、紀錄、事件、控制、清單 | player P 01～05 |
| 多選、移動改名、刪除、確認視窗 | organize P 01～04 |
| 設定：基本、主題字體、語言備份、套用、啟動捷徑、選單和拖移、快捷鍵 | settings P 01～06、04-system |
| 樣式 | style.css.parts/ |
| 標籤、自動封面、書櫃、分頁 | tags.js、covers.js、shelf.js、tabs.js |
| 啟動（含啟動時全螢幕）、和 C# 溝通、語言 | main.js、host.js、lang.js、lang/ |

## src
| 要改什麼 | 檔案 |
|---|---|
| 畫面呼叫的功能、切換媒體庫、備份、網址和字體 | Core/Api.cs、ApiFiles.cs |
| 掃描和監看、目錄樹、快取、排序 | Core/Library.cs、LibraryTree.cs、LibraryCache.cs、NaturalOrder.cs |
| 傳送影片、存檔、資料位置、移動刪除 | Core/MediaServer.cs、Store.cs、DataFolder.cs、FileMover.cs |
| 更新、舊程式資料、影片格式 | Core/Updater.cs、OldApps.cs、VideoFormat.cs |
| 視窗和傳訊息、位置大小、縮到右下角 | MainForm.cs、MainForm.Window.cs、MainForm.Tray.cs |
| 開機自動開啟、捷徑 | Shell.cs |
| 全螢幕、系統功能、啟動、啟動前的文字 | Fullscreen.cs、Native.cs、Program.cs、Messages.cs |

編譯：`src/build.bat`（只改 `app/web` 不用編譯，重開程式就好）。打包：`package.bat`。版本號在 `src/HoKuaBox.csproj`。測試在 `src/tests/`。
## 容易改錯
- 畫面文字寫中文，`lang/` 的 en、ja、ko 都要加對照。
- `Library.Load` 會多執行緒同時跑，只能讀共用資料。
- 隱藏的視窗不在 `Application.OpenForms`，要用 `Program.forms`。
## 最近項目
- 設定左欄是外觀（語言、主題、字體），右欄是版面，系統類（啟動、備份）放最後。
