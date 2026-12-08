"""문구·잘림 검사: 번역투·과장 표현·빠진 것(CTA, 가상 데이터 고지)과, 녹화 화면이 잘려 보이는 곳을 합성 전에 잡는다.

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


def check_cuts(cuts, fmt):
    """잘림 검사: 녹화 화면이 영상에서 온전히 보이는지. (level, 위치, 글, 이유, 제안)"""
    found = []
    for c in cuts or []:
        where = "%s · %s · %s" % (fmt, c["scene"], c.get("src", ""))
        k = c["kind"]
        if k == "crop":
            lvl = "block" if c["hidden"] > 0.25 or c["cut"] >= 3 else "note"
            found.append((lvl, where, "", "녹화 화면의 %d%%가 틀 밖으로 잘려요(aspect). 중간에서 끊기는 요소 %d개" % (round(c["hidden"] * 100), c["cut"]),
                          "보여 줄 부분을 요소로 지정하세요: frame=\"mark:이름\". 또는 이 비율에 맞는 viewport 로 다시 녹화하세요"))
        elif k == "frame-cut":
            found.append(("note", where, "", "frame 으로 담은 범위가 요소 %d개를 중간에서 잘라요" % c["cut"], "pad 를 키우거나, 더 바깥 요소에 mark 를 찍어 frame 으로 지정하세요"))
        elif k == "zoom-cut":
            found.append(("block" if not c.get("fit") else "note", where, "", "%.1f초: %.2f배 확대에서 요소 %d개가 중간에서 잘려요" % (c["t"], c["scale"], c["cut"]),
                          "배율·점(scale/focus) 대신 요소로 지정하세요: {\"at\":…, \"fit\":\"mark:이름\"}" if not c.get("fit") else "대상을 더 좁은 요소로 잡거나(\"mark:이름:box\") pad 를 조정하고, still 로 그 시각을 확인하세요"))
        elif k == "follow":
            found.append(("note", where, "", "%.1f초: 커서를 따라가는 확대라 무엇이 잘릴지 보장하지 못해요" % c["t"], "\"fit\":\"target\" 또는 \"fit\":\"mark:이름\" 으로 바꾸면 요소가 온전히 담겨요"))
        elif k == "stale":
            found.append(("block", where, "", "표시(mark)를 찍은 뒤 화면이 스크롤돼서 자리가 달라졌어요", "스크롤이 끝난 뒤에 mark 를 찍도록 녹화 대본을 고치세요"))
        elif k == "offstage":
            found.append(("block" if c["visible"] < 0.9 else "note", where, "", "화면 틀의 %d%%만 보여요(무대 밖으로 나가거나 감싼 틀에 잘림)" % round(c["visible"] * 100), "틀의 너비·위치를 줄여 무대 안에 다 들어오게 하세요. 일부러 걸친 구성이면 넘어가도 돼요"))
        elif k == "unsafe":
            found.append(("note", where, "", "화면의 %d%%가 릴스·쇼츠 버튼이 덮는 자리(위 10%%, 아래 17%%)에 걸쳐요" % round(c["part"] * 100), "틀을 줄이거나 --safe-t / --safe-b 안쪽으로 옮기세요"))
        elif k == "covered":
            found.append(("note", where, "", "다른 요소(%s)가 화면의 %d%%를 덮어요" % (c.get("by", ""), round(c["part"] * 100)), "자막·장식이 화면 위에 올라가지 않게 자리를 나누세요. 의도한 겹침이면 넘어가도 돼요"))
        elif k == "small":
            found.append(("note", where, "", "화면이 작게 들어가 글자를 읽기 어려워요(실제 크기의 %d%%)" % round(c["scale"] * 100), "틀을 키우거나, 말하는 부분을 fit 으로 확대하거나, 더 좁은 viewport 로 녹화하세요"))
    return found


def run(args):
    html = stage.resolve(args.stage)
    proj, _ = stage.project_of(html)
    fmts = stage.formats_of(getattr(args, "format", ""), proj)
    data = stage.info(html, fmts[0])
    found = check(data["texts"], data["roles"], fmts, proj, data["timeline"], data.get("problems", []))
    found += check_cuts(data.get("cuts"), fmts[0])
    for f in fmts[1:]:  # 잘림은 비율마다 다르다
        found += check_cuts(stage.info(html, f).get("cuts"), f)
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
        C.say("✓ 검사 통과: 걸리는 표현도, 잘리는 화면도 없어요. (글 %d개, %.1f초)" % (len(data["texts"]), data["timeline"]["duration"]))
    else:
        C.say("검사 결과: 고칠 것 %d건, 확인할 것 %d건, 참고 %d건" % (nb, nc, len(found) - nb - nc))
    return 1 if nb else 0
