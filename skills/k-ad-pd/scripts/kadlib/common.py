"""공통 경로·도구 찾기. 표준 라이브러리만 쓴다(설치 전에도 돌아야 한다)."""
import json
import os
import platform
import re
import shutil
import subprocess
import sys

ENGINE_VERSION = "1.0.0"

SCRIPTS = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(SCRIPTS, "data")
LOOKS = os.path.join(SCRIPTS, "looks")
NODE_SCRIPTS = os.path.join(SCRIPTS, "node")

IS_WIN = platform.system() == "Windows"
IS_MAC = platform.system() == "Darwin"


def home():
    """도구·글꼴을 모아 두는 전용 폴더. 사용자의 다른 프로그램을 건드리지 않는다."""
    return os.environ.get("KAD_HOME") or os.path.join(os.path.expanduser("~"), ".k-ad-pd")


def venv_python():
    sub = os.path.join("Scripts", "python.exe") if IS_WIN else os.path.join("bin", "python")
    return os.path.join(home(), "venv", sub)


def fonts_dir():
    return os.path.join(home(), "fonts")


def node_dir():
    return os.path.join(home(), "node")


def os_name():
    return "윈도우" if IS_WIN else ("맥" if IS_MAC else "리눅스")


def load_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def save_json(path, obj):
    d = os.path.dirname(os.path.abspath(path))
    os.makedirs(d, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)


def say(msg=""):
    """윈도우 콘솔(cp949)에서도 한글·기호가 깨져 죽지 않게 출력한다."""
    try:
        print(msg, flush=True)
    except UnicodeEncodeError:
        enc = sys.stdout.encoding or "utf-8"
        print(msg.encode(enc, "replace").decode(enc), flush=True)


def fail(msg, code=1):
    say("✗ " + msg)
    sys.exit(code)


_ffmpeg = None


def ffmpeg():
    """ffmpeg 실행 파일. 컴퓨터에 깔린 것 → 전용 폴더에 받은 것 순서로 찾는다."""
    global _ffmpeg
    if _ffmpeg:
        return _ffmpeg
    env = os.environ.get("KAD_FFMPEG")
    if env and os.path.exists(env):
        _ffmpeg = env
        return _ffmpeg
    found = shutil.which("ffmpeg")
    if found:
        _ffmpeg = found
        return _ffmpeg
    try:
        import imageio_ffmpeg  # 전용 venv 에 들어 있다

        _ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
        return _ffmpeg
    except Exception:
        return None


def need_ffmpeg():
    exe = ffmpeg()
    if not exe:
        fail("영상 도구(ffmpeg)를 찾지 못했어요. 먼저 `kad.py doctor --fix` 를 실행해 주세요.")
    return exe


def run(cmd, check=True, capture=True):
    p = subprocess.run(
        cmd,
        stdout=subprocess.PIPE if capture else None,
        stderr=subprocess.STDOUT if capture else None,
    )
    out = p.stdout.decode("utf-8", "replace") if capture and p.stdout else ""
    if check and p.returncode != 0:
        tail = "\n".join(out.strip().splitlines()[-15:])
        raise RuntimeError("명령 실패: %s\n%s" % (" ".join(str(c) for c in cmd[:6]), tail))
    return out


def media_duration(path):
    """ffprobe 없이 ffmpeg 출력에서 길이(초)를 읽는다."""
    out = run([need_ffmpeg(), "-hide_banner", "-i", path], check=False)
    m = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", out)
    if not m:
        raise RuntimeError("길이를 읽지 못했어요: %s" % path)
    return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))


def media_size(path):
    out = run([need_ffmpeg(), "-hide_banner", "-i", path], check=False)
    m = re.search(r"Video:.*?(\d{2,5})x(\d{2,5})", out)
    return (int(m.group(1)), int(m.group(2))) if m else None


def node_env():
    """require('playwright') 가 전용 폴더에서 풀리게 한다."""
    env = dict(os.environ)
    nm = os.path.join(node_dir(), "node_modules")
    env["NODE_PATH"] = nm + (os.pathsep + env["NODE_PATH"] if env.get("NODE_PATH") else "")
    return env


def run_node(script, args):
    node = shutil.which("node")
    if not node:
        fail("Node.js 를 찾지 못했어요. `kad.py doctor` 로 설치 방법을 확인해 주세요.")
    p = subprocess.run([node, os.path.join(NODE_SCRIPTS, script)] + list(args), env=node_env())
    return p.returncode
