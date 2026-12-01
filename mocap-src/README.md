# 揮拍動作捕捉流程

影片 → MediaPipe 3D 姿勢 → 遊戲骨架 → `public/assets/models/player.glb`

這個資料夾只有 `tools/` 和本說明進版本控制。影片、`out/`、`pose.task` 只留在本機，也不會部署。

## 需要的工具

- Python 環境：mediapipe、opencv-python、yt-dlp
  - 目前用的是 `%TEMP%\shuttle-phase2\env`，裡面已裝好。
- `pose.task`：MediaPipe Pose Landmarker（full）模型，Apache 2.0 授權，放在本資料夾。

## 步驟

1. 下載影片到本資料夾。

   ```
   python -m yt_dlp -f "bv*[height<=720][ext=mp4]" -o "%(id)s.%(ext)s" -- <影片 ID>
   ```

   - ID 開頭是 `-` 時，下載後請改檔名去掉開頭的 `-`。
   - 優先找側面、全身入鏡的教學示範，其次是轉播的慢動作重播。底線高角度的一般轉播畫面追蹤品質差。

2. 擷取姿勢。

   ```
   python tools/extract.py <片段名> <影片檔> <起始幀> <結束幀> [x0,y0,x1,y1]
   ```

   - 最後的方框參數是第一幀球員所在的範圍，用 0–1 的比例座標表示。
   - 擷取後檢查 `out/<片段名>.jpg`：紅點是右手腕，洋紅點是左手腕，要確認它們跟著正確的手。

3. 找擊球影格，並確認左右手沒有互換。

   ```
   python tools/check.py <片段名> [起始 結束]
   ```

   - 擊球影格：通常是持拍手腕最高、速度最快的那幾幀。
   - 某一行出現「疑似左右互換」就要縮短範圍。
   - 教學影片常在擊球瞬間凍結畫面，請跳過凍結的影格（參考 `serve-high` 的拼接方式）。

4. 在 `tools/retarget.mjs` 的 `CLIPS` 填入片段設定。

   | 欄位 | 填什麼 |
   |---|---|
   | `frames` | 要用的影格（可拼接） |
   | `contact` | 擊球影格 |
   | `heading` | 面向網子的方向 |
   | `taps` | 平滑程度 |
   | `source` | 影片來源 |

   `heading` 可以填：
   - `'chest+3'`：頭頂球，用擊球後 3 幀的胸口方向；
   - `'reach'`：網前球，用伸手方向；
   - `'velocity'`：挑球，用手腕速度方向；
   - 角度：直接指定，0° 是背對鏡頭。

5. 在專案根目錄執行轉換。

   ```
   node mocap-src/tools/retarget.mjs
   ```

   同名片段會被取代，並自動把軀幹前傾限制在 45° 以內。

   全身動作（例如飛撲）要在設定加上 `full: true`：
   - 關節改為相對骨盆計算；
   - 另外輸出骨盆旋轉與臀部高度（依腿長換算成模型尺寸）；
   - 不套用前傾限制。

   需要自訂時間軸時，用 `phases` 標出分段影格。

6. 驗證並記錄。
   - 執行 `npm run e2e`。「正式 GLB」測試會檢查九種揮拍的擊球時間、拍面位置與回放；「揮拍連續」測試會檢查拍子不會單幀翻轉。
   - 在 `public/assets/LICENSE` 補上來源。
