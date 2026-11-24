"""Assemble independent animated hero, transition and detail review sheets."""
from pathlib import Path
from PIL import Image, ImageDraw
import json
root=Path(__file__).resolve().parent
findings=[]
for format,columns,size in [('landscape',3,(480,270)),('reels',4,(270,480))]:
    directory=root/'qa/animated'/format
    for category,cols in [('hero',columns),('transition',5),('detail',5)]:
        paths=sorted(directory.glob(f'{category}-*.png'))
        if not paths:continue
        label_height=28
        sheet=Image.new('RGB',(cols*size[0],((len(paths)+cols-1)//cols)*(size[1]+label_height)),'#151716')
        draw=ImageDraw.Draw(sheet)
        for index,path in enumerate(paths):
            frame=Image.open(path).convert('RGB')
            histogram=frame.resize((216,384) if format=='reels' else (384,216)).convert('L').histogram()
            bright_fraction=sum(histogram[64:])/sum(histogram)
            findings.append({'format':format,'file':path.name,'bright_fraction':bright_fraction,'blank':bright_fraction<.001})
            frame.thumbnail(size,Image.Resampling.LANCZOS)
            x,y=(index%cols)*size[0],(index//cols)*(size[1]+label_height)
            sheet.paste(frame,(x+(size[0]-frame.width)//2,y+label_height))
            draw.text((x+8,y+8),path.stem.replace('transition-','T').replace('hero-','H').replace('detail-','D'),fill='#F4F3EF')
        sheet.save(root/f'qa/animated/{format}-{category}-contact.jpg',quality=94)
(root/'qa/animated/blank-samples.json').write_text(json.dumps(findings,indent=2),encoding='utf-8')
print(json.dumps({'samples':len(findings),'blank_samples':[item for item in findings if item['blank']]},indent=2))
