# 開發筆記

- C#、.NET Framework 4.8（Windows 內建），畫面是 `app/web`（直接改，不用編譯），用 WebView2 顯示。
- `src/Core/`：掃描媒體庫、分辨漫畫和影片、存檔、移動和刪除、傳送影片，不依賴視窗。`src/MainForm.cs`：視窗外殼。
- 由 comic-library-viewer 1.13.1 和 video-library-viewer 1.4.0 合併而成。`reader.js` 是閱讀頁，`player.js` 是播放頁，其他共用。
- 分辨方式在 `Library.cs`：有圖片的資料夾是漫畫，影片檔是影片。影片旁邊的圖片少於 5 張（`PosterLimit`）時當成海報。
- 內建標籤「漫畫」「影片」是算出來的，不存檔。資料夾的 `holds` 記著裡面有哪一種。
- 只有影片的畫面用 16:9 卡片，有漫畫時用 3:4。兩種的數量和大小分開存（`columns`、`card`、`videoColumns`、`videoCard`）。
- `OldApps.cs`：第一次啟動時複製兩個舊程式的資料（只讀，不更動），也負責轉換它們的備份檔。
- 版本號只寫在 `src/HoKuaBox.csproj` 的 `<Version>`。
- 打包：安裝 [.NET SDK](https://dotnet.microsoft.com/download) 8 以上，執行 `src/build.bat`，會更新最外層的 exe 和 `app/` 的元件。最外層只放使用者要執行的 exe 和說明。
- 自動出現新影片：監看資料夾變動，等安靜 0.7 秒再檢查；切回視窗時也會檢查一次。只重讀有變動的資料夾。
- 什麼時候會檢查整個媒體庫：每次啟動後第一次打開時（程式關著的時候不知道有什麼變動，先顯示快取再於背景比對）。同一次使用中切換媒體庫時，`Api.resting` 讓之前的繼續監看，切回來不用重掃；隨身碟和網路磁碟除外。
- 畫面、圖片和影片由 `MediaServer` 傳送：只開放 127.0.0.1，網址帶有每次啟動都不同的亂數。影片依播放器要求的範圍分段送，不會整部讀進記憶體。
- 封面：影片先用 Windows 的縮圖（`Native.SystemThumbnail`），沒有才打開影片截一張。封面代號由檔案大小和修改時間算出，所以移動或改名後還認得，標籤和紀錄也靠它接回來。
- 音樂檔（`isAudio`）當成影片處理，只有卡片圖示和播放畫面不同。
- 單頁翻頁：`reader.js` 的 `sharpen` 先在背後把前後幾頁縮成剛好的大小，翻頁時直接蓋上去。大圖從按鍵到出現約 85 毫秒降到 12 毫秒（雲端測試）。
- `VideoFormat.cs`：影片不能播時，讀 MP4 裡的影像格式來說明原因。
- 多個視窗：把分頁拖出去時，`tabs.detach` 呼叫 `newWindow`。每個視窗有自己的 `Api`、`Library`、`MediaServer`，共用同一份 `UserData` 和 WebView2。一個視窗存檔後，`Api.Tell` 通知其他視窗換成新的資料（`main.js` 的 `host.on('data')`）。
- 閒置時的背景工作在 `covers.js` 的 `idle`：先用 `library.findResolutions` 一次讀 5 部的畫質，再一次做一個封面。
- 打開影片不用等：滑鼠停在卡片上、按下去或用方向鍵選到時，`player.expect` 先在背後讀好那一部，`open` 用 `takeEarly` 直接接手；離開卡片或搬動檔案前 `forget` 放開檔案。清單的縮圖看到才讀。
- 全螢幕（`src/Fullscreen.cs`）：拿掉外框和蓋滿螢幕在同一個 `SetWindowPos` 完成。不要改回 `WindowState`＋`FormBorderStyle`，那樣 Windows 會播三段動畫。畫面那邊，`library.hold`／`stay` 和 `reader.js` 的 `recenter` 讓正在看的地方留在原位。
- 刪除時的標示：`organize.js` 的 `doomed` 記著正在詢問的路徑，`paint` 加上 `.doomed`；`keepClear` 把詢問視窗移到不會擋住卡片的地方。
- 指定的資料夾封面存在 `folderCovers.json`（備份檔裡的 `covers` 是自己選的封面圖，不要混用）。
- 切換分頁：`library.prepare` 先在背後讀好影片，`library.restore` 再一次換掉畫面。每次開影片都換一個新的 `<video>`，上一部的最後一格（`.old`）蓋在上面，等新畫面出來才拿掉，才不會閃黑。
- 文字：程式裡直接寫 `tr('中文')`，翻譯在 `app/web/lang/`，用中文當對照。畫面出現前的文字在 `src/Messages.cs`。
- 使用者資料在程式資料夾的 `UserData`（標籤、紀錄、設定、自己選的封面、匯入的字體）。裡面的 `cache` 是自動封面、掃描結果和 WebView2 的資料，可以重新產生。`DataFolder.cs` 決定位置，並把 2.x 放在 LocalAppData 的資料搬過來。
- 更新（`Updater.cs`）：讀最新的 Release，下載 `ho-kua-box-windows-x64.zip`，核對 GitHub 提供的 sha256，再換掉 exe 和 `app`，不碰 `UserData`。執行中的檔案先搬到 `.update/old`，下次啟動時刪除。zip 裡的最外層資料夾必須是 `ho-kua-box`，標籤名稱是 `v版本號`。

## 測試（Linux）

需要 mono-mcs、ffmpeg、Playwright 和 Pillow。視窗外殼、選資料夾、真正的全螢幕要在 Windows 上手動測。

```
R="-r:System.Web.Extensions -r:System.IO.Compression -r:System.IO.Compression.FileSystem"
mcs -langversion:latest -out:/tmp/testhost.exe $R src/tests/TestHost.cs src/Core/*.cs
mcs -langversion:latest -out:/tmp/updatetest.exe $R src/tests/UpdateTest.cs src/Core/*.cs
mono /tmp/updatetest.exe "$(mktemp -d)"
node src/tests/comic.cjs /tmp/testhost.exe /tmp/shots1
node src/tests/video.cjs /tmp/testhost.exe /tmp/shots2 library
node src/tests/video.cjs /tmp/testhost.exe /tmp/shots3 player
node src/tests/mixed.cjs /tmp/testhost.exe /tmp/shots4
node src/tests/lang.cjs
```

這幾個可以同時執行。同一個檔案裡的項目有前後順序，先看第一個 ✗。
