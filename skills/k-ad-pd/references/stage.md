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
<kad-screen src="../rec/s1-desktop" src-9x16="../rec/s1-mobile" speed="2"></kad-screen>
```

| 속성 | 뜻 |
|---|---|
| `src` | 녹화 폴더. `src-9x16` `src-1x1` `src-4x5` 로 비율별로 다른 녹화를 쓴다 |
| `speed` | 재생 속도. 기본 2(커서 있는 녹화). 입력·스크롤 구간은 `fast`(기본 3.5)로 더 빨리 |
| `trim` | `"1.5,mark:done"` 처럼 쓸 구간. 시각은 초, `mark:이름`, `click:2`(두 번째 클릭), `click:last+0.1` |
| `frame` | **화면의 일부만 보여 줄 때.** `frame="mark:이름"` 이면 그 요소가 온전히 들어오는 범위만 담는다. 틀의 비율은 그 요소를 따른다 |
| `pad` | `frame` 둘레에 둘 여백(녹화 화면 px) |
| `zoom` | `auto`(기본) · `off` · 키프레임 JSON. 아래 "확대" 참고 |
| `zoom-scale` | 자동 확대의 최대 배율(기본 1.9) |
| `aspect` | `frame` 과 같이 쓰면 그 비율이 되도록 **더 넓게** 담는다(자르지 않는다). 혼자 쓰면 그 비율로 잘라 담는다 — 되도록 쓰지 않는다 |
| `cursor` | `off` 면 커서를 숨긴다 |
| `tail` | 끝에서 멈춰 있는 시간(기본 0.4초) |
| `sync` | `sync="#main"` — 같은 녹화를 다른 범위로 한 번 더 보여 줄 때(확대 창) |

- `<kad-screen>` 자체는 그냥 블록이다. **창·휴대폰·그림자 같은 틀은 네가 감싸는 요소와 CSS 로 디자인한다.** 너비만 정하면 높이는 담는 범위의 비율을 따른다.
- 커서·클릭 물결의 모양은 CSS 로 바꾼다: `.kad-cursor`, `.kad-ripple`, 변수 `--kad-ripple`(색) `--kad-cursor-size`.

### 화면을 자르지 않는다 (가장 자주 틀리는 곳)

보는 사람은 글자나 카드가 틀 가장자리에서 중간에 끊긴 것을 "잘못 만든 영상"으로 읽는다. 그래서 **배율과 좌표가 아니라 요소로 말한다.** 녹화할 때 엔진이 화면 속 글·버튼·카드의 자리를 함께 적어 두고, 아래 세 가지가 그것을 써서 요소를 온전히 담는다.

**1. 확대 — `zoom`**

- `auto`(기본): 누르거나 입력하는 요소가 속한 덩어리(입력 상자, 카드 묶음)가 온전히 들어오도록 확대하고, 주변 글이 덜 잘리는 자리를 고른다. 온전히 담을 수 없으면 확대하지 않는다. 스크롤하는 동안에는 전체를 보여 준다.
- 직접 정할 때는 `fit` 으로 요소를 가리킨다.

```html
<kad-screen src="../rec/s1" zoom='[{"at":"mark:arrived-0.4","fit":"mark:arrived"},{"at":"mark:table","fit":"mark:table"},{"at":"mark:done","fit":"all"}]'></kad-screen>
```

| `fit` 값 | 담는 범위 |
|---|---|
| `"mark:이름"` | 그 표시의 요소가 속한 덩어리(카드·상자). 요소만 좁게 담으려면 `"mark:이름:box"` |
| `["mark:a","mark:b"]` | 여러 요소를 모두 감싸는 범위 |
| `"target"` | 그 시각 뒤에 처음 누르는 요소의 덩어리 |
| `[x, y, w, h]` | 녹화 화면 좌표(들여온 영상처럼 요소 정보가 없을 때) |
| `"all"` | 전체(확대 풀기) |

`pad`(여백 px) · `max`(최대 배율, 기본 2.2) · `dur`(움직이는 시간) 를 함께 줄 수 있다. `{"scale":1.4,"focus":"cursor"}` 같은 배율·점 방식은 예전 녹화용으로만 남아 있다. 무엇이 잘릴지 보장하지 못하니 새로 만들 때는 쓰지 않는다.

**2. 일부만 담기 — `frame`**

창 전체가 필요 없고 한 덩어리만 보여 주면 되는 장면(가격표, 후기 카드, 비교표)은 그 덩어리만 담는다. 화면 전체를 작게 띄우는 것보다 훨씬 크게, 잘리는 것 없이 보인다.

```html
<div class="card"><kad-screen src="../rec/s3" frame="mark:pricing" cursor="off" zoom="off"></kad-screen></div>
```

**세로 영상에 가로 화면을 넣을 때도 이 방법이다.** 가로 녹화를 세로 틀에 잘라 넣지 않는다. 덩어리 둘을 각각 `frame` 으로 담아 위아래로 쌓는다(두 번째는 `sync` 로 첫 번째와 시간을 맞춘다).

**3. 확대 창 — `sync` + `frame`**

작은 버튼·숫자를 읽게 하려고 화면 전체를 크게 확대하면 나머지가 다 잘린다. 화면은 그대로 두고, 그 요소만 따로 크게 띄운다.

```html
<div class="win"><kad-screen id="main" src="../rec/s2"></kad-screen></div>
<div class="lens" data-at="mark:bar"><kad-screen src="../rec/s2" sync="#main" frame="mark:bar:box" pad="9" zoom="off" cursor="off"></kad-screen></div>
```

**알아 둘 것**

- 요소의 자리는 그 표시를 찍은 순간의 것이다. 표시를 찍은 뒤 화면이 스크롤되면 자리가 어긋난다. 스크롤이 끝난 뒤에 표시를 찍는다.
- 어떤 이름을 쓸 수 있는지는 `sheet rec/<id>` 그림에서 본다. 표시마다 초록 테두리(덩어리)와 빨간 테두리(요소만)가 그려진다.
- `lint` 가 잘림을 검사한다: 잘라 담아 안 보이는 부분, 확대했을 때 중간에서 끊기는 요소, 무대 밖으로 나간 틀, 세로 영상에서 앱 버튼에 덮이는 자리, 너무 작아 읽을 수 없는 화면. **"고쳐야 해요"로 나온 잘림은 고친 뒤에 합성한다.**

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
- 영상 파일(휴대폰 화면 녹화, 릴스 원본 등): `<video>` 는 쓸 수 없다. `kad.py import 파일 --out rec/이름` 으로 들여온 뒤 `<kad-screen src="../rec/이름" speed="1" cursor="off" zoom="off">` 로 쓴다. 요소 정보가 없으므로 확대·일부 담기는 좌표로 준다(`frame="120,300,800,400"`, `"fit":[x,y,w,h]`).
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
python3 KAD lint    <프로젝트>                                          # 문구·빠진 것·잘리는 화면 검사
python3 KAD render  <프로젝트> --draft                                  # 빠른 초안(초당 15장)
python3 KAD render  <프로젝트>                                          # 본 합성. 20초 영상에 약 1분
python3 KAD render  <프로젝트> --ss 2                                   # 최종 납품용 고화질(4배 느리다)
```

`still` 에 `--at` 을 안 주면 장면마다 한 컷씩 뽑는다. 전환 한가운데와 자막이 바뀌는 순간도 꼭 따로 뽑아 본다.

## 자주 틀리는 것

- 글이 길어 줄이 넘친다 → 문구를 줄이는 것이 먼저다. 글자를 줄이지 않는다.
- 세로에서 중요한 것이 아래 17% 에 들어갔다 → 휴대폰 틀을 작게 하거나 위로 올린다.
- 화면 속 글·카드가 틀 가장자리에서 끊겼다 → 배율·좌표로 확대하지 말고 `fit`/`frame` 에 요소 이름을 준다(녹화 때 `mark` 에 `target` 을 줬어야 한다). 작은 요소는 확대 창으로.
- 세로 영상에 가로 화면을 잘라 넣었다 → 모바일로 따로 찍거나, 덩어리별로 `frame` 해서 쌓는다.
- 가로에 맞춘 뒤 세로를 안 봤다 → 비율마다 `still` 을 본다.
- 예제(`assets/demo/stage`)의 배치를 그대로 가져왔다 → 그건 그 브랜드의 디자인이다. `design.md` 로 돌아간다.
