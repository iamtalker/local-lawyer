# 로컬 변호사

법제처 공개 API로 판례와 현행법령을 검색하고, 열람한 원문과 Codex 리서치 기록을 로컬에 저장하는 개인용 도구입니다. 별도의 AI API 키는 필요하지 않습니다. 프로그램은 법률 분석이나 자문을 직접 제공하지 않습니다.

## 시작하기

- Windows와 Node.js 18 이상이 필요합니다.
- [법제처 국가법령정보 공동활용](https://open.law.go.kr/LSO/usrJoin.do)에서 OC 인증값과 판례·현행법령 목록/본문 JSON 사용 승인을 받습니다.
- 상위 폴더의 `local-lawyer.exe`를 실행하고 사이트의 **API 설정**에서 OC 값을 저장합니다. 실행 파일을 다시 만들려면 `launcher\build.ps1`을 실행합니다.

관리 페이지는 `http://localhost:4174`, 검색 API는 `http://localhost:4173`입니다. 대체 실행은 `start-server.bat` 또는 `node server.js`입니다. 실행·설정 상세는 [사용 안내](docs/user-guide.md)를 참고하세요.

Codex가 검색 API를 사용하려는데 검색 서버가 꺼져 있으면, Codex가 서버를 시작하고 그 사실을 사용자에게 알립니다. 관리 페이지와 검색 서버는 별도 프로세스입니다.

## 기능

- 판례와 현행법령 검색, 고급 논리 조건, 원문 열람 및 로컬 저장
- Codex 질문·답변과 근거를 기록하고 다시 검색
- 화면 검색은 최대 100건, Codex 검색은 `limit=10` 또는 `limit=20`을 권장
- 판례 답변은 검색어·조건, 전체 검색 건수, 실제 검토 건수를 구분해 설명합니다. 형량 질문은 법정형·양형기준 권고범위·공개 판례 평균(계산 가능한 표본이 있을 때)을 구분합니다.

판례 상세는 `sections=order,sentencing`처럼 필요한 구간만 응답하도록 요청할 수 있습니다. Codex 리서치 절차와 출력 절약 규칙은 [리서치 지침](docs/legal-research.md), API·저장 구조는 [API 및 데이터 안내](docs/api-and-data.md)에 있습니다.

## 개인 데이터

OC 인증값은 `.env`, 수집 문서와 질문·답변은 `data/`에 저장됩니다. 이 파일과 폴더는 Git 및 릴리스 압축에서 제외합니다. 문서와 기록은 이 컴퓨터에 보관되며 웹 정적 경로로 공개되지 않습니다.

## 참고 자료

- [Codex 작업 지침](AGENTS.md)
- [사용 안내](docs/user-guide.md)
- [API 및 데이터 안내](docs/api-and-data.md)
- [법률 리서치 지침](docs/legal-research.md)
- [법제처 API 신청 자료 목록](docs/moleg-api-catalog.md)
- [데이터 저장 구조](data/README.md)
- [법원 종합법률정보](https://glaw.scourt.go.kr/)
