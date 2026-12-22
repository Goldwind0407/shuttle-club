// 啟動：建立遊戲、載入動作捕捉模型、註冊離線快取。
// 由 index.html 拆出；各檔以原生 ES 模組互相匯入，不需建置步驟。
import { SimulatorEngine } from './engine.js';
import { loadMotionPlayers } from './player.js';
import { toast } from './prefs.js';

export const game = new SimulatorEngine();
game.motionReady = loadMotionPlayers(game);
game.motionReady.then(ok => {
  if (!ok) toast('球員動作檔沒有載入成功，先用簡易動作。遊戲可以照常玩，網路恢復後重新整理即可。', 6000);
});
if (new URLSearchParams(location.search).has('debug')) window.__game = game; // 僅供自動化測試
if (window.isSecureContext && 'serviceWorker' in navigator)
  navigator.serviceWorker.register('./sw.js').catch(console.warn);
