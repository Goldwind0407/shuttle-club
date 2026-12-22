# 用距離場（SDF）做造型：遊戲座標，y 向上、-z 向前、+x 持拍側。
import numpy as np, bpy, bmesh, openvdb as vdb
from mathutils import Vector
from mathutils.bvhtree import BVHTree
A=np.array
def L(p): return np.sqrt((p*p).sum(-1))
def smin(a,b,k):
    h=np.clip(.5+.5*(b-a)/k,0,1); return b*(1-h)+a*h-k*h*(1-h)
def smax(a,b,k): return -smin(-a,-b,k)
def ss(x,a,b):
    t=np.clip((x-a)/(b-a),0,1); return t*t*(3-2*t)
def ell(p,c,r):
    q=p-A(c); r=A(r); k0=L(q/r); k1=L(q/(r*r)); return k0*(k0-1)/np.maximum(k1,1e-6)
def spline(pts,n=6):
    P=A(pts,float); P=np.vstack([2*P[0]-P[1],P,2*P[-1]-P[-2]]); out=[]
    for i in range(1,len(P)-2):
        a,b,c,d=P[i-1:i+3]
        for t in np.linspace(0,1,n,endpoint=False): out.append(.5*((2*b)+(c-a)*t+(2*a-5*b+4*c-d)*t*t+(3*b-a-3*c+d)*t**3))
    return np.vstack(out+[P[-2]])
def tube(p,pts,n=6,smooth=True):
    """pts：[x,y,z,r]…，沿曲線變粗細的管子。"""
    S=spline(pts,n) if smooth and len(pts)>2 else A(pts,float); D=np.full(p.shape[:-1],9.)
    for a,b in zip(S[:-1],S[1:]):
        ba=b[:3]-a[:3]; pa=p-a[:3]; h=np.clip((pa@ba)/max(ba@ba,1e-12),0,1); D=np.minimum(D,L(pa-h[...,None]*ba)-(a[3]+(b[3]-a[3])*h))
    return D
def loft(p,sec,n=2.4):
    """sec：[y,rx,rz,cz]…，沿高度變化的超橢圓截面。"""
    S=spline(sec,10); y=p[...,1]; o=np.argsort(S[:,0]); S=S[o]
    rx,rz,cz=[np.interp(y,S[:,0],S[:,i]) for i in (1,2,3)]
    q=(np.abs(p[...,0]/rx)**n+np.abs((p[...,2]-cz)/rz)**n)**(1/n)
    return (q-1)*np.minimum(rx,rz)
def plane(p,c,n):
    n=A(n,float); n/=np.linalg.norm(n); return (p-A(c))@n
def grad(f,p,e=4e-4):
    g=np.stack([f(p+A(d)*e)-f(p-A(d)*e) for d in ((1,0,0),(0,1,0),(0,0,1))],-1)/(2*e); return g
def build(f, lo, hi, h, tris, low=0, lift=0.0):
    """距離場 → 三角網格。回傳 [精細版, 簡化版]；low＝0 表示簡化版不需要這一塊。
    lift：簡化版往外推多少（貼在表面上的薄片，減面後才不會陷進去）。"""
    lo, hi = A(lo, float), A(hi, float)
    n = np.ceil((hi - lo) / h).astype(int) + 1
    ax = [lo[i] + np.arange(n[i]) * h for i in range(3)]
    D = np.empty(n, np.float32)
    for s in range(0, n[0], 24):
        X, Y, Z = np.meshgrid(ax[0][s:s + 24], ax[1], ax[2], indexing='ij')
        D[s:s + 24] = f(np.stack([X, Y, Z], -1))
    g = vdb.FloatGrid(1.0)
    g.copyFromArray(np.clip(D, -4 * h, 4 * h))
    v, t, q = g.convertToPolygons(0.0, 0.0)
    me = bpy.data.meshes.new('m')
    me.from_pydata((v * h + lo).tolist(), [], [list(x) for x in t] + [list(x) for x in q])
    ob = bpy.data.objects.new('m', me)
    bpy.context.collection.objects.link(ob)
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.to_mesh(me)
    count = len(bm.faces)
    bm.free()
    out = []
    for level, want in enumerate((tris, low)):
        if not want:
            out.append(None)
            continue
        m = ob.modifiers.new('d', 'DECIMATE')
        m.ratio = min(1, want / max(count, 1))
        dg = bpy.context.evaluated_depsgraph_get()
        small = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
        ob.modifiers.clear()
        small.calc_loop_triangles()
        V = A([x.co[:] for x in small.vertices], float)
        F = A([x.vertices[:] for x in small.loop_triangles], int)
        for _ in range(3):  # 減面後把頂點貼回真正的表面
            G = grad(f, V)
            step = f(V)[:, None] * G / np.maximum((G * G).sum(-1, keepdims=True), 0.2)
            V -= step * np.minimum(1, 0.4 * h / np.maximum(L(step)[:, None], 1e-9))
        N = grad(f, V, h * (0.35 if level == 0 else 1.2))
        N /= np.maximum(L(N)[:, None], 1e-9)
        a, b, c = V[F[:, 0]], V[F[:, 1]], V[F[:, 2]]
        if ((np.cross(b - a, c - a) * N[F].mean(1)).sum(-1) < 0).mean() > 0.5:
            F = F[:, ::-1]
        out.append(dict(v=V + N * (lift if level else 0), f=F, n=N))
    bpy.data.objects.remove(ob)
    return out


def mirror(m):
    if m is None: return None
    s=A([-1,1,1]); return dict(m,v=m['v']*s,n=m['n']*s,f=m['f'][:,::-1])
def ao(parts,reach=.09,rays=48,strength=.75):
    """近距離環境光遮蔽，寫進頂點顏色。"""
    V=np.vstack([p['v'] for p in parts]); o=0; F=[]
    for p in parts: F.append(p['f']+o); o+=len(p['v'])
    T=BVHTree.FromPolygons(V.tolist(),np.vstack(F).tolist()); i=np.arange(rays)+.5; z=np.sqrt(1-i/rays); r=np.sqrt(i/rays); t=i*2.39996; H=np.stack([r*np.cos(t),r*np.sin(t),z],-1)
    for p in parts:
        out=[]
        for v,n in zip(p['v'],p['n']):
            u=np.cross(n,[1,0,0] if abs(n[0])<.9 else [0,1,0]); u/=np.linalg.norm(u); w=np.cross(n,u); D=H[:,:1]*u+H[:,1:2]*w+H[:,2:]*n; s=0; q=Vector(v+n*.0025)
            for d in D:
                hit=T.ray_cast(q,Vector(d),reach)
                if hit[0] is not None: s+=1-hit[3]/reach
            out.append(1-strength*min(1,s/rays*1.5))
        p['ao']=A(out)
