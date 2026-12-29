"""Extract two transparent raster layers from the approved D4 bitmap; no redraw."""
from pathlib import Path
from PIL import Image
from math import sqrt
SOURCE=Path("design/workbench-d4-source.png")
OUT=Path("web/assets")
src=Image.open(SOURCE).convert("RGB")
bg=(19,19,21)
violet=(184,149,252)
neutral=(241,239,244)
A=tuple(v-b for v,b in zip(violet,bg));N=tuple(v-b for v,b in zip(neutral,bg))
aa=sum(v*v for v in A);nn=sum(v*v for v in N);an=sum(a*n for a,n in zip(A,N));den=aa*nn-an*an
accent=Image.new("RGBA",src.size)
white=Image.new("RGBA",src.size)
def clamp(v):return min(1,max(0,v))
for y in range(src.height):
 for x in range(src.width):
  p=src.getpixel((x,y));v=tuple(c-b for c,b in zip(p,bg))
  if max(p)<35:continue
  va=sum(c*a for c,a in zip(v,A));vn=sum(c*n for c,n in zip(v,N))
  a=(va*nn-vn*an)/den;n=(vn*aa-va*an)/den
  if a<0:a=0;n=vn/nn
  if n<0:n=0;a=va/aa
  a=clamp(a);n=clamp(n)
  # Remove dark JPEG/imagegen noise and keep subpixel contour antialiasing.
  if a<.045:a=0
  if n<.045:n=0
  if a+n>1:a,n=a/(a+n),n/(a+n)
  if a or n:
   # Neutral sits in front. Convert additive weights to source-over alphas.
   af=clamp(a/(1-n)) if n<1 else 0
   accent.putpixel((x,y),(255,255,255,round(255*af)))
   white.putpixel((x,y),(*neutral,round(255*n)))
union=Image.alpha_composite(accent,white).getbbox()
# Keep exact art proportions and center only the transparent canvas for small icons.
l,t,r,b=union;size=max(r-l,b-t);margin=round(size*.075);canvas=size+2*margin
def center(im):
 cropped=im.crop(union);result=Image.new("RGBA",(canvas,canvas))
 result.paste(cropped,((canvas-cropped.width)//2,(canvas-cropped.height)//2))
 return result.resize((512,512),Image.Resampling.LANCZOS)
accent=center(accent)
white=center(white)
accent.save(OUT/"workbench-icon-accent.png",optimize=True)
white.save(OUT/"workbench-icon-neutral.png",optimize=True)
palette={"violet":(184,160,255),"blue":(159,203,255),"sage":(167,209,182),"amber":(232,198,142)}
for name,color in palette.items():
 colored=Image.new("RGBA",accent.size,(*color,255));colored.putalpha(accent.getchannel("A"))
 merged=Image.alpha_composite(colored,white)
 merged.save(OUT/("workbench-icon.png" if name=="violet" else "workbench-icon-"+name+".png"),optimize=True)
print("D4 source raster retained; exact colored and neutral masks; bounds",union,"canvas",canvas)
