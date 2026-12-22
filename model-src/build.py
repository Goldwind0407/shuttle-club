# 重做球員模型：python model-src/build.py [群組…]，沒給群組就全部重做（約 1 分鐘）。
# 需要 Blender 4.5 LTS（免費，winget install BlenderFoundation.Blender.LTS.4.5）與 numpy；遊戲本身不需要。
import os, subprocess, sys
from pathlib import Path

here = Path(__file__).resolve().parent
work = here / 'out'
blender = os.environ.get('BLENDER', r'C:\Program Files\Blender Foundation\Blender 4.5\blender.exe')
# 分成幾個 Blender 同時跑；每組的工作量差不多
jobs = [[g] for g in sys.argv[1:]] or [['body-m'], ['body-f'], ['head', 'racket'], ['hair-crop', 'hair-sweep'], ['hair-curls', 'hair-bob'], ['hair-pony', 'hair-bun']]
work.mkdir(exist_ok=True)
running = [(j, subprocess.Popen([blender, '-b', '--factory-startup', '--python-exit-code', '1', '-P', str(here / 'figure.py'), '--', str(here), str(work), *j],
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env={**os.environ, 'PYTHONUTF8': '1'})) for j in jobs]
failed = False
for j, p in running:
    log = p.communicate()[0].decode('utf-8', 'replace')
    failed |= p.returncode != 0
    print(log if p.returncode else '\n'.join(x for x in log.splitlines() if x.startswith('OK')))
if failed:
    sys.exit('Blender 執行失敗')
subprocess.run([sys.executable, str(here / 'pack.py'), str(work), str(here.parent / 'public/assets/models/figure.glb')], check=True, env={**os.environ, 'PYTHONUTF8': '1'})
