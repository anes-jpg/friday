"""Make local review contact sheets from user supplied video references."""
import json
import subprocess
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent
BIN = Path('C:/Users/anesx/AppData/Local/Microsoft/WinGet/Packages/Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe/ffmpeg-9.0-full_build/bin')
SOURCES = [
    Path('C:/Users/anesx/Downloads/02c9aaa6ba070efd75545ac1b82706e1.mp4'),
    Path('C:/Users/anesx/Downloads/26e0325b73ff9ec01b6326fedced2a92_720w.mp4'),
    Path('C:/Users/anesx/Downloads/634b442a8c9c3db6c7cbc900bdca83f4.mp4'),
    Path('C:/Users/anesx/Downloads/fbb5fafd6c1d8f5b45b7ad9a55298a18_720w.mp4'),
    ROOT.parent/'friday-launch-2026-11/renders/friday-launch-16x9.mp4',
]

def run(name, args):
    result = subprocess.run([str(BIN/name), *map(str, args)], capture_output=True, check=True)
    return result.stdout

out = ROOT/'qa/references'
out.mkdir(parents=True, exist_ok=True)
report = []
for number, source in enumerate(SOURCES, 1):
    data = json.loads(run('ffprobe.exe', ['-v','error','-show_streams','-show_format','-of','json',source]))
    duration = float(data['format']['duration'])
    folder = out/f'ref-{number}'
    folder.mkdir(exist_ok=True)
    times = [0.12 + i*(duration-0.32)/15 for i in range(16)]
    sheet = Image.new('RGB', (1280, 4*266), '#151716')
    draw = ImageDraw.Draw(sheet)
    for i, time in enumerate(times):
        path = folder/f'{i:02}.jpg'
        run('ffmpeg.exe',['-v','error','-ss',f'{time:.3f}','-i',source,'-frames:v','1','-vf','scale=640:-1','-q:v','2','-y',path])
        frame = Image.open(path).convert('RGB')
        frame.thumbnail((320,240),Image.Resampling.LANCZOS)
        x,y = (i%4)*320,(i//4)*266
        sheet.paste(frame,(x+(320-frame.width)//2,y+26+(240-frame.height)//2))
        draw.text((x+8,y+8),f'Ref {number} / {time:.2f}s',fill='#F4F3EF')
    sheet.save(out/f'ref-{number}-contact.jpg', quality=94)
    report.append({'number':number,'source':str(source),'probe':data})
(out/'metadata.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
print(json.dumps([{'ref':r['number'],'duration':r['probe']['format']['duration'],'streams':[{'type':s['codec_type'],'codec':s['codec_name'],'width':s.get('width'),'height':s.get('height'),'fps':s.get('r_frame_rate')} for s in r['probe']['streams']]} for r in report],indent=2))
