"""Build readable contact sheets from the static hero inspection PNGs."""
from pathlib import Path
from PIL import Image, ImageDraw

root=Path(__file__).resolve().parent
for format,columns,size in [('landscape',3,(480,270)),('reels',4,(270,480))]:
    paths=sorted((root/'qa/static'/format).glob('hero-*.png'))
    label_height=28
    sheet=Image.new('RGB',(columns*size[0],((len(paths)+columns-1)//columns)*(size[1]+label_height)),'#151716')
    draw=ImageDraw.Draw(sheet)
    for index,path in enumerate(paths):
        frame=Image.open(path).convert('RGB')
        frame.thumbnail(size,Image.Resampling.LANCZOS)
        x,y=(index%columns)*size[0],(index//columns)*(size[1]+label_height)
        sheet.paste(frame,(x+(size[0]-frame.width)//2,y+label_height))
        draw.text((x+8,y+8),f'{format} / {index+1}',fill='#F4F3EF')
    sheet.save(root/f'qa/static/{format}-contact.jpg',quality=94)
    print(f'{format}: {len(paths)} hero frames')
