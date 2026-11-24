from pathlib import Path
from PIL import Image, ImageDraw

root=Path(__file__).resolve().parent
for shape, cols, size in [('landscape',2,(480,270)),('reels',4,(270,480))]:
    files=sorted((root/'qa'/shape).glob('hero-*.png'))
    sheet=Image.new('RGB',(cols*size[0],((len(files)+cols-1)//cols)*(size[1]+30)),(16,16,18))
    draw=ImageDraw.Draw(sheet)
    for i,path in enumerate(files):
        im=Image.open(path).convert('RGB');im.thumbnail(size,Image.Resampling.LANCZOS)
        x=(i%cols)*size[0];y=(i//cols)*(size[1]+30)
        sheet.paste(im,(x,y+30));draw.text((x+12,y+8),f'{shape} / scene {i+1}',fill=(244,243,239))
    sheet.save(root/'qa'/f'{shape}-contact.jpg',quality=94)
