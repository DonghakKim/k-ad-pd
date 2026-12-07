"""사전 점검: 무엇이 있고 없는지 쉬운 말로 알려 주고, --fix 면 전용 폴더에 설치한다."""
import os
import shutil
import subprocess
import sys
import urllib.request

from . import common as C

PY_PACKAGES = ["pillow", "imageio-ffmpeg"]
NEED_FILTERS = ["loudnorm", "lowpass", "ebur128", "amix"]


def _ver(cmd):
    try:
        out = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=30)
        return out.stdout.decode("utf-8", "replace").strip().splitlines()[0]
    except Exception:
        return None


def _node_major():
    v = _ver([shutil.which("node") or "node", "--version"])
    try:
        return int(v.lstrip("v").split(".")[0])
    except Exception:
        return None


def _install_hint(tool):
    if tool == "node":
        if C.IS_WIN:
            return "PowerShell 에서: winget install OpenJS.NodeJS.LTS  (설치 뒤 터미널을 새로 열어 주세요)"
        if C.IS_MAC:
            return "터미널에서: brew install node  (Homebrew 가 없으면 https://nodejs.org 에서 LTS 설치 파일)"
        return "https://nodejs.org 에서 LTS 버전을 설치해 주세요"
    if tool == "python":
        if C.IS_WIN:
            return "PowerShell 에서: winget install Python.Python.3.12"
        return "https://www.python.org 에서 Python 3 를 설치해 주세요"
    return ""


def _venv_ok():
    py = C.venv_python()
    if not os.path.exists(py):
        return False
    p = subprocess.run([py, "-c", "import PIL, imageio_ffmpeg"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return p.returncode == 0


def _make_venv():
    C.say("  · 전용 Python 환경을 만들고 Pillow(이미지 합성)·ffmpeg(영상 편집)를 받아요…")
    os.makedirs(C.home(), exist_ok=True)
    if not os.path.exists(C.venv_python()):
        C.run([sys.executable, "-m", "venv", os.path.join(C.home(), "venv")])
    C.run([C.venv_python(), "-m", "pip", "install", "--quiet", "--upgrade", "pip"], check=False)
    C.run([C.venv_python(), "-m", "pip", "install", "--quiet"] + PY_PACKAGES)


def _playwright_ok():
    if not os.path.isdir(os.path.join(C.node_dir(), "node_modules", "playwright")):
        return False
    node = shutil.which("node")
    if not node:
        return False
    code = "const {chromium}=require('playwright');const fs=require('fs');process.exit(fs.existsSync(chromium.executablePath())?0:3)"
    p = subprocess.run([node, "-e", code], env=C.node_env(), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return p.returncode == 0


def _install_playwright():
    npm = shutil.which("npm")
    if not npm:
        raise RuntimeError("npm 을 찾지 못했어요(Node.js 와 함께 설치됩니다).")
    C.say("  · Playwright(브라우저 자동 조작)와 전용 크롬을 받아요. 1~3분 걸릴 수 있어요…")
    os.makedirs(C.node_dir(), exist_ok=True)
    pkg = os.path.join(C.node_dir(), "package.json")
    if not os.path.exists(pkg):
        C.save_json(pkg, {"name": "k-ad-pd-tools", "private": True})
    subprocess.run([npm, "install", "--silent", "--no-fund", "--no-audit", "playwright"], cwd=C.node_dir(), check=True)
    cli = os.path.join(C.node_dir(), "node_modules", "playwright", "cli.js")
    subprocess.run([shutil.which("node"), cli, "install", "chromium"], cwd=C.node_dir(), check=True)


def _download(url, dest):
    tmp = dest + ".part"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "k-ad-pd"})
        with urllib.request.urlopen(req, timeout=60) as r, open(tmp, "wb") as f:
            shutil.copyfileobj(r, f)
    except Exception:
        # 일부 Python 은 인증서 설정이 없어 실패한다. 맥·윈도우 모두 curl 이 기본으로 있다.
        curl = shutil.which("curl")
        if not curl:
            raise
        subprocess.run([curl, "-fsSL", "-o", tmp, url], check=True)
    if os.path.getsize(tmp) < 50000:
        os.remove(tmp)
        raise RuntimeError("내려받은 파일이 너무 작아요: " + url)
    os.replace(tmp, dest)


def missing_fonts():
    reg = C.load_json(os.path.join(C.DATA, "fonts.json"))["fonts"]
    return [(k, v) for k, v in reg.items() if not os.path.exists(os.path.join(C.fonts_dir(), v["file"]))]


def _install_fonts():
    os.makedirs(C.fonts_dir(), exist_ok=True)
    todo = missing_fonts()
    C.say("  · 한글 글꼴 %d개를 받아요(모두 상업 이용 가능한 OFL 글꼴)…" % len(todo))
    for key, meta in todo:
        try:
            _download(meta["url"], os.path.join(C.fonts_dir(), meta["file"]))
        except Exception as e:
            C.say("    ! %s 를 받지 못했어요(%s). 다른 글꼴로 대신합니다." % (meta["file"], e))


def _ffmpeg_report():
    exe = C.ffmpeg()
    if not exe and os.path.exists(C.venv_python()):
        out = subprocess.run(
            [C.venv_python(), "-c", "import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())"],
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        ).stdout.decode().strip()
        exe = out or None
    if not exe:
        return None, []
    filters = C.run([exe, "-hide_banner", "-filters"], check=False)
    encoders = C.run([exe, "-hide_banner", "-encoders"], check=False)
    lacking = [f for f in NEED_FILTERS if (" %s " % f) not in filters]
    if "libx264" not in encoders:
        lacking.append("libx264")
    return exe, lacking


def run(args):
    fix = args.fix
    rows = []  # (ok, 이름, 설명)
    blockers = []

    C.say("K-AD PD 사전 점검 (%s)" % C.os_name())
    C.say("전용 폴더: %s" % C.home())
    C.say("")

    py_ok = sys.version_info >= (3, 9)
    rows.append((py_ok, "Python", "%d.%d.%d" % sys.version_info[:3] if py_ok else "3.9 이상이 필요해요. " + _install_hint("python")))
    if not py_ok:
        blockers.append("Python")

    nm = _node_major()
    node_ok = bool(nm and nm >= 18)
    rows.append((node_ok, "Node.js", ("v%d" % nm) if node_ok else "없거나 오래됐어요(18 이상 필요). " + _install_hint("node")))
    if not node_ok:
        blockers.append("Node.js")

    if py_ok and not _venv_ok() and fix:
        try:
            _make_venv()
        except Exception as e:
            C.say("  ! 설치 실패: %s" % e)
    v_ok = _venv_ok()
    rows.append((v_ok, "이미지 합성 도구(Pillow)", "준비됨" if v_ok else "아직 없어요 → `kad.py doctor --fix` 로 설치"))

    exe, lacking = _ffmpeg_report()
    f_ok = bool(exe) and not lacking
    if exe and lacking:
        desc = "있지만 필요한 기능이 빠져 있어요: " + ", ".join(lacking)
    else:
        desc = exe if exe else "아직 없어요 → `kad.py doctor --fix` 로 설치"
    rows.append((f_ok, "영상 편집 도구(ffmpeg)", desc))

    if node_ok and not _playwright_ok() and fix:
        try:
            _install_playwright()
        except Exception as e:
            C.say("  ! 설치 실패: %s" % e)
    p_ok = node_ok and _playwright_ok()
    rows.append((p_ok, "브라우저 녹화 도구(Playwright)", "준비됨" if p_ok else "아직 없어요 → `kad.py doctor --fix` 로 설치"))

    if fix and missing_fonts():
        _install_fonts()
    mf = missing_fonts()
    rows.append((not mf, "한글 글꼴", "준비됨" if not mf else "%d개 없음 → `kad.py doctor --fix` 로 내려받기" % len(mf)))

    C.say("")
    for ok, name, desc in rows:
        C.say("%s %-14s %s" % ("✓" if ok else "✗", name, desc))
    C.say("")

    all_ok = all(r[0] for r in rows)
    if all_ok:
        C.say("모두 준비됐어요. 바로 영상을 만들 수 있어요.")
        return 0
    if blockers:
        C.say("먼저 직접 설치가 필요한 것: " + ", ".join(blockers) + " (위 안내 참고). 설치 뒤 다시 실행해 주세요.")
        return 2
    C.say("빠진 것이 있어요. `kad.py doctor --fix` 를 실행하면 전용 폴더에만 설치해요." if not fix else "일부 설치에 실패했어요. 위 메시지를 확인해 주세요.")
    return 1
