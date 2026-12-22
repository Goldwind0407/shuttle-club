# 球員與球拍模型

程式造型 → Blender 轉成網格 → `public/assets/models/figure.glb`

模型全部由這裡的程式產生，沒有使用外部素材。只有重做模型時才需要這個資料夾，遊戲本身不需要。

## 重做

需要 Python 3（numpy）和免費的 Blender 4.5 LTS（`winget install BlenderFoundation.Blender.LTS.4.5`）。Blender 裝在別的位置時，用環境變數 `BLENDER` 指定執行檔。

```
python model-src/build.py                 # 全部重做，約 1 分鐘
python model-src/build.py head hair-bob   # 只重做指定的零件
```

第一次執行要全部重做，之後才能只重做一部分（其他零件會沿用 `model-src/out/` 裡的中間檔）。

## 檔案

| 檔案 | 內容 |
|---|---|
| `sdf.py` | 造型工具：用距離場組合圓球、管子、斷面，再轉成網格、減面、算接觸陰影 |
| `figure.py` | 造型本體：男女身體、頭、六種髮型、球拍、背號貼片，以及每個頂點跟著哪個關節 |
| `pack.py` | 壓縮並打包成 `figure.glb` |
| `build.py` | 同時開幾個 Blender 執行，最後打包 |

## 規則

- 座標和遊戲相同：y 向上、−z 向前、+x 是持拍側，單位公尺。
- 關節位置寫在 `figure.py` 開頭，必須和 `player.glb` 的骨架一致。拍面中心固定在握把往上 0.54 m，擊球判定用的就是這一點。
- 每個零件都有精細版和簡化版（名稱加 `-lo`）。
- 隊色、膚色、髮色和球衣圖案不在模型裡，由 `public/src/game/figure.js` 上色。每個頂點只記錄屬於哪一種材料。
