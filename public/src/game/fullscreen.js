// 全螢幕：Android 與平板直接切換並轉成橫向；iPhone 的瀏覽器不提供全螢幕，改教玩家加入主畫面。
import { el } from './core.js';
import { toast } from './prefs.js';

const standalone = () =>
  navigator.standalone === true || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
const root = document.documentElement;

export async function enterFullscreen() {
  if (!document.fullscreenEnabled || !root.requestFullscreen) {
    toast(
      /iPhone|iPod/.test(navigator.userAgent)
        ? 'iPhone 請用 Safari 開啟，點「分享」→「加入主畫面」，之後從主畫面打開就是全螢幕。'
        : '這個瀏覽器不能切換全螢幕。請改用 Chrome 開啟，或把網頁加到主畫面再打開。',
      7000,
    );
    return;
  }
  try {
    await root.requestFullscreen({ navigationUI: 'hide' });
    // 只有全螢幕時才能鎖定方向；不支援的裝置照原本方向顯示。
    await screen.orientation?.lock?.('landscape');
  } catch {}
}
export function setupFullscreen() {
  const buttons = ['padFull', 'rotateFull', 'fullMenu'].map(el);
  // 電腦可用 F11，不佔畫面；已經是全螢幕或從主畫面開啟時也不顯示。
  const show = () => {
    const on = document.body.classList.contains('touch-ui') && !standalone() && !document.fullscreenElement;
    document.body.classList.toggle('can-full', on);
  };
  for (const b of buttons) b.onclick = enterFullscreen;
  document.addEventListener('fullscreenchange', show);
  addEventListener('inputmodechange', show);
  show();
}
