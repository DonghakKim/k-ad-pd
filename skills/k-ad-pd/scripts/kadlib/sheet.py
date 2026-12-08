"""프레임 모음(콘택트 시트): 녹화나 완성 영상을 한 장으로 훑어본다. + 가진 영상 파일 들여오기."""
import os
import shutil

from PIL import Image, ImageDraw

from . import common as C
from . import draw as D


def _grid(shots, out, cols=4, tw=560):
    """shots: [(그림, 라벨)]"""
    pad, lab = 12, 34
    thumbs = [(im.resize((tw, int(im.height * tw / im.width)), D.BICUBIC), label) for im, label in shots]
    th = max(t[0].height for t in thumbs)
    cols = min(cols, len(thumbs))
    rows = (len(thumbs) + cols - 1) // cols
    sheet = Image.new("RGB", (pad + cols * (tw + pad), pad + rows * (th + lab + pad)), (22, 23, 28))
    d = ImageDraw.Draw(sheet)
    f = D.font("pretendard-bold", 20)
    for i, (im, label) in enumerate(thumbs):
        x = pad + (i % cols) * (tw + pad)
        y = pad + (i // cols) * (th + lab + pad)
        sheet.paste(im, (x, y))
        d.text((x + 2, y + th + 6), label, font=f, fill=(210, 213, 222))
    sheet.save(out, quality=88)
    return out


def run(args):
    src = os.path.abspath(args.rec)
    n = max(4, args.count)
    if os.path.isdir(src):
        rec = C.load_json(os.path.join(src, "rec.json"))
        frames = rec["frames"]
        if not frames:
            raise RuntimeError("프레임이 없어요: %s" % src)
        clicks = rec.get("clicks", [])
        dpr = rec["viewport"].get("dpr", 1)
        # 고르게 뽑되, 클릭 직후 프레임은 꼭 넣는다(무엇을 눌렀는지 보려고)
        idx = {int(i * (len(frames) - 1) / (n - 1)) for i in range(n)}
        for c in clicks:
            idx.add(next((i for i, fr in enumerate(frames) if fr["t"] >= c[0] + 250), len(frames) - 1))
        # 표시(mark)에 자리 정보가 있으면 그 순간도 넣고 자리를 그려 준다(frame·fit 에 쓸 이름을 고르려고)
        marks = [m for m in rec.get("marks", []) if m.get("box")]
        mark_at = {}
        for m in marks:
            i = max((j for j, fr in enumerate(frames) if fr["t"] <= m["t"] + 60), default=0)
            idx.add(i)
            mark_at.setdefault(i, []).append(m)
        shots = []
        for i in sorted(idx):
            fr = frames[i]
            im = Image.open(os.path.join(src, "frames", fr["f"])).convert("RGB")
            d = ImageDraw.Draw(im)
            hit = [c for c in clicks if 0 <= fr["t"] - c[0] <= 600]
            if hit:
                x, y, r = hit[-1][1] * dpr, hit[-1][2] * dpr, 22 * dpr
                d.ellipse([x - r, y - r, x + r, y + r], outline=(255, 48, 48), width=int(4 * dpr))
            names = []
            for m in mark_at.get(i, []):
                for key, col in (("ctx", (0, 170, 90)), ("box", (255, 48, 48))):
                    b = m.get(key)
                    if b:
                        d.rectangle([b["x"] * dpr, b["y"] * dpr, (b["x"] + b["width"]) * dpr, (b["y"] + b["height"]) * dpr], outline=col, width=int(3 * dpr))
                names.append(m["name"])
            label = "%.1f초%s" % (fr["t"] / 1000.0, "  ● 클릭" if hit else "")
            if names:
                label += "  [mark] " + ", ".join(names)
            shots.append((im, label))
        out = args.out or os.path.join(src, "sheet.jpg")
        cols = 6 if rec["viewport"].get("mobile") else 4
        _grid(shots, out, cols=cols, tw=300 if rec["viewport"].get("mobile") else 560)
    else:
        if not os.path.exists(src):
            raise RuntimeError("파일이 없어요: %s" % src)
        dur = C.media_duration(src)
        size = C.media_size(src) or (1920, 1080)
        tmp = os.path.splitext(src)[0] + ".sheet-tmp"
        os.makedirs(tmp, exist_ok=True)
        shots = []
        for i in range(n):
            t = min(dur - 0.05, dur * (i + 0.5) / n)
            f = os.path.join(tmp, "%02d.jpg" % i)
            C.run([C.need_ffmpeg(), "-y", "-loglevel", "error", "-ss", "%.3f" % t, "-i", src, "-frames:v", "1", "-q:v", "3", f])
            shots.append((Image.open(f).convert("RGB"), "%.1f초" % t))
        out = args.out or os.path.splitext(src)[0] + ".sheet.jpg"
        portrait = size[1] > size[0]
        _grid(shots, out, cols=6 if portrait else 4, tw=300 if portrait else 560)
        shutil.rmtree(tmp, ignore_errors=True)
    C.say("✓ 프레임 모음: %s" % out)
    return 0


def import_video(args):
    """사용자가 가진 영상(휴대폰 화면 녹화, 릴스 원본 등)을 녹화 폴더 형식으로 바꾼다."""
    src = os.path.abspath(args.video)
    if not os.path.exists(src):
        raise RuntimeError("영상 파일이 없어요: %s" % src)
    out = os.path.abspath(args.out)
    frames = os.path.join(out, "frames")
    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(frames)
    C.run([C.need_ffmpeg(), "-y", "-loglevel", "error", "-i", src, "-vf", "fps=%s" % args.fps, "-q:v", "3", os.path.join(frames, "%06d.jpg")])
    files = sorted(os.listdir(frames))
    if not files:
        raise RuntimeError("영상에서 프레임을 뽑지 못했어요.")
    w, h = Image.open(os.path.join(frames, files[0])).size
    rec = {"id": os.path.basename(out), "url": None, "device": "import",
           "viewport": {"width": w, "height": h, "dpr": 1, "mobile": h > w * 1.3},
           "frames": [{"t": int(round(i * 1000.0 / args.fps)), "f": f} for i, f in enumerate(files)],
           "cursor": [], "clicks": [], "ranges": [], "marks": [], "engine": 1}
    rec["duration"] = rec["frames"][-1]["t"]
    C.save_json(os.path.join(out, "rec.json"), rec)
    C.say("✓ 들여오기 완료: %s — %.1f초, %dx%d" % (out, rec["duration"] / 1000.0, w, h))
    return 0
