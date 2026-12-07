#!/usr/bin/env python3
"""K-AD PD 엔진 진입점.

  python kad.py doctor [--fix]              사전 점검·설치
  python kad.py login  <주소> --auth F      창에서 직접 로그인 → 세션 저장
  python kad.py brand  <주소> --out DIR     브랜드 색·로고·글꼴 분위기 뽑기
  python kad.py record <scene.json>         장면 녹화
  python kad.py import <영상파일> --out DIR  가진 영상 파일을 녹화 폴더로 바꾸기
  python kad.py sheet  <녹화폴더>            프레임 모음(콘택트 시트)
  python kad.py preview <프로젝트폴더>        브라우저에서 미리 보기(재생·넘겨 보기)
  python kad.py still  <프로젝트폴더> ...    정지 화면 뽑기(여러 개 주면 시안 비교)
  python kad.py lint   <프로젝트폴더>        화면에 나오는 문구 검사
  python kad.py render <프로젝트폴더>        영상 합성(소리 없음)
  python kad.py audio  <영상> --music F     음악·효과음·음량 맞추기
  python kad.py fonts                       쓸 수 있는 글꼴 목록
  python kad.py demo   --out DIR            들어 있는 예제로 처음부터 끝까지 시험
"""
import argparse
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from kadlib import common as C  # noqa: E402

# Pillow 가 필요한 명령은 전용 venv 의 Python 으로 다시 실행한다.
NEEDS_VENV = {"sheet", "still", "render", "preview", "lint", "audio", "import", "demo"}


def _reexec_in_venv():
    py = C.venv_python()
    if not os.path.exists(py):
        C.fail("아직 준비가 안 됐어요. 먼저 `python kad.py doctor --fix` 를 실행해 주세요.")
    if os.path.normcase(os.path.abspath(sys.executable)) == os.path.normcase(os.path.abspath(py)):
        return
    if os.environ.get("KAD_IN_VENV") == "1":
        return
    env = dict(os.environ, KAD_IN_VENV="1", PYTHONIOENCODING="utf-8")
    sys.exit(subprocess.run([py, os.path.abspath(__file__)] + sys.argv[1:], env=env).returncode)


def main():
    ap = argparse.ArgumentParser(prog="kad.py", description="K-AD PD 엔진")
    sub = ap.add_subparsers(dest="cmd")

    p = sub.add_parser("doctor")
    p.add_argument("--fix", action="store_true")

    p = sub.add_parser("login")
    p.add_argument("url")
    p.add_argument("--auth", required=True)
    p.add_argument("--mobile", action="store_true")

    p = sub.add_parser("brand")
    p.add_argument("url")
    p.add_argument("--out", default="brand")

    p = sub.add_parser("record")
    p.add_argument("scene")
    p.add_argument("--out")
    p.add_argument("--headed", action="store_true")

    p = sub.add_parser("import")
    p.add_argument("video")
    p.add_argument("--out", required=True)
    p.add_argument("--fps", type=float, default=30)

    p = sub.add_parser("sheet")
    p.add_argument("rec")
    p.add_argument("--out")
    p.add_argument("--count", type=int, default=12)

    p = sub.add_parser("lint")
    p.add_argument("stage")
    p.add_argument("--format", default="")

    p = sub.add_parser("still")
    p.add_argument("stage", nargs="+")
    p.add_argument("--at", default="")
    p.add_argument("--format", default="")
    p.add_argument("--out", default="")
    p.add_argument("--ss", type=int, default=1)

    p = sub.add_parser("preview")
    p.add_argument("stage")
    p.add_argument("--format", default="")
    p.add_argument("--port", type=int, default=0)

    p = sub.add_parser("render")
    p.add_argument("stage")
    p.add_argument("--format", default="")
    p.add_argument("--out", default="")
    p.add_argument("--fps", type=int, default=30)
    p.add_argument("--ss", type=int, default=1)
    p.add_argument("--span", default="")
    p.add_argument("--draft", action="store_true")

    p = sub.add_parser("audio")
    p.add_argument("video")
    p.add_argument("--music", required=True)
    p.add_argument("--out", default="")
    p.add_argument("--timeline", default="")
    p.add_argument("--no-sfx", action="store_true")
    p.add_argument("--lufs", type=float, default=-16.0)

    sub.add_parser("fonts")

    p = sub.add_parser("demo")
    p.add_argument("--out", default="kad-demo")
    p.add_argument("--format", default="")

    args = ap.parse_args()
    if not args.cmd:
        ap.print_help()
        return 0

    if args.cmd in NEEDS_VENV:
        _reexec_in_venv()

    if args.cmd == "doctor":
        from kadlib import doctor
        return doctor.run(args)
    if args.cmd == "fonts":
        reg = C.load_json(os.path.join(C.DATA, "fonts.json"))["fonts"]
        C.say("스테이지 CSS 에서 font-family 로 바로 쓸 수 있는 글꼴 (모두 상업 이용 가능한 OFL)")
        for k, f in reg.items():
            if f.get("family"):
                have = os.path.exists(os.path.join(C.fonts_dir(), f["file"]))
                C.say("  %s \"%s\" (굵기 %s)%s — %s" % ("✓" if have else "✗", f["family"], f["weight"], "" if have else " [없음: doctor --fix]", f["mood"]))
        return 0
    if args.cmd == "login":
        a = [args.url, "--auth", os.path.abspath(args.auth)] + (["--mobile"] if args.mobile else [])
        return C.run_node("login.cjs", a)
    if args.cmd == "brand":
        return C.run_node("brand_extract.cjs", [args.url, "--out", os.path.abspath(args.out)])
    if args.cmd == "record":
        a = [os.path.abspath(args.scene)]
        if args.out:
            a += ["--out", os.path.abspath(args.out)]
        if args.headed:
            a += ["--headed"]
        return C.run_node("record_scene.cjs", a)
    if args.cmd == "lint":
        from kadlib import lint
        return lint.run(args)
    if args.cmd == "sheet":
        from kadlib import sheet
        return sheet.run(args)
    if args.cmd == "import":
        from kadlib import sheet
        return sheet.import_video(args)
    if args.cmd == "still":
        from kadlib import stage
        return stage.run_still(args)
    if args.cmd == "render":
        from kadlib import stage
        return stage.run_render(args)
    if args.cmd == "preview":
        from kadlib import stage
        return stage.run_preview(args)
    if args.cmd == "audio":
        from kadlib import audio
        return audio.run(args)
    if args.cmd == "demo":
        from kadlib import demo
        return demo.run(args)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main() or 0)
    except KeyboardInterrupt:
        sys.exit(130)
    except RuntimeError as e:
        C.fail(str(e))
