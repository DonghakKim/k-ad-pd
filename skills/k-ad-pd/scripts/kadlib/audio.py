"""음악·효과음 입히기.

한 곡으로 끝까지 간다: 오프닝은 먹먹하게(저역만), 서비스 화면이 처음 뜨는 순간 소리가 열린다.
효과음은 직접 합성해 영상 속 클릭·말풍선 시각에 맞춘다. 마지막에 전체 음량을 2패스로 맞춘다.
"""
import array
import json
import math
import os
import random
import re
import wave

from . import common as C

SR = 48000


# ── 효과음 합성(표준 라이브러리만) ──────────────────────────────────
def _tone(kind):
    """→ 샘플 목록(-1..1)"""
    out = []
    if kind == "click":
        n = int(SR * 0.03)
        for i in range(n):
            t = i / SR
            out.append(0.55 * math.sin(2 * math.pi * 2100 * t) * math.exp(-t * 170) + 0.12 * (random.random() * 2 - 1) * math.exp(-t * 400))
    elif kind == "pop":
        n = int(SR * 0.12)
        ph = 0.0
        for i in range(n):
            t = i / SR
            f = 520 + 420 * (t / 0.12)
            ph += 2 * math.pi * f / SR
            out.append(0.5 * math.sin(ph) * math.exp(-t * 26) * min(1.0, t * 400))
    elif kind == "ding":
        n = int(SR * 0.95)
        for i in range(n):
            t = i / SR
            out.append((0.36 * math.sin(2 * math.pi * 1318.5 * t) + 0.18 * math.sin(2 * math.pi * 1975.5 * t)) * math.exp(-t * 5.2) * min(1.0, t * 600))
    elif kind == "tick":
        n = int(SR * 0.05)
        for i in range(n):
            t = i / SR
            out.append(0.5 * math.sin(2 * math.pi * 880 * t) * math.exp(-t * 85))
    return out


def make_sfx_track(path, events, dur):
    random.seed(7)
    total = int(SR * (dur + 0.5))
    buf = array.array("h", bytes(2 * total))
    cache = {}
    for ev in events:
        k = ev.get("kind", "click")
        if k not in cache:
            cache[k] = _tone(k)
        start = int(ev["t"] * SR)
        for i, v in enumerate(cache[k]):
            j = start + i
            if 0 <= j < total:
                s = buf[j] + int(v * 32767 * 0.8)
                buf[j] = max(-32767, min(32767, s))
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(buf.tobytes())


def synth_music(path, dur, drop=4.0):
    """시험용 배경음(실제 광고에는 쓰지 않는다). drop 초부터 비트가 들어온다."""
    sr = 22050
    n = int(sr * dur)
    buf = array.array("h", bytes(2 * n))
    chords = [(220.0, 277.2, 329.6), (196.0, 246.9, 329.6), (174.6, 220.0, 261.6), (196.0, 246.9, 293.7)]
    beat = 60.0 / 96
    for i in range(n):
        t = i / sr
        c = chords[int(t / (beat * 4)) % 4]
        v = sum(math.sin(2 * math.pi * f * t) for f in c) * 0.07
        if t >= drop:
            bt = (t - drop) % beat
            v += 0.5 * math.sin(2 * math.pi * (55 + 90 * math.exp(-bt * 30)) * bt) * math.exp(-bt * 9)  # 킥
            ht = (t - drop + beat / 2) % beat
            v += 0.16 * (((i * 1103515245 + 12345) >> 8) % 2000 / 1000.0 - 1) * math.exp(-ht * 60)  # 하이햇
            v += 0.06 * math.sin(2 * math.pi * c[0] * 2 * t) * (1 if int(t / (beat / 2)) % 2 == 0 else 0.3)
        buf[i] = int(max(-1, min(1, v)) * 32767 * 0.8)
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(buf.tobytes())
    return path


# ── 곡 분석 ─────────────────────────────────────────────────────────
def analyze(music):
    """→ (전체 음량 LUFS, 비트가 들어오는 시각 또는 None)"""
    out = C.run([C.need_ffmpeg(), "-hide_banner", "-nostats", "-t", "120", "-i", music, "-af", "ebur128", "-f", "null", "-"], check=False)
    pts = [(float(a), float(b)) for a, b in re.findall(r"t:\s*([\d.]+)\s+TARGET.*?M:\s*(-?[\d.]+)", out)]
    m = re.findall(r"I:\s*(-?[\d.]+)\s*LUFS", out)
    integrated = float(m[-1]) if m else -16.0
    drop = None
    if len(pts) > 60:
        ms = [max(-60.0, p[1]) for p in pts]
        best = 0.0
        for i in range(20, len(ms) - 20):
            t = pts[i][0]
            # 곡 맨 앞 0.5초는 측정값이 아직 차오르는 중이라 건너뛴다
            if pts[i - 20][0] < 0.5 or t > 50.0:
                continue
            before = sum(ms[i - 20:i]) / 20.0
            after = sum(ms[i:i + 20]) / 20.0
            if after - before > best:
                best, drop = after - before, t
        if best < 2.0:  # 뚜렷하게 커지는 곳이 없으면 맞추지 않는다
            drop = None
    return integrated, drop


def _loudnorm_measure(wav, target):
    out = C.run([C.need_ffmpeg(), "-hide_banner", "-nostats", "-i", wav, "-af",
                 "loudnorm=I=%s:TP=-1.5:LRA=11:print_format=json" % target, "-f", "null", "-"], check=False)
    i = out.rfind("{")
    j = out.rfind("}")
    if i < 0 or j < i:
        raise RuntimeError("음량을 재지 못했어요.")
    return json.loads(out[i:j + 1])


def run(args):
    video = os.path.abspath(args.video)
    music = os.path.abspath(args.music)
    for f in (video, music):
        if not os.path.exists(f):
            raise RuntimeError("파일이 없어요: %s" % f)
    base = os.path.splitext(video)[0]
    tl_path = args.timeline or base + ".timeline.json"
    tl = C.load_json(tl_path) if os.path.exists(tl_path) else {}
    dur = C.media_duration(video)
    reveal = tl.get("reveal")
    events = [] if args.no_sfx else tl.get("sfx", [])
    name = re.sub(r"[^\w가-힣-]+", "-", os.path.splitext(os.path.basename(music))[0]).strip("-")[:40] or "music"
    out = os.path.abspath(args.out) if args.out else "%s__%s.mp4" % (base, name)
    tmp = os.path.join(os.path.dirname(out), ".kad-audio-" + name)
    os.makedirs(tmp, exist_ok=True)

    integrated, drop = analyze(music)
    gain = (-20.0 - integrated)  # 배경음은 효과음·자막을 덮지 않게 낮게 깐다
    seek = max(0.0, drop - reveal) if (drop is not None and reveal) else 0.0
    sfx_wav = os.path.join(tmp, "sfx.wav")
    make_sfx_track(sfx_wav, events, dur)

    fmt = "aformat=sample_rates=48000:channel_layouts=stereo"
    chain = "[1:a]atrim=start=%.3f,asetpts=PTS-STARTPTS,%s,volume=%.2fdB" % (seek, fmt, gain)
    if reveal and reveal > 0.6:
        st = max(0.0, reveal - 0.2)
        fc = (chain + ",asplit=2[ma][mb];"
              "[ma]lowpass=f=430,lowpass=f=430,volume=1.5,afade=t=out:st=%.3f:d=0.5[mlow];"
              "[mb]afade=t=in:st=%.3f:d=0.5[mfull];"
              "[mlow][mfull]amix=inputs=2:normalize=0:duration=longest[music];" % (st, st))
    else:
        fc = chain + "[music];"
    fc += ("[2:a]%s[sfx];[music][sfx]amix=inputs=2:normalize=0:duration=longest,"
           "atrim=0:%.3f,afade=t=out:st=%.3f:d=1.6[mix]" % (fmt, dur, max(0.0, dur - 1.6)))
    mix_wav = os.path.join(tmp, "mix.wav")
    C.run([C.need_ffmpeg(), "-y", "-loglevel", "error", "-i", video, "-stream_loop", "-1", "-i", music, "-i", sfx_wav,
           "-filter_complex", fc, "-map", "[mix]", "-t", "%.3f" % dur, "-ar", "48000", mix_wav])

    # 2패스 음량 맞추기: 먼저 재고, 잰 값으로 정확히 맞춘다
    m = _loudnorm_measure(mix_wav, args.lufs)
    ln = ("loudnorm=I=%s:TP=-1.5:LRA=11:measured_I=%s:measured_TP=%s:measured_LRA=%s:measured_thresh=%s:offset=%s:linear=true"
          % (args.lufs, m["input_i"], m["input_tp"], m["input_lra"], m["input_thresh"], m["target_offset"]))
    C.run([C.need_ffmpeg(), "-y", "-loglevel", "error", "-i", video, "-i", mix_wav, "-map", "0:v", "-map", "1:a",
           "-c:v", "copy", "-af", ln, "-ar", "48000", "-c:a", "aac", "-b:a", "192k", "-t", "%.3f" % dur, "-movflags", "+faststart", out])
    final = _loudnorm_measure(out, args.lufs)
    for f in (sfx_wav, mix_wav):
        try:
            os.remove(f)
        except OSError:
            pass
    try:
        os.rmdir(tmp)
    except OSError:
        pass

    C.say("✓ %s" % out)
    C.say("  음량 %s LUFS (목표 %s) · 효과음 %d개 · %s" % (
        final.get("input_i"), args.lufs, len(events),
        ("비트 진입 %.1f초를 화면 등장 %.1f초에 맞춤" % (drop, reveal)) if (drop is not None and reveal) else "비트 진입 지점을 찾지 못해 처음부터 깔았어요"))
    return 0
