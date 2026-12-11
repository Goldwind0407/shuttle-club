// 啟動：建立遊戲、載入動作捕捉模型、註冊離線快取。
// 由 index.html 拆出；各檔以原生 ES 模組互相匯入，不需建置步驟。
import { SimulatorEngine } from './engine.js';
import { loadMotionPlayers } from './player.js';

let game;
try{game=new SimulatorEngine()}catch(error){
 console.error(error);
 const box=document.getElementById('error');
 if(box)box.textContent='這個瀏覽器無法啟動 3D 畫面（WebGL 不可用）。請換用較新的 Chrome、Edge 或 Safari，或確認硬體加速已開啟。';
 throw error;
}
export {game};
game.motionReady=loadMotionPlayers(game);
if(new URLSearchParams(location.search).has('debug'))window.__game=game; // 僅供自動化測試
if(window.isSecureContext&&'serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').catch(console.warn);
