"""문구 검사: 번역투·과장 표현·빠진 것(CTA, 가상 데이터 고지)을 합성 전에 잡는다.

스테이지를 실제로 열어 화면에 나오는 글을 모은다. 그래서 보이는 그대로를 검사한다.
"""
import os
import re

from . import common as C
from . import stage

LIMIT = {"16:9": 24, "9:16": 17, "1:1": 17, "4:5": 17}  # 자막 한 줄 권장 글자 수(공백 제외)
_EMOJI = re.compile("[\U0001F000-\U0001FAFF\U00002600-\U000027BF]")


def check(texts, roles, fmts, proj, timeline, problems):
    rules = C.load_json(os.path.join(C.DATA, "copy_rules.json"))["rules"]
    compiled = [(r, re.compile(r["pattern"])) for r in rules]
    found = []  # (level, 위치, 글, 이유, 고쳐 쓰기)
    for p in problems:
        found.append(("block", "스테이지", p, "스테이지를 여는 중 문제가 있었어요", "파일 경로나 스크립트를 확인하세요"))
    for t in texts:
        where, role, text = t["scene"], t["role"], t["text"]
        if role in ("disclaimer", "ui"):
            continue
        for r, rx in compiled:
            if rx.search(text):
                found.append((r["level"], where, text, r["why"], r["fix"]))
        if _EMOJI.search(text):
            found.append(("note", where, text, "그림 문자(이모지)는 컴퓨터마다 다르게 나와요", "글이나 직접 그린 도형으로 바꾸세요"))
        if role == "caption":
            lim = min(LIMIT.get(f, 20) for f in fmts)
            n = len(re.sub(r"\s", "", text))
            if n > lim * 2:
                found.append(("block", where, text, "자막이 너무 길어요(%d자)" % n, "자막을 둘로 나누거나 %d자 안으로 줄이세요" % (lim * 2)))
            elif n > lim:
                found.append(("note", where, text, "자막이 한 줄 권장 길이(%d자)를 넘어요(%d자)" % (lim, n), "한 줄에 한 가지 말만 남겨 보세요"))

    have = {r["role"] for r in roles}
    if "cta" not in have:
        found.append(("block", "엔딩", "", "행동 유도 문구(CTA)가 없어요. 광고는 끝에서 무엇을 하라고 말해 줘야 해요",
                      "\"지금 무료로 시작\", \"네이버에서 ○○ 검색\" 같은 한 줄에 data-role=\"cta\" 를 붙이세요"))
    if proj.get("demo_data") and "disclaimer" not in have:
        found.append(("block", "엔딩", "", "가상 데이터를 썼는데 고지 문구가 없어요",
                      "엔딩에 \"화면 속 회사·거래는 시연용 가상 데이터예요\" 를 작게 넣고 data-role=\"disclaimer\" 를 붙이세요"))
    for r in roles:
        if r["role"] == "review":
            found.append(("confirm", "후기", r["text"], "후기는 실제 고객이 쓴 문장 그대로여야 해요", "어디에 달린 후기인지 사용자에게 확인하세요. 지어낸 후기는 쓰지 않아요"))

    body = [t["text"].strip() for t in texts if t["role"] in ("caption", "text", "cta")]
    yo = [t for t in body if re.search(r"(요|죠)[.!?~]*$", t)]
    da = [t for t in body if re.search(r"(니다|니까)[.!?~]*$", t)]
    if yo and da:
        found.append(("note", "전체", "예: \"%s\" / \"%s\"" % (yo[0], da[0]), "해요체와 합쇼체가 섞여 있어요", "영상 하나에서는 한 가지 말투로 맞추세요(대화 재현 장면은 data-role=\"ui\" 로 빼면 돼요)"))

    target = proj.get("length")
    if target and abs(timeline["duration"] - target) > max(3, target * 0.15):
        found.append(("note", "전체", "", "영상 길이 %.1f초가 목표 %s초와 차이가 커요" % (timeline["duration"], target), "장면 길이나 녹화 속도(speed)를 조정하세요"))
    return found


def run(args):
    html = stage.resolve(args.stage)
    proj, _ = stage.project_of(html)
    fmts = stage.formats_of(getattr(args, "format", ""), proj)
    data = stage.info(html, fmts[0])
    found = check(data["texts"], data["roles"], fmts, proj, data["timeline"], data.get("problems", []))
    names = {"block": "고쳐야 해요", "confirm": "사용자에게 확인하세요", "note": "참고"}
    for level in ("block", "confirm", "note"):
        rows = [f for f in found if f[0] == level]
        if not rows:
            continue
        C.say("■ %s (%d건)" % (names[level], len(rows)))
        for _, where, text, why, fix in rows:
            C.say("  [%s] %s" % (where, ("\"%s\"" % text) if text else ""))
            C.say("     이유: %s" % why)
            C.say("     제안: %s" % fix)
        C.say("")
    nb = sum(1 for f in found if f[0] == "block")
    nc = sum(1 for f in found if f[0] == "confirm")
    if not found:
        C.say("✓ 문구 검사 통과: 걸리는 표현이 없어요. (글 %d개, %.1f초)" % (len(data["texts"]), data["timeline"]["duration"]))
    else:
        C.say("문구 검사: 고칠 것 %d건, 확인할 것 %d건, 참고 %d건" % (nb, nc, len(found) - nb - nc))
    return 1 if nb else 0
