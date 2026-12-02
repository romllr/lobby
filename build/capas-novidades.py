# Capas animadas da janela de Novidades (02-12-2026): GIFs em preto e branco que o app desenha em letrinhas (asciiCover),
# na cor de destaque do tema. Cada versao pode ter a sua ("capa" no patch-notes.json); sem capa, usa "padrao".
# O brilho vira a letra: branco = "@", preto = espaco. Loop perfeito (o ultimo quadro emenda no primeiro).
# Gerar de novo: python build/capas-novidades.py   (precisa de Pillow)
import math, os
from PIL import Image, ImageDraw, ImageFilter

W, H, N, MS = 360, 112, 36, 70
OUT = os.path.join(os.path.dirname(__file__), "..", "public", "novidades")
os.makedirs(OUT, exist_ok=True)


def salva(nome, quadros):
    # 8 tons de cinza bastam para as letrinhas (e o arquivo fica pequeno)
    q = [f.convert("L").point(lambda v: v // 32 * 36).convert("P") for f in quadros]
    q[0].save(os.path.join(OUT, nome + ".gif"), save_all=True, append_images=q[1:], duration=MS, loop=0, optimize=True)
    print("ok", nome, len(q), "quadros")


def padrao():
    # estrelinhas piscando e subindo devagar
    import random
    rnd = random.Random(7)
    est = [(rnd.uniform(0, W), rnd.uniform(0, H), rnd.uniform(3, 9), rnd.random()) for _ in range(26)]
    fr = []
    for k in range(N):
        t = k / N
        im = Image.new("L", (W, H), 0)
        d = ImageDraw.Draw(im)
        for x, y, r, fase in est:
            b = 0.5 + 0.5 * math.sin(2 * math.pi * (t * 2 + fase))
            yy = (y - t * H * 0.5) % H
            rr = r * (0.6 + 0.6 * b)
            c = int(90 + 165 * b)
            d.polygon([(x, yy - rr), (x + rr * .28, yy - rr * .28), (x + rr, yy), (x + rr * .28, yy + rr * .28), (x, yy + rr), (x - rr * .28, yy + rr * .28), (x - rr, yy), (x - rr * .28, yy - rr * .28)], fill=c)
        fr.append(im.filter(ImageFilter.GaussianBlur(0.6)))
    salva("padrao", fr)


def voz():
    # onda de voz correndo lisinha (v2.17: a voz nao fica mais lenta nem picotada)
    fr = []
    for k in range(N):
        t = k / N
        im = Image.new("L", (W, H), 0)
        d = ImageDraw.Draw(im)
        for i in range(0, W, 6):
            x = i / W
            a = (0.55 * math.sin(2 * math.pi * (x * 2 - t)) + 0.3 * math.sin(2 * math.pi * (x * 5 - 2 * t)) + 0.15 * math.sin(2 * math.pi * (x * 9 + t)))
            env = 0.35 + 0.65 * math.sin(math.pi * x)
            h = abs(a) * env * (H * 0.42) + 3
            c = int(120 + 135 * min(1, abs(a) * 1.3))
            d.rounded_rectangle([i, H / 2 - h, i + 3, H / 2 + h], radius=2, fill=c)
        fr.append(im.filter(ImageFilter.GaussianBlur(0.8)))
    salva("voz", fr)


def cara_nova():
    # v2.18 (cara nova do app: fontes, telas, cores): "Aa" em serifa com um brilho passando e estrelinhas em volta
    from PIL import ImageFont
    fonte = ImageFont.truetype(os.path.join(os.environ.get("WINDIR", "C:/Windows"), "Fonts", "georgiab.ttf"), 88)
    import random
    rnd = random.Random(3)
    est = [(rnd.uniform(0, W), rnd.uniform(0, H), rnd.uniform(2, 5), rnd.random()) for _ in range(18)]
    fr = []
    for k in range(N):
        t = k / N
        base = Image.new("L", (W, H), 0)
        d = ImageDraw.Draw(base)
        d.text((W / 2, H / 2 + 4), "Aa", font=fonte, fill=150, anchor="mm")
        # brilho: uma faixa clara atravessa as letras
        faixa = Image.new("L", (W, H), 0)
        fd = ImageDraw.Draw(faixa)
        x = -80 + (W + 160) * t
        fd.polygon([(x, 0), (x + 40, 0), (x + 10, H), (x - 30, H)], fill=255)
        faixa = faixa.filter(ImageFilter.GaussianBlur(10))
        letras = base.point(lambda v: 255 if v > 0 else 0)
        brilho = Image.composite(faixa, Image.new("L", (W, H), 0), letras)
        im = Image.composite(Image.new("L", (W, H), 255), base, brilho.point(lambda v: 255 if v > 90 else 0))
        dd = ImageDraw.Draw(im)
        for ex, ey, r, fase in est:
            b = 0.5 + 0.5 * math.sin(2 * math.pi * (t + fase))
            if b > 0.3:
                c = int(80 + 175 * b)
                dd.ellipse([ex - r * b, ey - r * b, ex + r * b, ey + r * b], fill=c)
        fr.append(im.filter(ImageFilter.GaussianBlur(0.6)))
    salva("cara-nova", fr)


padrao()
voz()
cara_nova()
