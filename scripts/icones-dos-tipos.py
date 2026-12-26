"""Desenha os ícones dos arquivos do Primorion (tema, agente, skill e fluxo) e as imagens do instalador.
Uso: python3 scripts/icones-dos-tipos.py   (precisa de cairosvg e pillow)"""
import io, re, pathlib, cairosvg
from PIL import Image
root = pathlib.Path(__file__).resolve().parent.parent
icons = (root / "src/ui/app/nova/icons.tsx").read_text()
glyph = lambda name: re.search(r'\b%s: "([^"]+)"' % name, icons).group(1)
mark = re.search(r'viewBox="0 0 100 100" aria-hidden="true"><path d="([^"]+)"', icons).group(1)
KINDS = {"tema": ("palette", "#ee5b97", "#b3205f"), "agente": ("people", "#5b8cf5", "#1f49b8"), "skill": ("book", "#a27bf0", "#5f2fc0"), "fluxo": ("flow", "#f39a45", "#b3500c")}
def picture(svg, w, h=None): return Image.open(io.BytesIO(cairosvg.svg2png(bytestring=svg.encode(), output_width=w, output_height=h or w))).convert("RGBA")
def file_icon(name, size):
    g, a, b = KINDS[name]; small = size <= 32
    mark_svg = "" if small else f'<g transform="translate(58 196) scale(.3)" fill="#fff" opacity=".9"><path d="{mark}"/></g><rect x="98" y="207" width="{62}" height="8" rx="4" fill="#fff" opacity=".45"/>'
    zoom, x, y, line = (6.6, 49, 62, 2.3) if small else (5.4, 63, 62, 1.7)
    return picture(f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop stop-color="{a}"/><stop offset="1" stop-color="{b}"/></linearGradient></defs>
<path d="M62 10h96l62 62v148a26 26 0 0 1-26 26H62a26 26 0 0 1-26-26V36a26 26 0 0 1 26-26z" fill="url(#g)"/><path d="M158 10l62 62h-42a20 20 0 0 1-20-20z" fill="#fff" opacity=".5"/>
<g transform="translate({x} {y}) scale({zoom})" fill="none" stroke="#fff" stroke-width="{line}" stroke-linecap="round" stroke-linejoin="round"><path d="{glyph(g)}"/></g>{mark_svg}</svg>''', size)
out = root / "programa/icones/tipos"; out.mkdir(exist_ok=True)
for name in KINDS:
    sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]; all_ = [file_icon(name, s) for s in sizes]
    all_[-1].save(out / f"{name}.ico", sizes=[(s, s) for s in sizes], append_images=all_[:-1])

# O lado do instalador, igual ao da caixa que instala os itens. Um arquivo para cada tamanho de tela (100, 125, 150 e 200%).
BOX = '<path d="M80 46l58 22-58 22-58-22z" fill="#0b1430"/><path d="M22 68l58-22-18-20-58 22z" fill="#a9c0f7"/><path d="M138 68L80 46l18-20 58 22z" fill="#a9c0f7"/>{inside}<path d="M22 68l58 22v44L22 112z" fill="#b9ccfb"/><path d="M138 68L80 90v44l58-22z" fill="#8aa6e8"/><path d="M22 68l58 22-16 20-58-22z" fill="#dbe6ff"/><path d="M138 68L80 90l16 20 58-22z" fill="#dbe6ff"/>'
def side(state, w, h):
    # `state`: how far the symbol is out of the box, and what it shows.
    tile = f'<rect x="58" y="{ {"abrir": 8, "copiar": 40, "pronto": -4}[state] }" width="44" height="44" rx="12" fill="#fff"/>'
    y = {"abrir": 8, "copiar": 40, "pronto": -4}[state]
    inner = f'<g transform="translate(66 {y+8}) scale(.28)" fill="#2f62e0"><path d="{mark}"/></g>' if state != "pronto" else f'<path d="M69 {y+23}l8 8 15-17" fill="none" stroke="#1f8a5b" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>'
    n = ["abrir", "copiar", "pronto"].index(state)
    steps = "".join(f'<rect x="{22 + i*66}" y="482" width="56" height="3" rx="1.5" fill="#fff" opacity="{1 if i <= n else .22}"/>' for i in range(3))
    sparks = "" if state != "pronto" else "".join(f'<circle cx="{x}" cy="{yy}" r="{r}" fill="{c}"/>' for x, yy, r, c in [(48,170,4,"#f0bf45"),(182,160,5,"#ee5b97"),(70,130,3,"#a27bf0"),(166,122,3.5,"#5fd0a0"),(118,108,4,"#5b8cf5"),(40,214,3,"#5fd0a0"),(196,212,3,"#f0bf45")])
    return picture(f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 236 520" preserveAspectRatio="none"><defs><radialGradient id="r" cx=".5" cy=".42" r=".62"><stop stop-color="#2d56c4"/><stop offset=".55" stop-color="#18275c"/><stop offset="1" stop-color="#0d1431"/></radialGradient></defs><rect width="236" height="520" fill="url(#r)"/>
<g transform="translate(20 20) scale(.26)" fill="#fff"><path d="{mark}"/></g><text x="54" y="39" font-family="Sora, Inter, DejaVu Sans" font-weight="700" font-size="17" fill="#fff">Primorion</text>{sparks}
<g transform="translate(30 186) scale(1.1)">{BOX.format(inside=tile + inner)}</g>{steps}</svg>''', w, h).convert("RGB")
art = root / "programa/instalador/imagens"; art.mkdir(exist_ok=True)
for state in ("abrir", "copiar", "pronto"):
    for scale in (100, 125, 150, 200): side(state, 236 * scale // 100, 520 * scale // 100).save(art / f"{state}-{scale}.bmp")
