# 紋版圖轉換器 Weave Draft Converter

把梭織的「紋版文字」（每行一緯、寫出該緯提起的 Shaft 編號）轉成可編輯的方格圖、Shafts 圖與彩色織物模擬圖，也可以反向從方格畫回文字。純前端，不需要安裝或建置，下載後直接開啟 `index.html` 即可使用。

> **English summary** — A browser tool for handloom/dobby weave designers. It converts lift-plan text (one line per pick, listing the raised shafts) plus a threading sequence into a grid, a per-shaft view and a colored front/back fabric simulation, and converts a hand-drawn grid back into text. Vanilla JavaScript, no build step, runs from `file://`. Details below are in Traditional Chinese.

**線上試用：** https://mimipenny2-sys.github.io/weave-pattern-converter/
**30 秒快速體驗：** 開啟頁面後，按右上角的「範例」按鈕（或圖表區空白提示裡的「載入範例」），就會載入一份 8 軸菱形斜紋，含紗線排列與顏色。切到「模擬圖」看彩色織物，或切到「繪製紋版」直接在方格上修改。

想看輸入流程：把下面兩段分別貼進左側的「穿紗」與「紋版」欄，按「產生紋版圖」。

穿紗：

```
1.2.3.4.5.6.7.8.7.6.5.4.3.2
```

紋版：

```
1.2.3.4
2.3.4.5
3.4.5.6
4.5.6.7
5.6.7.8
1.6.7.8
1.2.7.8
1.2.3.8
1.2.7.8
1.6.7.8
5.6.7.8
4.5.6.7
3.4.5.6
2.3.4.5
```

範例的專案檔也放在 [`examples/demo-project.json`](examples/demo-project.json)，可以下載後用「開啟專案」載入。

![實際紋版圖與 Shafts](assets/shot-1-main.png)

## 為什麼做這個

紋版資料通常以文件或圖片流傳，要看圖樣、檢查穿紗、改幾個點，都得手動在試算表裡重畫。這個工具把「文字 ⇄ 方格 ⇄ 模擬」串成同一條流程，並保留原本的文字格式，方便與既有作業銜接。

## 主要功能

**轉換與檢視**
- 紋版文字加穿紗序列產生實際紋版圖與 Shafts 圖，兩張圖的每一緯水平對齊，可縮放、平移、旋轉 180°、循環展開。
- 每軸經浮點統計、Shaft 拖曳重排（重排後同步更新文字與穿紗）、整張翻面。
- 彩色正面／背面織物模擬，顏色來自「紗線排列」（可設定紗種、條數、局部循環與單根修改）。
- 大型紋版只繪製畫面可見的範圍，複製與匯出仍使用完整資料。

**繪製**
- 在方格上直接畫紋版：切換／填黑／清除、復原／重做、Shift 畫直線與 45° 線。
- 右鍵標記提醒格、檢查模式（鎖定組織，只能標記與平移）、順穿或花穿自動產生穿紗。
- 畫完一鍵轉回紋版文字與穿紗。

**匯入與匯出**
- 匯入：文字、CSV、舊版 Word（.doc，離線解析）、PPT／PPTX、圖片（含網址與拖放）。
- 圖片辨識（OCR）：可一次選多張圖片，確認順序後合併成一份紋版；依字詞位置分左右欄；行尾的「×N」展開為 N 緯；排除頁首、頁碼、欄尾箭頭與簽核欄。辨識完成的通知只列各頁各欄緯數與需要確認的項目，細節收在「詳細」。穿紗讀得到就填入，但畫在數字下方的括線倍數不會自動展開，會提示自行補充。辨識結果仍需人工核對。
- Excel：貼上儲存格範圍或讀取 XLSX（依填色判斷組織格），複製到 Excel 或匯出 XLSX。
- 專案檔（JSON）：儲存、另存新檔、Ctrl+S、開啟；含未存檔提醒。

## 範例

| 檔案 | 內容 |
|---|---|
| [`examples/twill-2-2.txt`](examples/twill-2-2.txt) | 4 軸 2/2 斜紋 |
| [`examples/herringbone.txt`](examples/herringbone.txt) | 人字斜紋（同一組織搭配來回穿紗） |
| [`examples/satin-5.txt`](examples/satin-5.txt) | 五枚緞 |
| [`examples/diamond-8.txt`](examples/diamond-8.txt) | 8 軸菱形斜紋 |
| [`examples/demo-project.json`](examples/demo-project.json) | 菱形斜紋，含經緯紗線排列與顏色 |

文字範例用左側「Word／文字」分頁的「選擇檔案」匯入。所有範例由 [`tools/generate-examples.cjs`](tools/generate-examples.cjs) 依規則產生，是教科書上的基本組織，不來自任何實際布樣。

紋版文字格式很簡單，一行一緯，數字是該緯提起的 Shaft，全白緯寫 `0`：

```
穿紗：1.2.3.4
紋版：
1.2
2.3
3.4
1.4
共4緯一循環
```

## 畫面

| 彩色模擬（正面／背面） | 繪製紋版 |
|---|---|
| ![模擬圖](assets/shot-2-simulation.png) | ![繪製頁](assets/shot-3-drawing.png) |

## 技術重點

- **原生 JavaScript，沒有框架與建置工具。** 以一般 `<script>` 與 `Weave` 命名空間組織，可用 `file://` 直接開啟，編輯與模擬功能離線可用。
- **模組分層。** `core` 只做資料運算、不碰 DOM；`charts`、`drawing` 負責畫面；`excel`、`yarn`、`project`、`import` 各管一個功能；`app.js` 只做啟動、串接與提交正式資料。模組之間用 callbacks 溝通，底層不依賴上層。
- **正式資料與草稿分離。** 運算成功後才一次提交正式結果，失敗或取消會回復；非同步匯入各自擁有取消控制，不會覆蓋新的輸入。
- **自行實作的檔案格式處理。** 舊版 Word 二進位文件的文字擷取（`js/weave-word.js`）、XLSX 的寫出（含儲存格樣式）與填色讀取、版本化的專案檔格式與驗證（`js/weave-project.js`）。
- **Canvas 渲染大型圖。** 只繪製可見區域；縮小到單格不足一像素時改用逐像素取樣。
- **辨識結果的版面解析。** 解析邏輯獨立成純資料模組（`weave-ocr-layout.js`，不碰畫面），輸入是 Tesseract 回傳的字詞座標。欄位、頁首頁尾與重複倍數都由位置推斷，不確定時不猜：保留原行並列入提示，不默默丟棄也不默默收入。展開量有上限，避免誤讀造成畫面卡死。
- **自動化測試。** 59 個測試檔，涵蓋核心運算、資料一致性、匯入競態、辨識版面解析（以模擬的字詞座標）、專案存檔，以及用 Playwright 驅動的版面與互動檢查。

## 執行與測試

直接用瀏覽器開啟 `index.html` 即可，不需要安裝任何東西。

只有下列功能會在第一次使用時從 CDN 載入元件，需要連網：圖片／PPTX 的 OCR（Tesseract.js）、讀取 XLSX 與 PPTX（JSZip）。

```bash
npm install
WEAVE_TEST_BROWSER=/path/to/chrome-or-edge npm test
```

目前結果：59 個測試檔中 56 個通過。其餘 3 個（`project-export`、`project-manage`、`project-open`）在 Linux 的 Chrome 下會失敗，原因是測試讀不到下載檔名，在 Windows 的 Edge 下通過；這是測試環境的問題，不是程式行為。

## 已知限制與待改進

- **OCR 品質有限。** 圖片辨識只認數字與符號，不認中文標題；穿紗括線（畫在數字下方的 ×N）是圖形，不會自動展開。自動測試使用模擬的辨識座標，真實辨識品質由人工以實際樣本驗收，雲端辨識沒有納入。
- 桌面版 Excel 的貼上與開啟、系統剪貼簿沒有納入自動測試，自動測試只檢查產生的剪貼簿 HTML 與 XLSX 內容。
- 繪製區上限為 4,000,000 格。
- 穿筘（每筘根數）、繪製區的局部複製／貼上、設定循環與從圖片讀出循環尚未完成。

## 開發方式

這個專案由我定義需求、領域規則與驗收標準，並以 AI 工具協作實作：程式由 OpenAI Codex 修改，Claude 協助審查方案、撰寫指令與執行測試。每個功能批次都先確認方案，再實作、跑回歸測試，最後由我在實際畫面操作驗收才合併。純整理的批次要求專案檔與 Excel 輸出與整理前逐位元組一致。流程與各批內容見 [`docs/development-process.md`](docs/development-process.md)。

## 文件

- [使用說明](docs/使用說明.md)：各功能的操作方式。
- [開發流程](docs/development-process.md)：批次、測試與驗收方式。

## 授權

尚未指定授權，保留所有權利。
