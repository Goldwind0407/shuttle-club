"""從影片擷取單一球員的 3D 姿勢（MediaPipe Pose Landmarker）。

用法：python extract.py <名稱> <影片> <起始影格> <結束影格> [x0,y0,x1,y1]
  最後一個參數是第一幀的球員範圍（0–1 的比例座標），省略時用整個畫面。
輸出（在 mocap-src/out/）：
  <名稱>.json   每幀 33 點世界座標 [x, y(上), z, 可見度] 與影像座標、手腕速度
  <名稱>.jpg    疊上骨架的檢查圖（每 3 幀一張）
之後每一幀都以前一幀的骨架範圍放大裁切，只追同一位球員，也讓小人物有足夠解析度。
"""
import cv2, json, sys, pathlib, numpy as np, mediapipe as mp
from mediapipe.tasks.python import BaseOptions, vision

here = pathlib.Path(__file__).resolve().parent
src, out = here.parent, here.parent / 'out'
out.mkdir(exist_ok=True)
MODEL = here.parent / 'pose.task'  # MediaPipe Pose Landmarker（Apache 2.0），放在 mocap-src/，不進版本控制
EDGES = [(11, 12), (11, 13), (13, 15), (12, 14), (14, 16), (11, 23), (12, 24), (23, 24), (23, 25), (25, 27), (24, 26), (26, 28), (27, 31), (28, 32), (15, 19), (16, 20)]

name, video, first, last = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
hint = [float(v) for v in sys.argv[5].split(',')] if len(sys.argv) > 5 else [0, 0, 1, 1]
cap = cv2.VideoCapture(str(src / video)); fps = cap.get(cv2.CAP_PROP_FPS); W, H = int(cap.get(3)), int(cap.get(4))
cap.set(cv2.CAP_PROP_POS_FRAMES, first)
opts = vision.PoseLandmarkerOptions(base_options=BaseOptions(model_asset_path=str(MODEL)), running_mode=vision.RunningMode.VIDEO,
                                    min_pose_detection_confidence=.3, min_pose_presence_confidence=.3, min_tracking_confidence=.3)
box = [hint[0] * W, hint[1] * H, hint[2] * W, hint[3] * H]
frames, sheet = [], []
with vision.PoseLandmarker.create_from_options(opts) as tracker:
    for f in range(first, last + 1):
        ok, img = cap.read()
        if not ok: raise SystemExit(f'影片在第 {f} 幀結束')
        # 找不到球員時依序改用：放大 1.6 倍的範圍、第一幀的範圍
        cx0, cy0 = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
        bigger = [cx0 - (box[2] - box[0]) * .8, cy0 - (box[3] - box[1]) * .8, cx0 + (box[2] - box[0]) * .8, cy0 + (box[3] - box[1]) * .8]
        first_box = [hint[0] * W, hint[1] * H, hint[2] * W, hint[3] * H]
        for k, attempt in enumerate((box, bigger, first_box)):
            l, t, r, b = [int(round(v)) for v in (max(0, attempt[0]), max(0, attempt[1]), min(W, attempt[2]), min(H, attempt[3]))]
            crop = img[t:b, l:r]; scale = 512 / crop.shape[0]; crop = cv2.resize(crop, (max(8, int(crop.shape[1] * scale)), 512))
            res = tracker.detect_for_video(mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(crop, cv2.COLOR_BGR2RGB)), int((f - first) * 1000 / fps) * 3 + k)
            if res.pose_world_landmarks: break
        else:
            raise SystemExit(f'第 {f} 幀找不到球員（範圍 {l},{t},{r},{b}）')
        img_pts = [[l + p.x * crop.shape[1] / scale, t + p.y * 512 / scale] for p in res.pose_landmarks[0]]
        world = [[p.x, -p.y, -p.z, p.visibility] for p in res.pose_world_landmarks[0]]
        frames.append({'frame': f, 'world': world, 'image': img_pts})
        # 下一幀的裁切：骨架外框放大，保持直式比例
        xs, ys = [p[0] for p in img_pts], [p[1] for p in img_pts]
        cx, cy, h = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2, max(max(ys) - min(ys), (max(xs) - min(xs)) * 1.1)
        h = max(h * 1.7, H * .3); box = [cx - h * .55, cy - h / 2, cx + h * .55, cy + h / 2]
        if (f - first) % 3 == 0:
            view = img.copy()
            for a, c in EDGES: cv2.line(view, tuple(map(int, img_pts[a])), tuple(map(int, img_pts[c])), (0, 255, 255) if a % 2 == 0 and c % 2 == 0 else (255, 120, 0), 2)
            cv2.circle(view, tuple(map(int, img_pts[16])), 6, (0, 0, 255), -1); cv2.circle(view, tuple(map(int, img_pts[15])), 6, (255, 0, 255), -1)
            y0, y1, x0, x1 = int(max(0, cy - h / 2)), int(min(H, cy + h / 2)), int(max(0, cx - h * .4)), int(min(W, cx + h * .4))
            tile = cv2.resize(view[y0:y1, x0:x1], (200, 260)); cv2.putText(tile, str(f), (3, 16), 0, .55, (0, 255, 0), 2); sheet.append(tile)

# 手腕在影像上的速度（以軀幹長度為單位／秒），用來找擊球瞬間
def speed(i):
    s = []
    for k, fr in enumerate(frames):
        a, b = frames[max(0, k - 1)]['image'], frames[min(len(frames) - 1, k + 1)]['image']
        torso = np.linalg.norm(np.subtract(fr['image'][11], fr['image'][23])) or 1
        s.append(float(np.linalg.norm(np.subtract(b[i], a[i])) / torso * fps / 2))
    return s
right, left = speed(16), speed(15)
json.dump({'name': name, 'video': video, 'fps': fps, 'first': first, 'last': last, 'frames': frames, 'wristSpeed': {'right': right, 'left': left}}, open(out / f'{name}.json', 'w'))
while len(sheet) % 8: sheet.append(np.zeros_like(sheet[0]))
cv2.imwrite(str(out / f'{name}.jpg'), np.vstack([np.hstack(sheet[i:i + 8]) for i in range(0, len(sheet), 8)]))
peak = lambda s: first + int(np.argmax(s))
print(f'{name}: {len(frames)} 幀 @ {fps:.2f} fps；右腕速度峰值在第 {peak(right)} 幀（{max(right):.1f}），左腕在第 {peak(left)} 幀（{max(left):.1f}）；'
      f'持拍手腕最低可見度 {min(f["world"][16][3] for f in frames):.2f}')
