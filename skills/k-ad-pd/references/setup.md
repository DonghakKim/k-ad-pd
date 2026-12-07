# 설치 (맥·윈도우)

엔진은 맥과 윈도우에서 같은 코드로 돈다. 사용자에게 운영체제를 묻지 않는다. `doctor` 가 알아서 판단한다.

## 사용자가 직접 깔아야 하는 것은 둘뿐

| | 맥 | 윈도우 |
|---|---|---|
| Python 3.9 이상 | 대부분 이미 있다. 없으면 https://www.python.org | PowerShell: `winget install Python.Python.3.12` |
| Node.js 18 이상 | `brew install node` 또는 https://nodejs.org 의 LTS | PowerShell: `winget install OpenJS.NodeJS.LTS` |

설치한 뒤에는 **터미널을 새로 열어야** 인식된다고 알려 준다.

## 나머지는 `doctor --fix` 가 전용 폴더에만 넣는다

`~/.k-ad-pd/`(윈도우는 `C:\Users\이름\.k-ad-pd\`) 안에:

- Pillow, ffmpeg(컴퓨터에 ffmpeg 가 없을 때 대신 쓰는 것)
- Playwright 와 전용 크롬
- 한글 글꼴(모두 OFL)

사용자의 다른 프로그램이나 Python 환경은 건드리지 않는다. 지우려면 그 폴더만 지우면 된다.
설치 전에 무엇을 넣는지 한 줄로 알린다: "영상 도구를 전용 폴더에 설치할게요(약 400MB, 1~3분)."

## 운영체제별로 다른 점

| | 맥 | 윈도우 |
|---|---|---|
| 실행 | `python3 KAD …` | `python KAD …` (안 되면 `py -3 KAD …`) |
| 경로 | `/Users/이름/…` | `C:\Users\이름\…` — 명령에 넣을 때 공백이 있으면 따옴표로 감싼다 |
| 한글이 깨져 보일 때 | 드물다 | PowerShell 에서 `chcp 65001` 을 한 번 실행 |
| 파일 열어 보기 | `open 파일` | `start 파일` |

## 막혔을 때

- `doctor` 가 Node.js 를 못 찾는다 → 설치 직후라면 터미널을 새로 연다.
- 회사 컴퓨터라 설치가 막힌다 → 전용 폴더 위치를 바꿀 수 있다: 환경 변수 `KAD_HOME` 에 쓸 수 있는 폴더를 지정.
- 글꼴 내려받기가 막힌다(사내망) → 없는 글꼴은 Pretendard 나 컴퓨터 기본 한글 글꼴로 대신 나온다. 영상은 만들어진다.
- 처음 한 번 `kad.py demo --out kad-demo` 를 돌리면 예제 영상이 처음부터 끝까지 만들어진다. 이것이 되면 설치는 끝난 것이다.
