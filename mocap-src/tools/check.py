"""檢查擷取結果：左右互換（肩線方向單幀急轉）、持拍手腕高度與速度，協助選擇片段範圍與擊球影格。
用法：python check.py <名稱> [起始 結束]"""
import json, sys, math, pathlib
d = json.load(open(pathlib.Path(__file__).resolve().parent.parent / 'out' / f'{sys.argv[1]}.json'))
a, b = (int(sys.argv[2]), int(sys.argv[3])) if len(sys.argv) > 3 else (d['first'], d['last'])
prev = None
print('影格  肩線方向  轉動  右腕高(相對肩)  右腕速度  可見度')
for k, fr in enumerate(d['frames']):
    f = fr['frame']
    if f < a or f > b: continue
    w = fr['world']; sx, sz = w[12][0] - w[11][0], w[12][2] - w[11][2]
    yaw = math.degrees(math.atan2(sz, sx)); turn = 0 if prev is None else (yaw - prev + 180) % 360 - 180; prev = yaw
    flag = '  ← 疑似左右互換' if abs(turn) > 60 else ''
    print(f'{f:5d}  {yaw:7.0f}°  {turn:5.0f}°  {w[16][1] - w[12][1]:+.2f} m  {d["wristSpeed"]["right"][k]:6.1f}  {w[16][3]:.2f}{flag}')
