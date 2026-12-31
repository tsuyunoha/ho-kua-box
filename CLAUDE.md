# 好看櫃：程式地圖

## 改程式前
- 先看下面的表，只讀相關的檔案，不要掃描整個專案。找不到時先用關鍵字搜尋。
- `app/web/X.parts/` 裡的小檔依檔名順序接成 `X`（`Api.cs` 的 `Joined`）。`index.html` 仍然寫 `X`。
- 同一組小檔是同一個閉包：變數和函式互相看得到，開頭和結尾分別在第一個和最後一個檔案。新增小檔用兩位數編號排順序。
- `README.md`、`README.en.md` 是給使用者看的，改程式不用讀；操作方式有變動時才更新。
- `Library`、`Api`、`MainForm` 各拆成幾個檔案（`partial`），是同一個類別，欄位互相看得到。
- 改完功能、加檔案時，順手更新這張表。開發細節在 `docs/DEVELOPMENT.md`。

## app/web
| 要改什麼 | 檔案 |
|---|---|
| 書庫狀態、找節點 | library.js.parts/01-state |
| 資料夾封面 | library.js.parts/02-folders |
| 畫質、檔案大小、卡片 | library.js.parts/03-cards |
| 右鍵選單、新增資料夾、重新命名 | library.js.parts/04-menu-rename |
| 換畫面、上下層、分頁快照 | library.js.parts/05-navigate |
| 書庫鍵盤操作、返回後的焦點 | library.js.parts/06-keyboard |
| 進度、畫面繪製、側欄、觀看紀錄列表 | library.js.parts/07-render |
| 開啟媒體庫、漫畫、影片、掃描更新 | library.js.parts/08-open |
| 媒體庫換位置後接回資料 | library.js.parts/09-relink |
| 搜尋欄和下拉面板 | library.js.parts/10-search |
| 封面代號同步、刪除後更新、全螢幕定位 | library.js.parts/11-sync |
| 漫畫閱讀：設定值 / 開關和紀錄 / 直式排版 | reader.js.parts/01、02、03 |
| 漫畫閱讀：單頁 / 翻頁和滾輪 / 工具列和鍵盤 | reader.js.parts/04、05、06 |
| 播放：讀取和預讀 / 開關和紀錄 | player.js.parts/01、02 |
| 播放：影片事件、音量、錯誤 | player.js.parts/03-events |
| 播放：快轉、速度、按鈕、自動隱藏 | player.js.parts/04-controls |
| 播放清單、刪除、播放快捷鍵 | player.js.parts/05-playlist |
| 多選 / 移動和改名 / 刪除 / 確認視窗 | organize.js.parts/01、02、03、04 |
| 設定：基本 / 主題字體 / 語言備份更新 | settings.js.parts/01、02、03 |
| 設定：套用 / 選單 / 快捷鍵說明 | settings.js.parts/04、05、06 |
| 樣式 | style.css.parts：base、library、menus、cards、organize、reader、player、fullscreen |
| 標籤 / 自動封面 / 書櫃 / 分頁 | tags.js、covers.js、shelf.js、tabs.js |
| 啟動、和 C# 溝通、語言 | main.js、host.js、lang.js、lang/ |

## src
| 要改什麼 | 檔案 |
|---|---|
| 畫面呼叫的功能、開啟和切換媒體庫、備份 | Core/Api.cs |
| 網址對應檔案、封面存檔、匯入的字體 | Core/ApiFiles.cs |
| 掃描、監看變動、分辨漫畫和影片 | Core/Library.cs |
| 目錄樹 / 掃描結果的快取 / 檔名排序 | Core/LibraryTree.cs、LibraryCache.cs、NaturalOrder.cs |
| 傳送畫面和影片 | Core/MediaServer.cs |
| 存檔 / 資料位置 / 移動刪除 | Core/Store.cs、DataFolder.cs、FileMover.cs |
| 更新 / 舊程式資料 / 影片格式 | Core/Updater.cs、OldApps.cs、VideoFormat.cs |
| 視窗、和畫面傳訊息、選檔案 | MainForm.cs |
| 視窗位置和大小、拖出分頁 | MainForm.Window.cs |
| 全螢幕 / 系統功能 / 啟動 | Fullscreen.cs、Native.cs、Program.cs |
| 測試（檔案很長，先搜尋再讀） | tests/ |

編譯：`src/build.bat`。打包給別人：`package.bat`（ZIP 在 `Release/`）。版本號在 `src/HoKuaBox.csproj`。
