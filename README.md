# 羽步球館

在瀏覽器裡打的 3D 羽球模擬遊戲，支援單打和雙打，另外有戰術教學和轉播式回放。用 three.js 寫成，不需要建置，是純靜態網站。手機橫屏和電腦都能玩。

## 特色

- **比賽**：可以打單打或雙打。計分有 21 分、15 分（BWF 新制）、5 分三種。電腦對手分輕鬆、標準、困難三個難度，打法有愛殺球、網前、防守、調動、隨機五種。
- **闖關賽**：從社區友誼賽打到飛羽決賽，共 8 關，對手一關比一關強。每關有三顆星（贏球、少失分、一項挑戰），過關會拿到新的球衣或球拍配色。
- **擬真物理**：羽球用 240 Hz 模擬飛行，含二次空氣阻力、擦網、碰網、落地彈跳和翻轉。擊球會依擊球點高低、身體伸展程度、跑動狀態產生失誤，雙方都可能掛網或出界。
- **動作捕捉**：步法、九種揮拍、撲球、飛撲都來自實拍影片的 3D 姿勢，擊球時用 IK 讓拍面迎向球。
- **轉播式回放**：精彩球會自動短回放，也可以手動看完整慢動作，會變速並切換導播鏡頭，有鷹眼落點和擊球特寫。
- **戰術教室**：有示範和演練，教練會說明每一球「為什麼」這樣打。
- **能力成長與平行時空復盤**：依比賽表現診斷弱點、安排練習。復盤可以回到關鍵球，試試看換一種打法會怎樣。
- **自訂球員**：男女體型、六種髮型，膚色和髮色可以自己調，球衣與球拍配色從闖關賽取得。
- **輔助等級**：入門、實戰、擬真三種。來球會出界時，落點圈會變紅。

## 操作

| 動作 | 鍵盤 | 手機 |
|---|---|---|
| 移動 | WASD 或方向鍵 | 左下搖桿，或點地面跑位 |
| 揮拍（高遠球／挑球） | 空白鍵 | 主按鈕 |
| 吊球／放網 | F | 「吊球」 |
| 殺球／撲球 | K | 「殺球」 |
| 飛撲救球 | J | 「飛撲」 |
| 跳躍 | H | 「跳躍」鍵 |
| 換視角 | V | 「換視角」 |
| 重新開始 | R | 選單 |
| 結束回放 | Esc | — |

## 本機執行

需要 Node.js 18 以上，或 Python 3。

```
npm run serve       # 開啟 http://localhost:8000/
npm test            # 單元測試：物理校準、計分、判界、導播
npm run e2e         # 瀏覽器端對端測試（需要本機有 Chrome 或 Edge，約 4 分鐘）
```

因為瀏覽器不允許從 file:// 載入 ES 模組，請不要直接雙擊 `index.html`，要透過本機伺服器開啟。

網址加上 `?debug` 會開啟除錯模式，可以在主控台用 `window.__game` 操作遊戲。

## 專案結構

```
public/              網站本體（部署時只上傳這個資料夾）
  index.html         頁面結構
  styles/ui.css      介面樣式
  src/game/          遊戲程式（原生 ES 模組）
    match.js         比賽流程
    ai.js            電腦的強度、打法、反應、選球、落點
    tour.js          闖關賽的關卡、星星與獎品（純規則）；畫面在 tourcard.js
    armik.js         持拍手 IK、防穿模、動作過渡的數學（不依賴 three.js）
    player.js        球員、動作捕捉、IK
    court.js         球場：地板、場地線、球網、落點與走位標記
    arena.js         球館：看台、觀眾、裁判、LED 廣告板、計分螢幕、燈架
    figure.js        球員外形：髮型、男女體型、球衣圖案、精細／簡化切換
    shuttle.js       擊球與失誤
    replay.js        回放
    lessons.js       戰術教室
    ...
  src/physics.js     羽球飛行物理
  src/rules.js       計分與判界
  assets/            three.js、球員動作（player.glb）、外形（figure.glb）、字型
tests/               Node 單元測試
tests/e2e/           無頭瀏覽器測試
mocap-src/tools/     動作捕捉流程：影片 → MediaPipe 姿勢 → 遊戲骨架
model-src/           球員與球拍模型的產生程式（Blender）
```

## 部署

網站放在 Cloudflare Pages：https://shuttle-club.pages.dev ，設定在 `wrangler.jsonc`。推上 GitHub 不會自動部署。

```
npm run deploy          # 第一次執行會開瀏覽器登入 Cloudflare
```

## 版本紀錄

每一版的詳細變更、量測數據和已知限制都寫在 [RELEASE.md](RELEASE.md)。

## 授權與來源

- three.js r170、OrbitControls、GLTFLoader 採 MIT 授權，授權條款見 [public/assets/LICENSE](public/assets/LICENSE)。
- 比分數字使用 Barlow Semi Condensed 字型，採 SIL OFL 1.1 授權，條款見 [public/assets/fonts/OFL.txt](public/assets/fonts/OFL.txt)。
- 球員與球拍模型是這個專案自己做的，產生程式在 [model-src/](model-src/)。
- 球員動作是用 MediaPipe 從公開教學影片擷取的姿勢資料，僅供非商業用途。原始影片不收錄在這個倉庫裡。
