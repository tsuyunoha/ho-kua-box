# Ho-Kua-Box

[繁體中文](README.md) | [English](README.en.md)

Keep the comics and videos on your computer in one library with covers, search and tags. The app tells comics and videos apart by itself. No browser needed, and no internet connection either (the app only contacts GitHub when you press "Check for updates").

## Demo

![Ho-Kua-Box](docs/demo.png)

- Lists covers of comics and videos automatically; new files show up on their own
- Comics open in the reader, videos open in the player
- Shared tags, search and history for both
- Vertical and single-page reading, wheel page turning; playback speed and custom covers for videos
- Select several items at once to move, delete or tag them
- Choose the language, theme, font, items per row and card size

## Requirements

- Windows 10 / 11 (x64)

## Download

[Download Ho-Kua-Box](https://github.com/tsuyunoha/ho-kua-box/releases/latest/download/ho-kua-box-windows-x64.zip)

## Installation

1. Download and extract the ZIP file.
2. Open the `ho-kua-box` folder.
3. Run `HoKuaBox.exe`.

The `app` folder holds the components the program needs; keep it next to the exe. Tags, history, settings and covers are kept in the `UserData` folder beside it.

**Updating**: press "Check for updates" in ⚙. The app downloads the new version, swaps the files and reopens. To update by hand, close the app and copy the new files over the old folder. **Don't delete the old folder first**: its `UserData` holds your tags and history.

**Updating from 2.x**: on the first start, your tags, history, settings and covers are moved from drive C into `UserData`.

**Coming from Comic Library Viewer or Video Library Viewer:** their tags, history, settings and covers are copied on first start. The old apps and their data are not changed.

## Usage

Choose the folder that holds your comics or videos. Both kinds can be in the same folder.

- **Comics:** put the images of each comic or chapter in a folder of its own. JPG, PNG, WebP, GIF, BMP and AVIF are supported.
- **Videos:** MP4, M4V, MKV, WebM, MOV, AVI, WMV and FLV are supported.
- **Music:** MP3, M4A, FLAC, WAV, OGG, OPUS and AAC open in the same player as videos.
- Fewer than 5 images next to videos in the same folder are treated as posters and not listed as a comic.

| Reading comics | Single page | Vertical |
|---|---|---|
| Next page | Left click, →, Space, wheel down | → or scroll down |
| Previous page | Right click, ←, wheel up | ← or scroll up |
| Previous / next chapter | Ctrl+←, Ctrl+→ | Ctrl+←, Ctrl+→ |
| Switch vertical / single page | M | M |
| Open / close the comic list | Tab | Tab |
| Scroll |  | ↑, ↓ |
| Full screen | Enter | Enter |

| Watching videos | Keys |
|---|---|
| Play / pause | Space, or click the picture |
| Back / forward 3 seconds | ←, → |
| Volume | ↑, ↓ or mouse wheel |
| Mute | M |
| Previous / next video | Ctrl+←, Ctrl+→, or P, N |
| Use this frame as cover | C |
| Delete the video | Delete |
| Open and pin / close the video list | Tab |
| Jump to 0%–90% | 0–9 (`` ` `` is also 0%) |
| Full screen | Enter |

F11 is full screen and Esc goes back. While reading, move the mouse to the top to show the toolbar. On single pages you can also press ↑, then ← and → to choose. While watching, the buttons hide after the mouse rests for one second; move it to the right edge to list the videos in the same folder, and click the pin to keep the list open. While the list is open, ↑ and ↓ choose a video, Enter plays it and Delete deletes the chosen one. You are always asked first, and files go to the Recycle Bin. Press F1 or ⌨ at the top to see all shortcuts.

- In the library, use the arrow keys to choose, Enter to open, Space to select, Delete to delete, M to move and Esc to go up one level. Hold Shift with the arrow keys to select several at once. Press ↑ in the first row to reach the search bar and the tabs.
- While reading, press Tab (or the grid button at the top) to open a list of comics on the right and switch without going back to the library. While it is open, the arrow keys choose a comic, ← in the list goes to the parent folder, and ⚙ sets the width, items per row and card size.
- In full screen, move the mouse to the very top to show a title bar with minimize, exit full screen and close.
- To change a slider with the keyboard, press Enter or Space, use ← and →, then press it again to confirm or Esc to cancel.
- Alt+← goes up one level (same as Esc). Alt+→ goes back into the level you just left, and videos and comics continue where they were.
- While you are not using it, the app slowly prepares covers for the other videos. It stops as soon as you do something or start playing.
- Comics open at the first page. To continue where you left off, turn it on in ⚙ while reading, or open the comic from the history.
- Click + below a title to add tags. In the + menu or the search box, press and hold a tag to rename it, or click × to delete it everywhere.
- Click the search box to open the history or filter by tags. The tags for comics and videos are built in: they need no setup, cannot be renamed or deleted, and can be combined with your own.
- Click the pen after a title (or press F2) to rename it. Tags and history follow.
- Inside a folder, select a single item to use it as the folder cover.
- Right-click a cover to show it in File Explorer. Videos can also be opened in your default player. The side list shown while watching or reading works the same way.
- Right-click an empty area or a cover in the library to create a folder.
- Video covers show the resolution (top right) with the file size below it. Both can be turned off in ⚙. The list shown while watching has its own Resolution button next to the pin.
- Dragging the progress bar or pressing a number jumps to the nearest full frame, so 4K videos do not stall. The position can differ by a few seconds.
- Middle-click a cover to open it in a new tab. Ctrl+Tab or Ctrl+1–9 switches tabs, Ctrl+W closes one. Drag a tab out to give it its own window.
- Click the library name at the top to go to the top folder, or ▾ next to it to add folders and switch libraries.
- ⚙ at the top right opens the settings. Items per row and card size are set separately for comics and videos. Drag an empty area of the settings panel to move it.
- "Startup and shortcuts" in ⚙ adds the app to the Start menu or the desktop, and has switches for "Open in full screen", "Open when Windows starts" and "Minimize to the notification area" (all off by default). With the last two on, the app starts straight into the notification area; click its icon to open it.

**Organizing files**

1. Press and hold a cover, then click the other items you want. Ctrl/Shift + click, Shift + arrow keys and Ctrl+A also work.
2. Move them (the list starts at the current folder; use the arrow keys or type to search, and folders expand and collapse), creating a folder on the spot if needed, or delete them. Items about to be deleted are marked in dark red until you confirm.
3. Add or remove tags for everything you selected. The arrow keys choose a tag and Enter confirms.

- You can undo a move for 10 seconds. Items with the same name are never overwritten; they are skipped and reported.
- Deleting sends items to the Recycle Bin. Deleting a folder also deletes every file in it. For locations without a Recycle Bin, such as network drives and USB sticks, Windows asks before deleting permanently.
- The app changes your files only when you choose to move, rename or delete.

**Data and backup**

- Tags, history, settings and covers you chose are kept in `UserData` inside the app folder, so move it together with the app. Its `cache` folder is generated and safe to delete. If the app folder is read-only (such as Program Files), `%LOCALAPPDATA%\ho-kua-box\UserData` is used instead. "Open folder" in ⚙ opens this place.
- A backup (without covers) is made in `backups` the first time you open the app each day. The latest 10 are kept.
- Export saves everything except the comics and videos to one file. Import merges it with your current tags, and also accepts backups from the two older apps.
- If the whole library moved, add it again and the app offers to link the tags.
- Tags follow items moved or renamed inside the app. After a change in File Explorer, videos are still recognized, but comics and folders are not.

**Other**

- AVI, WMV, FLV and some codecs (such as AC3 or DTS audio) cannot play or have no sound in the app. Open them in your default player instead. HEVC (H.265) videos need "HEVC Video Extensions" from the Microsoft Store.
- Windows may show "Windows protected your PC" on first run because the app is not signed with a paid certificate. Click "More info", then "Run anyway".
- If the app says WebView2 is missing, follow the prompt to install it from Microsoft. Windows 11 and updated Windows 10 usually include it.

The bundled fonts are licensed under the SIL Open Font License 1.1. See `app/web/fonts/OFL.txt`.
