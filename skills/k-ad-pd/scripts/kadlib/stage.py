"""스테이지(HTML) → 정지 화면·영상. 실제 일은 node/render_stage.cjs 가 한다."""
import json
import os
import re
import shutil
import subprocess

from PIL import Image

from . import common as C
from . import sheet

FORMATS = ("16:9", "9:16", "1:1", "4:5")


def _env():
    env = C.node_env()
    env["KAD_FONTS"] = C.fonts_dir()
    env["KAD_FFMPEG"] = C.need_ffmpeg()
    return env


def _node(cmd, html, extra, capture=True):
    node = shutil.which("node")
    if not node:
        C.fail("Node.js 를 찾지 못했어요. `kad.py doctor` 로 설치 방법을 확인해 주세요.")
    p = subprocess.run([node, os.path.join(C.NODE_SCRIPTS, "render_stage.cjs"), cmd, html] + extra,
                       env=_env(), stdout=subprocess.PIPE if capture else None)
    if p.returncode != 0:
        raise SystemExit(p.returncode)
    return json.loads(p.stdout.decode("utf-8")) if capture and p.stdout else None


def resolve(path):
    """프로젝트 폴더를 주면 stage/index.html 을 찾는다."""
    path = os.path.abspath(path)
    if os.path.isdir(path):
        for cand in (os.path.join(path, "stage", "index.html"), os.path.join(path, "index.html")):
            if os.path.exists(cand):
                return cand
        raise RuntimeError("스테이지를 찾지 못했어요: %s 안에 stage/index.html 이 있어야 해요." % path)
    if not os.path.exists(path):
        raise RuntimeError("파일이 없어요: %s" % path)
    return path


def project_of(html):
    """스테이지 옆 프로젝트 정보(project.json). 없으면 빈 값."""
    pdir = os.path.dirname(os.path.dirname(html))
    f = os.path.join(pdir, "project.json")
    return (C.load_json(f) if os.path.exists(f) else {}), pdir


def formats_of(arg, proj):
    fmts = [f.strip() for f in (arg or "").split(",") if f.strip()] or proj.get("formats") or ["16:9"]
    for f in fmts:
        if f not in FORMATS:
            raise RuntimeError("화면 비율은 %s 중 하나여야 해요: %r" % (", ".join(FORMATS), f))
    return fmts


def info(html, fmt):
    return _node("info", html, ["--format", fmt])


def _slug(s):
    return re.sub(r"[^\w가-힣-]+", "-", s or "ad").strip("-") or "ad"


def _problems(res):
    for p in (res or {}).get("problems", [])[:6]:
        C.say("  ! " + p)


def run_render(args):
    html = resolve(args.stage)
    proj, pdir = project_of(html)
    fmts = formats_of(args.format, proj)
    name = _slug(proj.get("title"))
    for fmt in fmts:
        if args.out and len(fmts) == 1:
            out = os.path.abspath(args.out)
        else:
            out = os.path.join(os.path.abspath(args.out) if args.out else os.path.join(pdir, "out"),
                               "%s_%s%s.mp4" % (name, fmt.replace(":", "x"), "_draft" if args.draft else ""))
        extra = ["--format", fmt, "--out", out, "--fps", "15" if args.draft else str(args.fps), "--ss", "1" if args.draft else str(args.ss)]
        if args.span:
            a, b = args.span.split(",")
            extra += ["--from", a, "--to", b]
        C.say("%s 합성을 시작해요(한 프레임씩 찍어서 시간이 걸려요)…" % fmt)
        res = _node("render", html, extra)
        C.say("✓ %s — %.1f초 분량, %d초 걸림" % (res["out"], res["duration"], res["seconds"]))
        _problems(res)
        target = proj.get("length")
        if target and not args.span and abs(res["duration"] - target) > max(3, target * 0.15):
            C.say("  ! 목표 길이 %s초와 차이가 커요(%.1f초)." % (target, res["duration"]))
    return 0


def run_still(args):
    """정지 화면을 뽑아 한 장에 모은다. 스테이지를 여러 개 주면 시안 비교표가 된다."""
    htmls = [resolve(s) for s in args.stage]
    proj, pdir = project_of(htmls[0])
    fmt = formats_of(args.format, proj)[0]
    out_dir = os.path.abspath(args.out) if args.out else os.path.join(pdir, "stills")
    rows = []
    for html in htmls:
        extra = ["--format", fmt, "--out", out_dir, "--ss", str(args.ss)]
        if args.at:
            extra += ["--at", args.at]
        res = _node("still", html, extra)
        items = res["timeline"]["items"]
        shots = []
        for f in res["files"]:
            sc = [it["id"] for it in items if it["start"] <= f["t"] < it["start"] + it["dur"] + 1e-6]
            shots.append((Image.open(f["f"]).convert("RGB"), "%s · %.1f초 · %s" % (os.path.basename(os.path.dirname(html)), f["t"], sc[-1] if sc else "")))
        rows.append(shots)
        C.say("✓ %s: 정지 화면 %d장 (전체 %.1f초)" % (os.path.basename(os.path.dirname(html)), len(shots), res["timeline"]["duration"]))
    flat = [s for r in rows for s in r]
    cols = max(len(r) for r in rows) if len(rows) > 1 else min(4 if fmt != "9:16" else 6, len(flat))
    tw = (300 if fmt == "9:16" else 420 if fmt in ("1:1", "4:5") else 640)
    out = os.path.join(out_dir, "sheet_%s.jpg" % fmt.replace(":", "x"))
    sheet._grid(flat, out, cols=cols, tw=tw)
    C.say("✓ 모아 보기: %s" % out)
    return 0


def run_preview(args):
    html = resolve(args.stage)
    proj, _ = project_of(html)
    extra = ["--format", formats_of(args.format, proj)[0]]
    if args.port:
        extra += ["--port", str(args.port)]
    _node("serve", html, extra, capture=False)
    return 0
