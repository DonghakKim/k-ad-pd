"""프레임 모음(콘택트 시트)에 쓰는 글꼴 찾기. 영상 합성은 브라우저(스테이지)가 한다."""
import os
import platform

from PIL import Image, ImageFont

from . import common as C

BICUBIC = Image.Resampling.BICUBIC
LANCZOS = Image.Resampling.LANCZOS


# ── 글꼴 ────────────────────────────────────────────────────────────
_font_reg = None
_font_cache = {}
_warned = set()


def _registry():
    global _font_reg
    if _font_reg is None:
        _font_reg = C.load_json(os.path.join(C.DATA, "fonts.json"))
    return _font_reg


def font_path(key):
    reg = _registry()
    meta = reg["fonts"].get(key)
    if meta:
        p = os.path.join(C.fonts_dir(), meta["file"])
        if os.path.exists(p):
            return p
    if os.path.exists(key):  # 사용자가 준 글꼴 파일 경로
        return key
    # 글꼴이 없으면 영상이 깨지는 대신 다른 한글 글꼴로 대신한다.
    for alt in ("pretendard-bold",):
        m2 = reg["fonts"].get(alt)
        p = os.path.join(C.fonts_dir(), m2["file"])
        if os.path.exists(p):
            if key not in _warned:
                _warned.add(key)
                C.say("  ! 글꼴 '%s' 이 없어 Pretendard 로 대신했어요. (`kad.py doctor --fix` 로 받을 수 있어요)" % key)
            return p
    for p in reg["system_fallback"].get(platform.system(), []):
        if os.path.exists(p):
            if key not in _warned:
                _warned.add(key)
                C.say("  ! 글꼴 '%s' 이 없어 컴퓨터 기본 한글 글꼴로 대신했어요." % key)
            return p
    raise RuntimeError("한글 글꼴을 찾지 못했어요. `kad.py doctor --fix` 를 실행해 주세요.")


def font(key, size):
    k = (key, int(size))
    if k not in _font_cache:
        _font_cache[k] = ImageFont.truetype(font_path(key), int(size))
    return _font_cache[k]
