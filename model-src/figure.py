# 球員與球拍的造型。用法（build.py 會代為執行）：
#   blender -b --factory-startup -P figure.py -- <這個資料夾> <輸出資料夾> <群組…>
# 群組：body-m body-f head hair-crop hair-sweep hair-curls hair-bob hair-pony hair-bun racket
# 座標與遊戲相同（公尺）：y 向上、-z 向前、+x 持拍側；關節位置必須和 player.js 的骨架一致。
import sys, pickle, time
HERE, OUT, *GROUPS = sys.argv[sys.argv.index('--') + 1:]
sys.path.insert(0, HERE)
from sdf import *

BONES = ['Pelvis', 'Chest', 'UpperBody', 'Head', 'Shirt', 'LHip', 'LKnee', 'LFoot', 'LToe', 'LArm', 'LElbow',
         'RHip', 'RKnee', 'RFoot', 'RToe', 'RArm', 'RElbow']
SWAP = [0, 1, 2, 3, 4, 11, 12, 13, 14, 15, 16, 5, 6, 7, 8, 9, 10]
# 上色方式（figure.js 的著色器用同一組編號）：固定色、膚色、球衣圖案、髮色、女生才有、隊伍純色、短褲
FIX, SKIN, SHIRT, HAIR, GIRL, TEAM, SHORTS = range(7)
WHITE, INK = (.93, .95, .96), (.020, .034, .052)
parts = []


def W(v, **k):
    w = np.zeros((len(v), 17))
    for name, x in k.items():
        w[:, BONES.index(name)] += x
    return w


def rigid(name): return lambda v: W(v, **{name: 1.})


def add(slot, tint, meshes, weight, gloss=.86, flat=False):
    """flat：貼在臉上的薄片，不投射也不接受環境光遮蔽。"""
    for level, m in enumerate(meshes):
        if m:
            parts.append(dict(m, level=level, slot=slot, tint=tint, gloss=gloss, w=weight(m['v']), flat=flat))


def both(slot, tint, meshes, weight, gloss=.86):
    """右側做好後鏡射到左側，骨頭左右互換。"""
    add(slot, tint, meshes, weight, gloss)
    add(slot, tint, [mirror(m) for m in meshes], lambda v: weight(v * A([-1, 1, 1]))[:, SWAP], gloss)


def sym(p): return np.concatenate([np.abs(p[..., :1]), p[..., 1:]], -1)


SHOULDER, ELBOW, WRIST = A([.235, 1.36, 0]), A([.30, 1.13, 0]), A([.30, .96, -.12])
ADIR, FDIR = (ELBOW - SHOULDER) / L(ELBOW - SHOULDER), (WRIST - ELBOW) / L(WRIST - ELBOW)


# ── 身體 ─────────────────────────────────────────────────────
def body(girl):
    slim = .90 if girl else 1.
    if girl:
        torso = [[.845, .180, .134, .003], [.90, .170, .126, .002], [.97, .156, .117, -.001], [1.06, .160, .117, -.004],
                 [1.17, .182, .134, -.010], [1.25, .195, .143, -.012], [1.33, .190, .124, -.002], [1.39, .144, .097, .003],
                 [1.425, .093, .080, .002], [1.455, .069, .067, -.002], [1.48, .060, .062, -.004]]
        sleeve = [[.175, 1.335, .002, .058], [.236, 1.318, .002, .060], [.268, 1.262, .002, .055], [.291, 1.20, .002, .056],
                  [.310, 1.13, .002, .059]]
    else:
        torso = [[.845, .187, .137, .002], [.90, .181, .131, .001], [.97, .174, .124, -.002], [1.06, .183, .127, -.003],
                 [1.17, .200, .138, -.004], [1.27, .216, .143, -.002], [1.34, .210, .128, .002], [1.39, .158, .103, .004],
                 [1.425, .098, .082, .002], [1.455, .070, .068, -.002], [1.48, .060, .062, -.004]]
        sleeve = [[.175, 1.335, .002, .064], [.236, 1.316, .002, .066], [.270, 1.262, .002, .060], [.293, 1.20, .002, .0605],
                  [.312, 1.13, .002, .063]]

    def folds(p):
        x, y, z = p[..., 0], p[..., 1], p[..., 2]
        a = np.sin(38 * y + 16 * x + 5 * np.sin(9 * x + 2.2 * z)) * ss(y, 1.13, .93) * .0030
        b = np.sin(46 * (y + .75 * np.abs(x)) + 4 * np.sin(13 * z)) * ss(np.abs(x), .10, .19) * ss(y, 1.10, 1.22) * ss(y, 1.36, 1.27)
        return a + b * .0026

    def shirt(p):
        q, y = sym(p), p[..., 1]
        d = smin(loft(q, torso), smax(tube(q, sleeve), plane(q, SHOULDER + ADIR * .158, ADIR), .006), .030) + folds(p)
        d = smax(d, .868 - y, .006)
        d = smax(d, y - (1.437 + .10 * np.clip(p[..., 2], -.09, .09)), .005)
        d = smax(d, -smax(loft(q, torso) + .012, y - .892, .004), .005)  # 下襬與袖口內側是空的
        return smax(d, -smax(tube(q, sleeve) + .010, -plane(q, SHOULDER + ADIR * .128, ADIR), .004), .005)

    def on_torso(v):
        up, q = ss(v[:, 1], .88, 1.03), sym(v)
        w, near, pr = W(v, Pelvis=1 - up), loft(q, torso) - tube(q, sleeve), (q - SHOULDER) @ ADIR
        s = np.maximum(ss(near, -.030, .040) * ss(pr, -.075, .045) * ss(q[:, 0], .13, .215), ss(near, -.012, .012) * ss(pr, .06, .105))
        w[:, BONES.index('Shirt')] += up * (1 - s)
        w[np.arange(len(v)), np.where(v[:, 0] > 0, BONES.index('RArm'), BONES.index('LArm'))] += up * s
        return w

    add(SHIRT, (1, 1, 1), build(shirt, (-.42, .83, -.19), (.42, 1.48, .19), .0055, 3200, 900), on_torso, .9)

    def collar(p):
        x, y, z = p[..., 0], p[..., 1], p[..., 2]
        r = np.sqrt((x / .079) ** 2 + ((z + .001) / .075) ** 2)
        return np.sqrt(((r - 1) * .077) ** 2 + ((y - 1.438 - .10 * np.clip(z, -.09, .09)) * .62) ** 2) - .0095
    add(FIX, WHITE, build(collar, (-.11, 1.40, -.11), (.11, 1.48, .11), .003, 360, 110), rigid('Shirt'), .9)

    # 背號：貼著背部表面的一小片，跟著衣服彎
    nx, ny = 11, 8
    X, Y = np.meshgrid(np.linspace(-.105, .105, nx), np.linspace(1.115, 1.315, ny), indexing='ij')
    P = np.stack([X.ravel(), Y.ravel(), np.full(nx * ny, .20)], -1)
    for _ in range(40):
        P[:, 2] -= np.clip(shirt(P) - .0022, -.01, .01)
    n = grad(shirt, P)
    n /= L(n)[:, None]
    F = [t for i in range(nx - 1) for k in range(ny - 1)
         for a in [i * ny + k] for t in ([a, a + 1, a + ny], [a + 1, a + ny + 1, a + ny])]
    F = A(F)[:, ::-1] if np.cross(P[F[0][1]] - P[F[0][0]], P[F[0][2]] - P[F[0][0]])[2] < 0 else A(F)
    number.append(dict(v=P, n=n, f=F, w=on_torso(P), uv=np.stack([(X.ravel() + .105) / .21, (Y.ravel() - 1.115) / .2], -1)))

    # 短褲／褲裙
    if girl:
        waist = [[.55, .256, .216, -.006], [.62, .240, .198, -.004], [.70, .216, .172, -.001], [.78, .186, .138, .003], [.85, .166, .122, .003],
                 [.90, .146, .106, .001], [.945, .136, .098, 0]]

        def bottom(p):
            y, a = p[..., 1], np.arctan2(p[..., 2], p[..., 0])
            pleat = np.abs(np.sin(a * 9)) ** .7 * .012 * ss(y, .84, .62)
            d = smax(smax(loft(p, waist, 2.1) + pleat, y - .915, .006), .612 - y, .005)
            return smax(d, -smax(loft(p, waist, 2.1) + pleat + .010, y - .70, .02), .004)
        box, tris = ((-.29, .59, -.25), (.29, .94, .25)), (1500, 440)
    else:
        hips = [[.70, .150, .105, .0], [.76, .176, .128, .002], [.83, .179, .130, .003], [.90, .154, .108, .001], [.945, .144, .100, 0]]
        leg = [[.098, .80, .002, .094], [.122, .70, -.002, .097], [.137, .62, -.003, .099], [.146, .55, -.003, .104], [.150, .50, -.003, .106]]

        def bottom(p):
            q = sym(p)
            x, y, z = q[..., 0], q[..., 1], q[..., 2]
            d = smin(smax(loft(q, hips), .735 - y, .03), smax(tube(q, leg), y - .82, .03), .03)
            d = d + np.sin(42 * y + 30 * x + 4 * np.sin(16 * z)) * .0022 * ss(y, .80, .62)
            d = smax(smax(d, y - .915, .006), .578 - y + .10 * (x - .14), .006)
            return smax(d, -smax(tube(q, leg) + .010, y - .603, .004), .005)
        box, tris = ((-.29, .54, -.17), (.29, .94, .17)), (1700, 480)

    def on_hips(v):
        h, r = ss(v[:, 1], .86, .70), ss(v[:, 0], -.028, .028)
        return W(v, Pelvis=1 - h, RHip=h * r, LHip=h * (1 - r))
    add(SHORTS, INK, build(bottom, *box, .0055, *tris), on_hips, .8)

    # 腿與襪子
    legs = [[.128, .74, .0, .084], [.140, .64, -.008, .080], [.147, .53, -.010, .066], [.150, .445, -.010, .0535], [.150, .385, -.001, .0505],
            [.150, .30, .013, .0560], [.150, .21, .011, .0430], [.150, .13, .005, .0345], [.150, .05, .0, .036]]
    legs = [[x, y, z, r * (slim if y > .1 else 1)] for x, y, z, r in legs]

    def skin(p):
        d = smin(tube(p, legs), ell(p, (.150, .437, -.040), (.027 * slim, .034, .020 * slim)), .022)
        d = smin(d, ell(p, (.166, .305, .030), (.026 * slim, .062, .030 * slim)), .025)
        return smin(d, ell(p, (.136, .295, .030), (.024 * slim, .055, .028 * slim)), .025)

    if girl:  # 裙下的安全褲：跨大步時露出的是布，不是腿
        safety = lambda p: smax(smax(skin(p) - .005, p[..., 1] - .80, .01), .575 - p[..., 1], .004)
        both(FIX, INK, build(safety, (.0, .56, -.12), (.26, .82, .12), .0055, 220, 90), on_hips, .9)

    def on_leg(v):
        k, f = ss(v[:, 1], .495, .365), ss(v[:, 1], .115, .065)
        return W(v, RHip=1 - k, RKnee=k * (1 - f), RFoot=k * f)
    both(SKIN, (1, 1, 1), build(lambda p: smax(smax(skin(p), p[..., 1] - (.60 if girl else .72), .01), .18 - p[..., 1], .004),
                                (.04, .17, -.11), (.25, .73, .11), .0050, 620, 210), on_leg, .62)

    def sock(p, out=0):
        y = p[..., 1]
        return smax(smax(skin(p) - .0045 - out - .0025 * ss(y, .205, .225), y - .232, .004), .06 - y, .004)
    both(FIX, WHITE, build(sock, (.08, .05, -.07), (.22, .24, .09), .0036, 260, 80), on_leg, .95)
    both(TEAM, (1, 1, 1), build(lambda p: smax(np.abs(sock(p) + .001) - .0024, np.abs(p[..., 1] - .206) - .006, .001),
                                (.08, .19, -.07), (.22, .22, .09), .0030, 150, 48, .001), on_leg, .95)

    # 鞋
    C, foot = A([.150, 0, 0]), [(0, .052, .037), (.001, .0, .036), (.003, -.05, .040), (.004, -.095, .047), (-.001, -.135, .045), (-.004, -.153, .039)]

    def outline(q): return tube(q * A([1, 0, 1]), A([[a, 0, b, r] for a, b, r in foot]), 6)

    def spring(q):
        r = q.copy()
        r[..., 1] -= 1.9 * np.clip(-(q[..., 2] + .105), 0, 1) ** 2
        return r

    def sole(p, g=0, lo=.004, hi=.032):
        q = spring(p - C)
        y = q[..., 1]
        return smax(outline(q) - .002 - g + .0035 * ss(np.abs(y - .018), .004, .018), np.maximum(y - hi - .007 * ss(q[..., 2], .0, .07), lo - y), .005)

    def upper(p):
        q = spring(p - C)
        d = tube(q, [[0, .062, .047, .0395], [0, .072, .012, .040], [.001, .065, -.030, .042], [.003, .048, -.080, .0430], [-.001, .039, -.125, .039], [-.003, .034, -.148, .032]])
        d = smin(d, tube(q, [[0, .075, .018, .040], [0, .112, .022, .043]]), .02)
        d = smax(smax(d, outline(q) - .0005, .012), .024 - q[..., 1], .003)
        d = smax(d, q[..., 1] - (.108 + .10 * np.clip(q[..., 2] - .02, -.03, .04)), .006)
        return smax(d, -np.maximum(tube(q, [[0, .09, .016, .0375], [0, .14, .020, .040]]), .093 - q[..., 1]), .004)

    def on_shoe(v):
        t = ss(v[:, 2], -.055, -.115)
        return W(v, RFoot=1 - t, RToe=t)
    both(FIX, (.95, .96, .97), build(upper, (.09, .015, -.21), (.21, .14, .10), .0036, 620, 190), on_shoe, .5)
    both(FIX, (.88, .90, .90), build(lambda p: sole(p, .0, .012), (.09, -.005, -.22), (.21, .06, .11), .0034, 320, 100), on_shoe, .6)
    both(FIX, (.42, .24, .10), build(lambda p: sole(p, .0008, .003, .012), (.09, -.005, -.22), (.21, .06, .11), .0032, 200), on_shoe, .7)

    def swoosh(p):
        q = (p - C) * A([0, 1, 1])
        a = tube(q, [[0, .030, .012, .004], [0, .040, -.030, .010], [0, .066, -.055, .007]])
        b = tube(q, [[0, .030, .040, .004], [0, .055, .012, .009], [0, .088, -.004, .005]])
        return np.maximum(np.minimum(a, b), .012 - np.abs(p[..., 0] - .15))
    both(TEAM, (1, 1, 1), build(lambda p: smax(np.abs(upper(p) + .0008) - .0024, swoosh(p), .001), (.09, .02, -.09), (.21, .11, .07), .0025, 230, 60, .002), on_shoe, .5)

    def laces(p):
        q, k = p - C, np.full(p.shape[:-1], 9.)
        for i in range(5):
            k = np.minimum(k, np.abs(-.030 - .0145 * i - q[..., 2] + .10 * np.abs(q[..., 0])) - .0028)
        return np.maximum(np.maximum(k, np.abs(q[..., 0]) - .021), .045 - q[..., 1])
    both(FIX, (.50, .55, .60), build(lambda p: smax(np.abs(upper(p) + .0005) - .0030, laces(p), .001), (.12, .03, -.11), (.18, .13, -.01), .0024, 170), on_shoe)

    # 手臂、護腕、非持拍手
    arm = [[.232, 1.33, .0, .047], [.250, 1.285, .001, .050], [.272, 1.215, .001, .0465], [.292, 1.155, .004, .0395], [.300, 1.118, -.004, .0385],
           [.302, 1.075, -.036, .0405], [.301, 1.025, -.074, .0335], [.300, .985, -.102, .0265], [.300, .955, -.1235, .0245]]
    arm = [[x, y, z, r * slim] for x, y, z, r in arm]

    def on_arm(v):
        k = ss((v - ELBOW) @ FDIR, -.040, .045)
        return W(v, RArm=1 - k, RElbow=k)
    both(SKIN, (1, 1, 1), build(lambda p: smax(smax(tube(p, arm), plane(p, WRIST + FDIR * .012, FDIR), .006), plane(p, SHOULDER + ADIR * .118, -ADIR), .004),
                                (.18, .93, -.17), (.36, 1.31, .07), .0045, 460, 150), on_arm, .62)
    both(FIX, WHITE, build(lambda p: smax(tube(p, arm) - .0065, np.abs((p - WRIST) @ FDIR + .047) - .0155, .006),
                           (.25, .95, -.15), (.35, 1.06, -.03), .003, 130, 48), on_arm, .95)
    across = A([0, -FDIR[2], FDIR[1]])
    across = -across if across[2] > 0 else across

    def hand(p):  # 右側座標：掌心朝身體，手指自然微彎
        q = p - WRIST
        u = np.stack([q[..., 0], q @ FDIR, q @ across], -1)
        d = smin(ell(u, (-.001, .044, 0), (.0155, .044, .036)), tube(u, [[0, -.012, 0, .0235 * slim], [0, .02, 0, .021]]), .02)
        for i, (s, l, r) in enumerate([(.0265, .054, .0088), (.0092, .060, .0092), (-.0085, .056, .0088), (-.0250, .045, .0078)]):
            a = .35 + .10 * i
            k = [0, .066 - .05 * abs(s - .006), s]
            m = [k[0] - l * .45 * np.sin(a * .6), k[1] + l * .45 * np.cos(a * .6), s * 1.03]
            e = [m[0] - l * .55 * np.sin(a * 2.2), m[1] + l * .55 * np.cos(a * 2.2), s]
            d = smin(d, tube(u, [[*k, r * 1.08], [*m, r], [*e, r * .86]], 6), .0055)
        return smin(d, tube(u, [[-.006, .018, .024, .0130], [-.012, .045, .045, .0105], [-.016, .068, .050, .0088]], 6), .012)
    add(SKIN, (1, 1, 1), [mirror(m) for m in build(hand, (.23, .80, -.27), (.34, .99, -.05), .0028, 950, 230)], rigid('LElbow'), .62)


number = []
# ── 頭 ───────────────────────────────────────────────────────
# 先用原尺寸設計，再以下巴附近為中心整個放大，頭身比才可愛。
HS, HC = 1.24, A([0, 1.525, -.030])


def big(f): return lambda p: f((p - HC) / HS + HC) * HS
def grow(x): return (A(x, float) - HC) * HS + HC


def skull(p):
    q = sym(p)
    d = ell(q, (0, 1.655, -.018), (.1120, .100, .121))
    d = smin(d, ell(q, (0, 1.592, -.040), (.1030, .080, .097)), .05)
    d = smin(d, ell(q, (.046, 1.574, -.084), (.045, .037, .040)), .045)
    return smin(d, ell(q, (0, 1.523, -.088), (.034, .023, .034)), .050)


def face(p):
    q = sym(p)
    d = smin(skull(p), tube(p, [[0, 1.42, .010, .050], [0, 1.49, .002, .0455], [0, 1.56, -.006, .050]]), .026)
    d = smax(d, -ell(q, (.043, 1.614, -.172), (.034, .030, .030)), .030)  # 眼睛一帶略平
    d = smin(d, tube(q, [[0, 1.603, -.1385, .0050], [0, 1.5885, -.1455, .0098]]), .013)  # 小圓鼻
    ear = smin(ell(q, (.1155, 1.612, .004), (.0125, .029, .020)), ell(q, (.110, 1.594, -.002), (.010, .015, .012)), .01)
    return smin(d, smax(ear, -ell(q, (.1285, 1.615, -.001), (.0085, .018, .011)), .006), .008)


def on_head(v):
    k = ss(v[:, 1], 1.455, 1.525)
    return W(v, UpperBody=1 - k, Head=k)


def head():
    meshes = build(lambda p: smax(big(face)(p), 1.405 - p[..., 1], .004), (-.18, 1.39, -.24), (.18, 1.83, .15), .0040, 3300, 950)

    def blush(v):
        u = (v - HC) / HS + HC
        k = np.exp(-(((np.abs(u[:, 0]) - .067) / .019) ** 2 + ((u[:, 1] - 1.578) / .014) ** 2)) * (u[:, 2] < -.05) * .55
        return 1 - k[:, None] * (1 - A([1.0, .56, .54]))
    for level, m in enumerate(meshes):
        parts.append(dict(m, level=level, slot=SKIN, tint=blush(m['v']), gloss=.62, w=on_head(m['v']), flat=False))

    def piece(slot, color, region, out, box, h, tris, low=0, thick=.0012, gloss=.35):
        lo, hi = box
        f = big(lambda p: smax(np.abs(face(p) - out + .001) - thick - .001, region(p), .0006))
        add(slot, color, build(f, grow(lo), grow(hi), h, tris, low, .0012 + out * .6), rigid('Head'), gloss, True)

    def oval(p, cx, cy, rx, ry, n=2., lean=0):
        x = np.abs(p[..., 0]) - cx
        return ((np.abs(x / rx) ** n + np.abs((p[..., 1] - cy - lean * x) / ry) ** n) ** (1 / n) - 1) * min(rx, ry)
    eyes = ((-.075, 1.580, -.18), (.075, 1.645, -.08))
    white = lambda p: oval(p, .0430, 1.6120, .0172, .0208, 2.3, .06)
    iris = lambda p: np.maximum(oval(p, .0422, 1.6125, .0150, .0206), white(p) + .0003)
    piece(FIX, (.95, .96, .97), white, .0006, eyes, .0013, 420, 90)
    piece(FIX, (.070, .026, .012), iris, .0014, eyes, .0012, 340, 90)
    piece(FIX, (.36, .155, .055), lambda p: np.maximum(oval(p, .0422, 1.6030, .0112, .0088), iris(p) + .0017), .0020, eyes, .0010, 200)
    piece(FIX, (.004, .003, .004), lambda p: oval(p, .0422, 1.6140, .0078, .0108), .0024, eyes, .0010, 200)

    def glint(p):  # 兩眼的反光在同一側
        x, y = p[..., 0] - np.where(p[..., 0] > 0, .0418, -.0418), p[..., 1]
        return np.minimum(np.hypot(x + .0048, (y - 1.6200) * .9) - .0044, np.hypot(x - .0050, y - 1.6035) - .0021)
    piece(FIX, (1, 1, 1), glint, .0032, eyes, .0009, 200, 44)

    def lash(p):
        x = np.abs(p[..., 0]) - .0430
        return np.maximum(np.abs(white(p) - .0006) - .0017 - .0010 * ss(x, -.012, .014), 1.6180 + .12 * x - p[..., 1])
    piece(FIX, (.012, .008, .008), lash, .0030, eyes, .0010, 420, 110)

    def lashes(p):  # 女生：眼尾兩撮睫毛
        x = np.stack([np.abs(p[..., 0]) - .0430, p[..., 1], 0 * p[..., 0]], -1)
        a = tube(x, [[.0110, 1.6285, 0, .0026], [.0170, 1.6320, 0, .0019], [.0210, 1.6370, 0, .0005]])
        return np.minimum(a, tube(x, [[.0150, 1.6225, 0, .0026], [.0210, 1.6235, 0, .0019], [.0255, 1.6265, 0, .0005]]))
    piece(GIRL, (.012, .008, .008), lashes, .0032, ((-.082, 1.60, -.18), (.082, 1.655, -.07)), .0010, 220, 60)
    flat = lambda p: np.stack([np.abs(p[..., 0]), p[..., 1], 0 * p[..., 0]], -1)
    piece(HAIR, (.8, .8, .8), lambda p: tube(flat(p), [[.0285, 1.6510, 0, .0030], [.044, 1.6545, 0, .0038], [.0590, 1.6485, 0, .0018]]), .0022,
          ((-.075, 1.635, -.18), (.075, 1.665, -.08)), .0013, 260, 70, .0018, .8)
    smile = lambda p: tube(flat(p), [[0, 1.5555, 0, .0014], [.0090, 1.5568, 0, .0014], [.0165, 1.5610, 0, .0010]])
    mouth = ((-.03, 1.535, -.18), (.03, 1.575, -.10))
    piece(FIX, (.16, .035, .030), smile, .0014, mouth, .0009, 240, 60, gloss=.7)
    piece(GIRL, (.62, .115, .120), lambda p: np.maximum(np.minimum(oval(p, 0, 1.5510, .0115, .0042), oval(p, .0045, 1.5580, .0060, .0024)), -9), .0010, mouth, .0010, 160, 40, gloss=.4)


# ── 髮型 ─────────────────────────────────────────────────────
def scalp(p, thick, front=1.714):
    """貼著頭皮的一層：前額、鬢角、耳後、後頸的髮際線。"""
    x, y, z = np.abs(p[..., 0]), p[..., 1], p[..., 2]
    line = front - .028 * ss(x, .045, .085) * ss(z, -.125, -.085) - .050 * ss(z, -.075, -.045) - .045 * ss(z, -.004, .026) - .046 * ss(z, .028, .07)
    return smax(skull(p) - thick, line - y, .013)


def surface(a, b, out=0):
    """頭皮上的一點：a 是方位（0 朝前、正值往 +x），b 是仰角（度）。"""
    a, b = np.radians(a), np.radians(b)
    d, c = A([np.sin(a) * np.cos(b), np.sin(b), -np.cos(a) * np.cos(b)]), A([0, 1.645, -.020])
    r = .11
    for _ in range(12):
        r -= float(skull((c + d * r)[None])[0]) * .9
    return c + d * (r + out)


def lock(p, pts, k=6): return tube(p, [[*q[:3], q[3]] for q in pts], k)


def tuft(p, a0, b0, a1, b1, r, out=.012, tip=.018, k=5):
    m = surface((a0 + a1) / 2, (b0 + b1) / 2, out * 1.25)
    return lock(p, [[*surface(a0, b0, out * .5), r * .8], [*m, r], [*surface(a1, b1, tip), r * .12]], k)


def strands(p, f, amp): return np.sin(f * np.arctan2(p[..., 0], p[..., 2] + .02) + 4 * np.sin(14 * p[..., 1])) * amp


def crop(p):  # 俐落短髮：蓬鬆的短髮束，前額幾撮瀏海
    d = scalp(p, .015)
    for a, b, a1, b1, r in [(-10, 66, -42, 13, .022), (2, 70, -21, 7, .023), (14, 70, 1, 11, .022), (26, 68, 21, 6, .022), (38, 66, 41, 12, .021), (-30, 62, -62, 15, .021),
                            (52, 62, 61, 14, .020), (-8, 80, -30, 40, .026), (20, 82, 24, 42, .026), (0, 95, -20, 60, .030), (40, 82, 60, 52, .028), (-60, 80, -80, 50, .028),
                            (100, 70, 104, 36, .026), (-105, 70, -110, 36, .026), (140, 66, 146, 28, .028), (-145, 66, -150, 28, .028), (180, 62, 178, 22, .030),
                            (160, 40, 162, 2, .024), (-160, 40, -163, 2, .024), (125, 38, 126, 4, .021), (-125, 38, -127, 4, .021)]:
        d = smin(d, tuft(p, a, b, a1, b1, r, .010, .011), .0045)
    top = lock(p, [[.0, 1.750, .020, .020], [-.012, 1.776, .010, .016], [-.034, 1.792, .016, .002]])
    return smin(d, top, .010) + strands(p, 34, .0007)


def sweep(p):  # 側分：從右邊分線往左撥
    d = scalp(p, .014)
    for a, b, a1, b1, r in [(34, 58, 2, 11, .024), (33, 66, -20, 6, .026), (31, 74, -42, 9, .027), (24, 84, -64, 14, .028), (46, 58, 58, 13, .021), (28, 80, -30, 38, .030), (58, 66, 74, 30, .025),
                            (70, 78, 98, 34, .027), (-60, 86, -98, 36, .029), (120, 72, 128, 30, .028), (-110, 74, -130, 30, .029), (170, 66, 168, 22, .031), (-160, 66, -162, 22, .030),
                            (150, 40, 152, 0, .024), (-150, 40, -152, 0, .024), (180, 38, 180, -4, .024)]:
        d = smin(d, tuft(p, a, b, a1, b1, r, .011, .011), .0055)
    return d + strands(p, 30, .0008)


def curls(p):  # 短捲髮：一顆顆小捲
    d, n = scalp(p, .016), 78
    for i in range(n):
        b, a = np.degrees(np.arcsin(1 - 1.02 * (i + .5) / n)), (i * 137.508) % 360 - 180
        if abs(a) < 62 and b < 21 or abs(a) < 105 and b < 12:
            continue
        c = surface(a, b, .014 + .004 * np.sin(i * 2.4))
        q = p - c
        d = smin(d, L(q) - .0215 - .0022 * np.sin(9 * np.arctan2(q[..., 1], q[..., 0]) + 330 * L(q)), .005)
    return d


def fringe(p, y0, wide):
    """齊瀏海：前額一整片，下緣略呈弧形。"""
    x, y, z = p[..., 0], p[..., 1], p[..., 2]
    d = smax(skull(p) - .020, np.maximum(y0 + .9 * x * x - y, np.maximum(np.abs(x) - wide, z + .045)), .010)
    return smax(d, -(skull(p) - .004), .003) + np.abs(np.sin(x * 105)) ** .6 * .0022 - .001


def bob(p):  # 短鮑伯：下緣往內收
    q = sym(p)
    x, y, z = q[..., 0], q[..., 1], q[..., 2]
    d = smin(ell(p, (0, 1.660, -.006), (.134, .118, .142)), ell(p, (0, 1.592, .010), (.139, .086, .126)), .03)
    d = smax(d, 1.540 + .10 * np.clip(-z, -.05, .1) - y, .016)
    opening = np.maximum(np.hypot(x / .092, (y - 1.560) / .118) - 1, (z + .040) / .09) * .09
    d = smax(d, -opening, .014)
    d = smax(d, -smax(face(p) + .001, y - 1.60, .01), .004)
    return smin(d + strands(p, 26, .0014), fringe(p, 1.664, .082), .008)


def tied(p, knot):
    """往後梳、集中到 knot 的底：梳痕朝髮圈。"""
    q = p - A(knot)
    a = np.arctan2(q[..., 0], q[..., 1] * .6 - q[..., 2] * .8)
    d = scalp(p, .0125) + np.sin(a * 22) * .0009
    for s in (-1, 1):  # 臉旁的髮束
        d = smin(d, lock(p, [[s * .078, 1.708, -.092, .012], [s * .108, 1.665, -.078, .0125], [s * .113, 1.610, -.072, .0095], [s * .104, 1.566, -.080, .0015]]), .010)
    for a, b, a1, b1, r in [(-6, 58, -31, 8, .018), (4, 60, -13, 6, .019), (10, 60, 7, 9, .018), (-16, 56, -48, 12, .018), (20, 56, 29, 8, .018), (30, 54, 50, 13, .017)]:
        d = smin(d, tuft(p, a, b, a1, b1, r, .008, .009), .004)
    return d


KNOT, BUN = (0, 1.716, .098), (0, 1.742, .058)


def pony(p):  # 高馬尾
    tail = tube(p, [[0, 1.716, .100, .020], [0, 1.738, .142, .032], [.004, 1.706, .186, .040], [.010, 1.636, .200, .040], [.012, 1.570, .188, .030], [.004, 1.520, .176, .003]], 8)
    a = np.arctan2(p[..., 0], p[..., 2] - .16 - .3 * (p[..., 1] - 1.65))
    return smin(tied(p, KNOT), tail + np.sin(a * 9 + 20 * p[..., 1]) * .0022, .006)


def bun(p):  # 丸子頭
    q = p - A(BUN) - A([0, .030, .022])
    a = np.arctan2(q[..., 0], q[..., 2])
    ball = ell(q, (0, 0, 0), (.050, .045, .050)) + np.sin(a * 5 + 70 * q[..., 1]) * .0026
    return smin(tied(p, BUN), ball, .005)


def band(c, n, r, t):
    n = A(n, float) / np.linalg.norm(n)

    def f(p):
        q = p - A(c)
        h = q @ n
        return np.hypot(L(q - h[..., None] * n) - r, h * .8) - t - .0012 * np.sin(14 * np.arctan2(q[..., 0], q @ np.cross(n, [1, 0, 0])))
    return f


def hair(name):
    f = dict(crop=crop, sweep=sweep, curls=curls, bob=bob, pony=pony, bun=bun)[name]
    lo, hi = (-.165, 1.49, -.19), (.165, 1.86, .26 if name == 'pony' else .17)
    add(HAIR, (1, 1, 1), build(big(f), grow(lo), grow(hi), .0036, 2500, 760), rigid('Head'), .72)
    if name == 'pony':
        add(TEAM, (1, 1, 1), build(big(band((0, 1.728, .118), (0, .45, 1), .024, .0085)), grow((-.05, 1.67, .06)), grow((.05, 1.78, .17)), .0030, 260, 80), rigid('Head'))
    if name == 'bun':
        add(TEAM, (1, 1, 1), build(big(band((0, 1.748, .062), (0, 1, .72), .036, .0080)), grow((-.06, 1.69, -.01)), grow((.06, 1.81, .13)), .0030, 260, 80), rigid('Head'))


# ── 球拍與握拍的手（球拍座標：y 沿拍桿、z 是拍面法線、拍面中心在 y＝0.54）──
def racket():
    RX, RY, N = .1165, .158, 2.35
    t = np.linspace(0, 2 * np.pi, 97)
    c, s = np.cos(t), np.sin(t)
    X, Y = RX * np.sign(c) * np.abs(c) ** (2 / N), .54 + RY * np.sign(s) * np.abs(s) ** (2 / N)

    def frame(p):
        D, q, z = np.full(p.shape[:-1], 9.), p * A([1, 1, 0]), p[..., 2]
        for i in range(96):
            a, b = A([X[i], Y[i], 0]), A([X[i + 1], Y[i + 1], 0])
            ba = b - a
            h = np.clip(((q - a) @ ba) / (ba @ ba), 0, 1)
            D = np.minimum(D, L(q - a - h[..., None] * ba))
        d = smax(np.sqrt((D / .0062) ** 2 + (z / .0070) ** 2 + 1e-9) * .0062 - .0062, np.abs(D) - .0052, .002)
        j = smax(tube(p, [[-.030, .390, 0, .005], [0, .380, 0, .0075], [.030, .390, 0, .005]]), np.abs(z) - .0065, .003)
        return smin(d, smin(tube(p, [[0, .352, 0, .0062], [0, .372, 0, .0072], [0, .386, 0, .0060]]), j, .012), .006)
    none = lambda v: np.zeros((len(v), 17))
    add(TEAM, (1, 1, 1), build(frame, (-.14, .33, -.012), (.14, .72, .012), .0023, 1900, 560), none, .32)
    accent = lambda p: (np.abs(np.abs(np.arctan2(p[..., 0], (p[..., 1] - .54) * .74)) - .95) - .30) * .10
    add(FIX, (.94, .96, .97), build(lambda p: smax(np.abs(frame(p) + .0004) - .0013, np.maximum(accent(p), .0032 - np.abs(p[..., 2])), .0008),
                                    (-.14, .42, -.012), (.14, .72, .012), .0019, 560, 170, .0014), none, .32)
    add(FIX, (.030, .034, .042), build(lambda p: tube(p, [[0, .165, 0, .0056], [0, .26, 0, .0046], [0, .358, 0, .0050]]), (-.01, .16, -.01), (.01, .366, .01), .0018, 130, 40), none, .28)
    add(TEAM, (1, 1, 1), build(lambda p: np.maximum(tube(p, [[0, .16, 0, .0060], [0, .36, 0, .0058]]), np.minimum(np.abs(p[..., 1] - .335) - .007, np.abs(p[..., 1] - .205) - .004)),
                               (-.01, .19, -.01), (.01, .35, .01), .0015, 110), none, .32)
    add(FIX, (.94, .96, .97), build(lambda p: smax(tube(p, [[0, .120, 0, .0155], [0, .136, 0, .0125], [0, .158, 0, .0080], [0, .170, 0, .0062]]), np.maximum(.122 - p[..., 1], p[..., 1] - .171), .002),
                                    (-.02, .115, -.02), (.02, .175, .02), .0021, 170, 60), none, .4)

    def grip(p):
        y, a, r = p[..., 1], np.arctan2(p[..., 2], p[..., 0]), np.hypot(p[..., 0], p[..., 2] * 1.12)
        wrap = .0011 * np.abs(np.sin((y * 2 * np.pi / .024 + a) / 2)) ** .4
        return smax(r - .0141 - .0016 * ss(y, -.026, -.040) - wrap, np.maximum(-.042 - y, y - .124), .003)
    add(FIX, (.040, .050, .065), build(grip, (-.025, -.06, -.025), (.025, .13, .025), .0020, 560, 110), none, .95)
    add(TEAM, (1, 1, 1), build(lambda p: smax(np.hypot(p[..., 0], p[..., 2] * 1.12) - .0175, np.abs(p[..., 1] + .0420) - .0032, .002),
                               (-.025, -.07, -.025), (.025, -.045, .025), .0019, 110, 40), none, .4)

    def fist(p):  # 前臂從 +z、-y 方向進來；四指從 +x 繞過 -z 到 -x，拇指貼在 -x 側往上
        d = smin(ell(p, (.013, .008, .012), (.0215, .036, .027)), tube(p, [[0, -.030, .040, .0235], [.003, -.012, .022, .0245], [.006, .004, .010, .0225]]), .018)
        for y, r in [(.038, .0092), (.0195, .0096), (.0010, .0093), (-.0165, .0082)]:
            d = smin(d, tube(p, [[.027 * np.cos(u), y + .004 * np.sin(u), -.0262 * np.sin(u), r * (1 - .024 * i)] for i, u in enumerate(np.linspace(-.25, 3.05, 6))], 4), .0042)
        return smin(d, tube(p, [[-.004, .000, .030, .0125], [-.020, .020, .020, .0112], [-.0245, .046, .006, .0095], [-.0225, .064, -.003, .0082]], 5), .009)
    add(SKIN, (1, 1, 1), build(fist, (-.05, -.075, -.05), (.05, .085, .08), .0026, 900, 260), none, .62)


for group in GROUPS:
    t0 = time.time()
    parts.clear()
    number.clear()
    kind, _, variant = group.partition('-')
    {'body': lambda: body(variant == 'f'), 'head': head, 'hair': lambda: hair(variant), 'racket': racket}[kind]()
    for level in (0, 1):
        ao([p for p in parts if p['level'] == level and not p['flat']], .035 if kind == 'racket' else .075, 32, .6 if kind == 'racket' else .72)
    for level in (0, 1):
        ps, o, F = [p for p in parts if p['level'] == level], 0, []
        for p in ps:
            F.append(p['f'] + o)
            o += len(p['v'])
        cat = lambda f: np.vstack([f(p) for p in ps])
        out = dict(v=cat(lambda p: p['v']), n=cat(lambda p: p['n']), f=np.vstack(F), w=cat(lambda p: p['w']),
                   c=cat(lambda p: np.broadcast_to(A(p['tint'], float), p['v'].shape) * (p['ao'][:, None] if 'ao' in p else 1)),
                   k=cat(lambda p: np.tile([p['slot'], p['gloss']], (len(p['v']), 1))))
        pickle.dump(out, open(f'{OUT}/{group}{"-lo" if level else ""}.pkl', 'wb'))
        print('OK', group, ['精細', '簡化'][level], len(out['f']), '面', len(out['v']), '點')
    if number:
        pickle.dump(number[0], open(f'{OUT}/number-{variant}.pkl', 'wb'))
    print('OK', group, round(time.time() - t0, 1), 's')
