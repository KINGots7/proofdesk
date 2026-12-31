"""Prototype: second-stage "difference check" for ProofDesk (same-post problem).
Usage: python difference_check_prototype.py <set folder with labels.json + images/> delivered|hard
Aligns B onto A, then compares small tiles. Writes <set>-<level>.json rows:
  [a, b, type, inliers, status_bar_tile_scores, body_tile_scores]
Rule tested (chosen on a separate tuning set):
  Likely copy = body tiles >= 25, at most 1% of body tiles score < 0.55, and no status-bar tile scores < 0.80.
  The prototype skips the bar test if fewer than 4 bar tiles are visible; in the app, make that "Needs a look".
"""
import cv2,json,sys,numpy as np,itertools
from multiprocessing import Pool
cv2.setNumThreads(1)
S,level=sys.argv[1],sys.argv[2]
L=json.load(open(f'{S}/labels.json'))['images']; W=585
def load(l):
    im=cv2.imread(f"{S}/{l['file']}")
    if level=='hard':
        for le,q in((1600,70),(1280,60)):
            f=le/max(im.shape[:2])
            if f<1: im=cv2.resize(im,None,fx=f,fy=f,interpolation=cv2.INTER_AREA)
            im=cv2.imdecode(cv2.imencode('.jpg',im,[1,q])[1],1)
    g=cv2.cvtColor(im,6); g=cv2.resize(g,(W,round(g.shape[0]*W/g.shape[1])),interpolation=cv2.INTER_AREA)
    k,d=cv2.ORB_create(1500).detectAndCompute(g,None)
    return g,np.float32([p.pt for p in k]),d
def init():
    global I; I={l['id']:load(l) for l in L}
def cmp(p):
    a,b,t=p; ga,ka,da=I[a]; gb,kb,db=I[b]
    m=[x[0] for x in cv2.BFMatcher(cv2.NORM_HAMMING).knnMatch(da,db,k=2) if len(x)==2 and x[0].distance<.75*x[1].distance]
    if len(m)<20: return a,b,t,0,[],[0.]
    M,inl=cv2.estimateAffinePartial2D(np.float32([kb[x.trainIdx] for x in m]),np.float32([ka[x.queryIdx] for x in m]),ransacReprojThreshold=3)
    n=int(inl.sum()) if M is not None else 0
    if n<20: return a,b,t,n,[],[0.]
    h,w=ga.shape; wb=cv2.warpAffine(gb,M,(w,h),flags=cv2.INTER_AREA); mk=cv2.warpAffine(np.full(gb.shape,255,np.uint8),M,(w,h))
    A=cv2.GaussianBlur(ga,(0,0),1.2); B=cv2.GaussianBlur(wb,(0,0),1.2)
    P=3
    def scan(y0,y1,T,st):
        v=[]
        for y in range(y0,y1-T-P+1,st):
            for x in range(P,w-T-P,st):
                if y-P<0 or mk[y-P:y+T+P,x-P:x+T+P].min()<255: continue
                ta=A[y:y+T,x:x+T]; tb=B[y:y+T,x:x+T]
                if max(ta.std(),tb.std())<9: continue
                v.append(float(cv2.matchTemplate(B[y-P:y+T+P,x-P:x+T+P],ta,cv2.TM_CCOEFF_NORMED).max()) if ta.std()>2 else 0.)
        return v
    return a,b,t,n,scan(P,int(.05*h),18,9),scan(int(.05*h),h,26,26)
if __name__=='__main__':
    P=[]
    for post in sorted({l['post'] for l in L}):
        o=[l['id'] for l in L if l['post']==post and l['kind']=='original']
        P+=[(a,b,'honest') for a,b in itertools.combinations(o,2)]
    P+=[(l['source'],l['id'],l['id'][-1]) for l in L if l['source']]
    with Pool(2,init) as pool: R=pool.map(cmp,P,chunksize=50)
    json.dump(R,open(f'{S}-{level}.json','w'))
