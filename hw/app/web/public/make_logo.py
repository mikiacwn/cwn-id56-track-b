import math
import struct
import zlib

W = H = 512
# Pixel-art-free antialiased vector-like drawing, rasterized at 3x.
S = 3
CW = CH = W * S
pixels = bytearray(CW * CH * 4)
BG = (239, 250, 245, 255)
GREEN = (14, 139, 99, 255)
DARK = (8, 94, 67, 255)
MINT = (200, 241, 222, 255)
WHITE = (255, 255, 255, 255)


def blend(x, y, color, coverage=1.0):
    if x < 0 or y < 0 or x >= CW or y >= CH or coverage <= 0:
        return
    i = (y * CW + x) * 4
    a = color[3] / 255.0 * coverage
    da = pixels[i + 3] / 255.0
    oa = a + da * (1 - a)
    if oa <= 0:
        return
    for k in range(3):
        pixels[i + k] = int((color[k] * a + pixels[i + k] * da * (1-a)) / oa + .5)
    pixels[i + 3] = int(oa * 255 + .5)


def inside_round_rect(x, y, x0, y0, x1, y1, r):
    cx = min(max(x, x0+r), x1-r)
    cy = min(max(y, y0+r), y1-r)
    return (x-cx)**2 + (y-cy)**2 <= r*r


def round_rect(box, radius, color):
    x0,y0,x1,y1 = [v*S for v in box]
    r=radius*S
    for y in range(max(0,int(y0-r-1)), min(CH,int(y1+r+1))):
        for x in range(max(0,int(x0-r-1)), min(CW,int(x1+r+1))):
            # 3x supersampling is already the canvas resolution.
            if inside_round_rect(x+.5,y+.5,x0,y0,x1,y1,r):
                blend(x,y,color)


def polygon(points, color):
    pts=[(x*S,y*S) for x,y in points]
    xmin=max(0,int(min(p[0] for p in pts))); xmax=min(CW,int(max(p[0] for p in pts))+1)
    ymin=max(0,int(min(p[1] for p in pts))); ymax=min(CH,int(max(p[1] for p in pts))+1)
    for y in range(ymin,ymax):
        for x in range(xmin,xmax):
            px=x+.5; py=y+.5; hit=False
            j=len(pts)-1
            for i in range(len(pts)):
                xi,yi=pts[i]; xj,yj=pts[j]
                if (yi>py)!=(yj>py) and px < (xj-xi)*(py-yi)/(yj-yi)+xi:
                    hit=not hit
                j=i
            if hit: blend(x,y,color)


def line(points, width, color):
    pts=[(x*S,y*S) for x,y in points]; rad=width*S/2
    for (x0,y0),(x1,y1) in zip(pts,pts[1:]):
        xmin=max(0,int(min(x0,x1)-rad-1)); xmax=min(CW,int(max(x0,x1)+rad+1))
        ymin=max(0,int(min(y0,y1)-rad-1)); ymax=min(CH,int(max(y0,y1)+rad+1))
        dx=x1-x0; dy=y1-y0; d=dx*dx+dy*dy
        for y in range(ymin,ymax):
            for x in range(xmin,xmax):
                t=max(0,min(1,((x+.5-x0)*dx+(y+.5-y0)*dy)/d)) if d else 0
                qx=x0+t*dx; qy=y0+t*dy
                dist=math.hypot(x+.5-qx,y+.5-qy)
                if dist < rad: blend(x,y,color)

# Calm pale-green field, suitable for a compact navbar mark.
for y in range(CH):
    for x in range(CW): blend(x,y,BG)
# Soft circular backing.
for y in range(CH):
    for x in range(CW):
        dx=(x+.5)/S-256; dy=(y+.5)/S-256
        if dx*dx+dy*dy < 213*213: blend(x,y,(225,247,236,255))
# Receipt silhouette with a subtle offset shadow.
round_rect((124,92,355,405),28,(7,97,68,255))
round_rect((113,82,344,395),28,WHITE)
# Folded corner.
polygon([(275,82),(344,151),(275,151)], MINT)
line([(275,82),(275,145),(338,145)], 5, (158,220,190,255))
# Receipt text lines.
round_rect((151,181,306,194),6,GREEN)
round_rect((151,218,280,228),5,(117,190,157,255))
round_rect((151,247,295,257),5,(117,190,157,255))
round_rect((151,276,244,286),5,(117,190,157,255))
# Speed arrow sweeps across lower right, with a white separation stroke.
line([(71,326),(147,326),(178,302)], 31, WHITE)
line([(71,326),(147,326),(178,302)], 19, GREEN)
polygon([(170,263),(235,283),(194,331)], GREEN)
# Small speed accent.
line([(84,365),(137,365)], 12, (90,190,143,255))

# Downsample 3x with box averaging.
out=bytearray(W*H*4)
for y in range(H):
    for x in range(W):
        sums=[0,0,0,0]
        for sy in range(S):
            for sx in range(S):
                i=(((y*S+sy)*CW)+(x*S+sx))*4
                for c in range(4): sums[c]+=pixels[i+c]
        j=(y*W+x)*4
        for c in range(4): out[j+c]=(sums[c]+S*S//2)//(S*S)

def chunk(kind,data):
    return struct.pack('!I',len(data))+kind+data+struct.pack('!I',zlib.crc32(kind+data)&0xffffffff)
raw=b''.join(b'\x00'+bytes(out[y*W*4:(y+1)*W*4]) for y in range(H))
png=b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('!2I5B',W,H,8,6,0,0,0))+chunk(b'IDAT',zlib.compress(raw,9))+chunk(b'IEND',b'')
with open('/workspace/plans/receiptrush/app/web/public/logo.png','wb') as f: f.write(png)
