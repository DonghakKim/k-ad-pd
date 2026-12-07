# 스테이지 (영상을 HTML로 짓는 법)

영상 한 편은 `stage/index.html` 한 장이다. 네가 평소 웹 페이지를 디자인하듯 HTML/CSS 로 짓고, 런타임이 "지금 몇 초인가"를 관리한다. 엔진이 한 프레임씩 찍어 영상으로 만든다. 무엇이든 그릴 수 있다는 뜻이다: CSS 로 되는 것은 전부 된다.

## 뼈대

```html
<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<link rel="stylesheet" href="/_kad/kad-stage.css">
<link rel="stylesheet" href="style.css">
</head>
<body>
<div class="kad-stage">
  <section class="scene" data-id="hook" data-dur="4">…</section>
  <section class="scene" data-id="demo" data-overlap="0.5">
    <kad-screen src="../rec/s1" speed="2"></kad-screen>
    <p data-cap="0">첫 자막</p>
    <p data-cap="mark:arrived">둘째 자막</p>
  </section>
  <section class="scene" data-id="end" data-dur="4.5">…</section>
</div>
<script src="/_kad/kad-stage.js"></script>
</body>
</html>
```

- 장면(`.scene`)은 적힌 순서대로 이어진다. 무대를 꽉 채우는 층이다.
- 길이: `data-dur="초"`. `<kad-screen>` 이 있는 장면은 생략하면 녹화 길이에 맞춰진다.
- `data-overlap="0.5"`: 앞 장면이 끝나기 0.5초 전에 겹쳐 들어온다(전환용). 뒤 장면이 위에 놓인다.

## 크기 단위

무대는 가로 1920×1080, 세로 1080×1920 등으로 바뀐다. **px 대신 `cqw`·`cqh` 를 쓴다**(1cqw = 무대 너비의 1%).
비율별 차이는 `html[data-orient="tall"] …`(세로) · `"wide"`(가로) · `"square"` 또는 `html[data-format="9:16"] …` 로 적는다.
어떤 비율에서만 필요한 요소는 `data-only="9:16"` / `data-not="16:9"` 를 붙인다.

쓸 수 있는 변수: `--safe-t` `--safe-b` `--safe-x`(가장자리에서 비울 거리), 장면·요소마다 `--t`(시작 후 흐른 초) `--p`(0→1 진행) `--dur`(길이).

## 움직임 = CSS 애니메이션

`@keyframes` + `animation` 으로 쓴다. 런타임이 모든 애니메이션을 멈추고 정확한 시각으로 옮긴다.

- 시간의 0초는 **장면 시작**이다. 늦게 시작하려면 `animation-delay`.
- `animation-fill-mode: both` 를 기본으로 쓴다.
- **`transition` 은 쓰지 않는다**(프레임 단위로 옮길 수 없다). `will-change` 도 쓰지 않는다(확대 시 흐려진다).
- JS 로 직접 움직이려면: `KAD.scene('demo').onFrame((t, scene) => { … })` — `t` 는 장면 안의 초. `Math.random()`·현재 시각처럼 매번 달라지는 값은 쓰지 않는다.

### 나타나는 때 정하기: `data-at` / `data-until` / `data-out`

```html
<div class="toast" data-at="1.2" data-until="3.5" data-out="0.3" data-sfx="pop">…</div>
```

- `data-at` 전에는 없다가 그때 나타난다. **이 요소 안의 애니메이션은 `data-at` 이 0초가 된다.**
- `data-until` 에 사라진다. `data-out="0.3"` 이 있으면 0.3초 동안 `data-state="out"` 상태로 남으니 `[data-state="out"] { animation: … }` 로 퇴장을 그린다.
- 녹화 화면이 있는 장면에서는 `data-at="mark:이름"` 처럼 녹화 속 표시 지점을 쓸 수 있다.

## 녹화 화면: `<kad-screen>`

```html
<kad-screen src="../rec/s1-desktop" src-9x16="../rec/s1-mobile" speed="2"
  zoom='[{"at":1.3,"scale":1.4,"focus":"cursor"},{"at":"mark:table","scale":1.5,"focus":"mark:table"}]'></kad-screen>
```

| 속성 | 뜻 |
|---|---|
| `src` | 녹화 폴더. `src-9x16` `src-1x1` `src-4x5` 로 비율별로 다른 녹화를 쓴다 |
| `speed` | 재생 속도. 기본 2(커서 있는 녹화). 입력·스크롤 구간은 `fast`(기본 3.5)로 더 빨리 |
| `trim` | `"1.5,mark:done"` 처럼 쓸 구간 |
| `zoom` | `auto`(클릭·입력 지점으로 자동 확대, 기본) · `off` · 키프레임 JSON. `focus` 는 `cursor` / `mark:이름` / `[x,y]` / `center` |
| `zoom-scale` | 자동 확대 배율(기본 1.4) |
| `aspect` | `"4/3"` 처럼 틀 비율을 바꿔 잘라 담는다. `anchor="0.5,0"` 으로 자를 기준점 |
| `cursor` | `off` 면 커서를 숨긴다 |
| `tail` | 끝에서 멈춰 있는 시간(기본 0.4초) |
| `sync` | `sync="#main"` — 같은 녹화를 다른 확대로 한 번 더 보여 줄 때(부분 확대 창 등) |

- `<kad-screen>` 자체는 그냥 블록이다. **창·휴대폰·그림자 같은 틀은 네가 감싸는 요소와 CSS 로 디자인한다.** 너비만 정하면 높이는 녹화 비율을 따른다.
- 커서·클릭 물결의 모양은 CSS 로 바꾼다: `.kad-cursor`, `.kad-ripple`, 변수 `--kad-ripple`(색) `--kad-cursor-size`.
- 확대는 자막이 말하는 곳을 보여 주는 연출이다. `auto` 로 시작해 보고, 주인공이 잘리면 키프레임으로 직접 정한다.

### 자막: `data-cap`

```html
<p data-cap="0">전화 대신, 한 줄만 적으면</p>
<p data-cap="mark:arrived" data-out="0.2">기다릴 것 없이 견적 세 건 도착</p>
```

- 값은 **녹화 속 시각**(초 또는 `mark:이름`, `mark:이름+0.5`)이다. 다음 자막이 시작될 때까지 보인다.
- 화면 동작이 빨라 자막이 금방 지나가면, 런타임이 화면을 잠깐 멈춰 **자막마다 최소 1.9초(글이 길면 더)** 를 보장한다.
- 자막의 생김새와 위치는 전적으로 네 CSS 다. 아래 알약일 필요가 없다. 화면 옆의 큰 글이어도, 위의 헤드라인이어도 된다.
- 자막 안의 애니메이션은 그 자막이 나타나는 순간이 0초다.

## 글 도우미

| 속성 | 하는 일 |
|---|---|
| `data-split="word"` (또는 `char`) | 어절(글자)마다 `<span class="kad-w" style="--i:순번"><span>글</span></span>` 로 쪼갠다. `--i` 로 차례차례 등장시킨다 |
| `data-type="9"` | 초당 9자로 타자 치듯 나타난다. `data-type-delay="0.4"` |
| `data-count="0,87000"` | 숫자가 올라간다. `data-count-dur="1.2"` |

어절이 가림막 아래에서 올라오게 하려면 `.kad-w { overflow: hidden; vertical-align: top }` 을 주고 안쪽 `span` 을 `translateY` 로 움직인다.

## 사진·영상 소재

- 사진: 평범한 `<img src="../assets/a.jpg">`. 천천히 다가가기 같은 움직임은 CSS 애니메이션으로.
- 영상 파일(휴대폰 화면 녹화, 릴스 원본 등): `<video>` 는 쓸 수 없다. `kad.py import 파일 --out rec/이름` 으로 들여온 뒤 `<kad-screen src="../rec/이름" speed="1" cursor="off" zoom="off">` 로 쓴다.
- 모든 파일은 프로젝트 폴더 안에 둔다. 인터넷 주소(CDN 글꼴·그림)는 쓰지 않는다. 합성 때마다 결과가 같아야 한다.

## 글꼴

`kad.py fonts` 에 나온 이름을 `font-family` 에 그대로 쓴다. 사용자가 준 글꼴 파일은 `stage/fonts/` 에 넣고 `@font-face` 로 직접 등록한다(광고에 써도 되는 글꼴인지 사용자에게 확인).

## 효과음과 역할 표시

- `data-sfx="pop|tick|ding|click"`: 그 요소가 나타나는 순간 효과음을 넣는다(`data-sfx-at="0.3"` 으로 늦출 수 있다). 녹화 속 클릭에는 자동으로 클릭음이 붙는다.
- `data-role="cta"`: 엔딩의 행동 유도 문구. **없으면 문구 검사에서 막힌다.**
- `data-role="disclaimer"`: 가상 데이터 고지. `project.json` 의 `demo_data` 가 true 면 반드시 있어야 한다.
- `data-role="review"`: 실제 후기 인용. 검사가 출처 확인을 요구한다.
- `data-role="ui"`: 재현한 메신저·알림 같은 소품 글(말투 검사에서 제외). `data-nolint`: 장식 글자.
- 음악이 열리는 순간은 기본으로 첫 녹화 화면이 나오는 장면이다. 바꾸려면 그 장면에 `data-reveal="0.4"`(장면 안의 초).

## 확인하며 짓기

```
python3 KAD still   <프로젝트> --at 1,3.9,7.7,10,14,19 --format 16:9   # 정지 화면 → stills/sheet_16x9.jpg 를 직접 본다
python3 KAD still   <프로젝트> --format 9:16                            # 세로도 따로 본다
python3 KAD preview <프로젝트>                                          # 사용자가 브라우저에서 넘겨 볼 수 있다
python3 KAD lint    <프로젝트>                                          # 문구·빠진 것 검사
python3 KAD render  <프로젝트> --draft                                  # 빠른 초안(초당 15장)
python3 KAD render  <프로젝트>                                          # 본 합성. 20초 영상에 약 1분
python3 KAD render  <프로젝트> --ss 2                                   # 최종 납품용 고화질(4배 느리다)
```

`still` 에 `--at` 을 안 주면 장면마다 한 컷씩 뽑는다. 전환 한가운데와 자막이 바뀌는 순간도 꼭 따로 뽑아 본다.

## 자주 틀리는 것

- 글이 길어 줄이 넘친다 → 문구를 줄이는 것이 먼저다. 글자를 줄이지 않는다.
- 세로에서 중요한 것이 아래 17% 에 들어갔다 → 휴대폰 틀을 작게 하거나 위로 올린다.
- 확대했더니 자막이 말하는 부분이 잘렸다 → `focus` 를 `mark:이름` 으로 바꾼다(녹화 때 `mark` 에 `target` 을 줬어야 한다).
- 가로에 맞춘 뒤 세로를 안 봤다 → 비율마다 `still` 을 본다.
- 예제(`assets/demo/stage`)의 배치를 그대로 가져왔다 → 그건 그 브랜드의 디자인이다. `design.md` 로 돌아간다.
