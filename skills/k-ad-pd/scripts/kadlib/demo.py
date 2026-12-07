"""들어 있는 예제로 녹화→문구 검사→정지 화면→합성→소리까지 한 번 돌려 본다. 설치 확인과 자동 테스트에 쓴다."""
import argparse
import os
import shutil

from . import audio, common as C, lint, sheet, stage


def run(args):
    out = os.path.abspath(args.out)
    assets = os.path.join(os.path.dirname(C.SCRIPTS), "assets")
    src = os.path.join(assets, "demo")
    os.makedirs(out, exist_ok=True)
    for name in ("project.json", "design.md"):
        shutil.copyfile(os.path.join(src, name), os.path.join(out, name))
    shutil.rmtree(os.path.join(out, "stage"), ignore_errors=True)
    shutil.copytree(os.path.join(src, "stage"), os.path.join(out, "stage"))
    site = os.path.join(assets, "demo-site", "index.html")
    for name in ("s1-desktop", "s1-mobile"):
        sc = C.load_json(os.path.join(src, "scenes", name + ".json"))
        sc["url"] = site  # 예제 사이트는 스킬 폴더 안에 있다
        C.save_json(os.path.join(out, "scenes", name + ".json"), sc)

    C.say("[1/5] 녹화")
    for name in ("s1-desktop", "s1-mobile"):
        code = C.run_node("record_scene.cjs", [os.path.join(out, "scenes", name + ".json"), "--out", os.path.join(out, "rec", name)])
        if code != 0:
            return code
    sheet.run(argparse.Namespace(rec=os.path.join(out, "rec", "s1-desktop"), out=None, count=8))

    C.say("[2/5] 문구 검사")
    if lint.run(argparse.Namespace(stage=out, format="")) != 0:
        return 1

    C.say("[3/5] 정지 화면")
    stage.run_still(argparse.Namespace(stage=[out], at="", format="16:9", out="", ss=1))

    C.say("[4/5] 합성")
    stage.run_render(argparse.Namespace(stage=out, format=args.format, out="", fps=30, ss=1, span="", draft=False))

    C.say("[5/5] 소리 (시험용 합성음. 실제 광고에는 고른 음악을 쓴다)")
    music = audio.synth_music(os.path.join(out, "music-test.wav"), 45, drop=5.0)
    proj = C.load_json(os.path.join(out, "project.json"))
    for fmt in stage.formats_of(args.format, proj):
        tag = fmt.replace(":", "x")
        v = os.path.join(out, "out", "데모견적-광고_%s.mp4" % tag)
        final = os.path.join(out, "out", "final_%s.mp4" % tag)
        audio.run(argparse.Namespace(video=v, music=music, out=final, timeline="", no_sfx=False, lufs=-16.0))
        sheet.run(argparse.Namespace(rec=final, out=None, count=12))
    C.say("")
    C.say("✓ 예제 완성: %s" % os.path.join(out, "out"))
    return 0
