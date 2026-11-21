# API 및 데이터 안내

## 검색 API

검색 서버 기본 주소는 `http://localhost:4173`입니다. 상태는 `GET /api/status`에서 확인합니다.

| 경로 | 주요 매개변수 |
|---|---|
| `GET /api/cases` | `q`(여러 번 지정 가능), `scope=1\|2\|3`(제목만/본문/제목 또는 본문), `from`, `to`, `caseType`, `page`, `limit`, `compact=1` |
| `GET /api/laws` | `q`, `scope=1\|2\|3`(법령명만/본문/제목 또는 본문), `lawType`, `page`, `limit`, `compact=1` |
| `GET /api/cases/<ID>` | `view=brief`, `find`, `sections`, `offset`, `maxChars` |
| `GET /api/laws/<ID>` | `view=compact`, `articles`, `find`, `maxChars` |
| `GET /api/fraud/patterns` | 사기 수법 사전. `q` 논리 검색, `scope=1\|2\|3`(이름만/본문/제목 또는 본문, 기본 2) |
| `POST /api/fraud/evidence` | `{text, queries, limit, excerptChars}` |

목록의 기본 `limit`은 100이고 허용 범위는 1~100입니다. 논리 판례 검색(AND/OR/NOT)의 검색어별 후보 조회는 최대 100건이며 다음 페이지를 제공하지 않습니다.

## 압축 응답

화면은 전문을 받지만 AI는 필요한 부분만 받아야 합니다. 아래 매개변수가 하나라도 있으면 HTML 태그를 뺀 평문으로 필요한 부분만 돌려주고, 없으면 예전과 같은 전체 응답을 돌려줍니다. MCP 도구는 항상 압축 응답을 씁니다.

**목록 (`compact=1`).** 항목을 `id`, `title`, `number`, `date`, `court`, `type`만 남깁니다. 판례 목록에 `q`를 여러 번 주면(최대 6개) 검색어별 `total`·`returned`와 중복을 제거한 목록을 한 번에 돌려주고, 각 항목의 `hits`에 걸린 검색어 번호가 들어갑니다.

**판례 상세.** 응답에는 항상 본문 길이(`contentLength`)와 있는 구간(`availableSections`)이 들어갑니다.

| 매개변수 | 동작 |
|---|---|
| `view=brief` | 판시사항·판결요지·참조조문·주문. 요지가 없는 하급심은 이유 앞부분. 기본 2,500자 |
| `find=단어1,단어2` | 그 단어 주변 문단만. 여러 단어가 함께 나오는 대목을 먼저 고릅니다. 각 대목 앞의 `[@위치]`는 본문 글자 위치. 기본 3,000자 |
| `sections=order,…` + 위 매개변수 중 하나 | 지정 구간만 평문으로. 키: `order`(주문), `holding`(판시사항), `summary`(판결요지), `facts`(범죄사실), `sentencing`(양형의 이유), `reasoning`(이유), `law`(법령의 적용) |
| `offset=N` | 본문을 N번째 글자부터 이어 읽기. `nextOffset`으로 다음 위치를 알려 줍니다 |
| `maxChars` | 반환 글자 수 상한 (200~60,000) |

`sections`만 단독으로 주면 예전 방식(HTML이 섞인 구간 응답)으로 동작합니다.

**법령 상세.** `articles=347,347의2`는 해당 조문만, `find=단어`는 그 단어가 든 조문만 돌려줍니다. 둘 다 없이 `view=compact`만 주면 조문 목차를 돌려줍니다.

같은 질문 시나리오(판례 검색 3회, 판례 6건, 법령 1건)로 잰 MCP 응답량은 압축 전 약 632KB, 압축 후 약 53KB입니다. `node scripts/measure-mcp.js`로 다시 잴 수 있습니다.

`scope=3`은 제목(`scope=1`)과 본문(`scope=2`) 검색을 함께 실행하고 ID로 중복을 제거해 제목 일치 결과를 먼저 표시합니다. 응답의 `scopeCounts`는 제목 건수, 본문 건수, 합계(중복 제외)를 제공합니다. 논리 판례 검색도 검색어마다 두 범위를 조회해 같은 방식으로 합칩니다. `scope=2` 판례 검색은 사건명과 판시사항·판결요지 일치 결과를 본문에만 흩어진 결과보다 먼저 표시합니다. 사건 종류 필터가 있으면 응답의 `totalInfo`는 API 전체 건수와 현재 페이지 필터 후 건수를 따로 제공합니다.

## 사기 점검 API

`POST /api/fraud/evidence`는 상황 설명(`text`)을 수법 사전과 대조하고, 일치한 유형의 기본 검색어(또는 `queries`)로 판례를 찾아 사건명이 사기 관련인 것을 우선해 상위 `limit`건(기본 5)을 돌려줍니다. `excerptChars`(기본 600, 0이면 생략)는 판례마다 붙는 요약 길이입니다. 응답의 `quickCheck`는 키워드 일치로 계산한 참고값이며 판정이 아닙니다. 서버는 판정을 하지 않습니다.

## 질문·답변 기록 API

- `GET /api/research-history`: 최근 기록 요약. `q`, `all`, `any`, `exclude`, `limit`(기본 500) 지원. `compact=1`이면 `id`, `date`, `title`, `fraudLevel`, 질문 앞부분만 돌려줍니다.
- `GET /api/research-history/<ID>`: 한 기록의 전체 내용
- `POST /api/research-history`: 질문과 다른 쟁점 요약 `title`, `question`, `answer`, 근거(`statutes`, `cases`, `news`)를 저장합니다. 제목이 비었거나 질문과 같으면 400 오류입니다. 사기 판정이면 `fraudLevel`(`high`, `suspect`, `caution`, `low`, `unknown`)을 함께 보냅니다. 비슷한 질문은 새 항목 대신 기존 기록을 보강합니다.
- `DELETE /api/research-history/<ID>`: 해당 기록 삭제

기록은 개인 데이터입니다. 서버는 저장 폴더를 정적 파일로 제공하지 않습니다.

## 저장 위치

- 판례: `data/cases/<사건종류>/<판례ID>.json`
- 현행법령: `data/laws/current/<법령ID>.json`
- 연혁법령 영역(현재 검색 미연결): `data/laws/history/`
- 비정상 판례 API 응답: `data/quarantine/invalid-case-responses/`
- 질문·답변 기록: `data/research-history/`
- API 인증값: `.env` (저장소 제외)
- 사기 수법 사전: `fraud-patterns.json` (저장소 포함)

열람한 문서는 정규화 메타데이터와 원천 API 응답 `raw`를 함께 저장합니다. 압축 응답으로 일부만 받아도 원문 전체는 로컬에 저장됩니다.

## 응답량 측정

```powershell
node scripts/measure-mcp.js
node scripts/measure-output.js cases "q=임대차&scope=2" 123456
```

`measure-mcp.js`는 MCP 서버를 띄워 정해진 시나리오의 도구별 응답 바이트를 출력합니다. `measure-output.js`는 HTTP 목록·상세 응답의 크기를 비교합니다. 실제 토큰 수는 알 수 없으므로 바이트를 대리 지표로 씁니다.

## 법제처 API 자료 신청

현재 선택한 자료는 판례 목록·본문 JSON, 대한민국 현행법령 목록·본문 JSON입니다. 추가 자료가 필요하면 [신청 가능 자료 카탈로그](moleg-api-catalog.md)에서 필요한 항목만 골라 사용자에게 신청을 요청합니다.
