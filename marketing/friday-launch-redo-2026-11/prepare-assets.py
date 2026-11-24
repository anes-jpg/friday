"""Crop source-backed product details and retain bundled font notices."""
from pathlib import Path
from shutil import copy2
from PIL import Image

ROOT=Path(__file__).resolve().parent
PREVIOUS=ROOT.parent/'friday-launch-2026-11/assets'
ASSETS=ROOT/'assets'
ASSETS.mkdir(exist_ok=True)

def crop(name,source,box):
    refreshed=ASSETS/source
    original=refreshed if refreshed.exists() else PREVIOUS/source
    im=Image.open(original).convert('RGB')
    im.crop(box).save(ASSETS/name,optimize=True)
    print(f'{name}: {box} from {original.name}')

crop('detail-workspace.png','product-workspace.png',(440,290,2510,1490))
crop('detail-workspace-portrait.png','product-workspace.png',(460,310,1540,1500))
crop('detail-nodes.png','product-nodes.png',(232,902,2075,1244))
crop('detail-3d.png','product-3d-studio.png',(480,545,2420,1500))
crop('detail-3d-state-2.png','product-3d-state-2.png',(480,545,2420,1500))
crop('detail-3d-state-3.png','product-3d-state-3.png',(480,545,2420,1500))
crop('detail-video.png','product-video-studio.png',(420,590,1820,1620))
crop('detail-extensions.png','product-extensions.png',(535,655,2320,1420))
provider=ASSETS/'product-providers.png'
im=Image.open(provider if provider.exists() else ROOT.parent.parent/'docs/images/providers.png').convert('RGB')
provider_box=(790,435,1740,1240) if im.width>=2000 else (505,205,1120,820)
im.crop(provider_box).save(ASSETS/'detail-provider.png',optimize=True)
fonts=ASSETS/'fonts'
fonts.mkdir(exist_ok=True)
for name in ('Manrope-Variable.ttf','Manrope-OFL.txt','Doto-Variable.ttf','Doto-OFL.txt','ArchivoBlack-Regular.ttf','ArchivoBlack-OFL.txt'):
    copy2(ROOT.parent.parent/'src/assets/fonts'/name,fonts/name)
copy2(PREVIOUS/'gsap.min.js',ASSETS/'gsap.min.js')
print('Prepared six product details, provider detail, local fonts and existing GSAP.')
