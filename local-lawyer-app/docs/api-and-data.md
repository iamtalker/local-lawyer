# API 및 데이터 안내

## 검색 API

검색 서버 기본 주소는 `http://localhost:4173`입니다. 상태는 `GET /api/status`에서 확인합니다.

| 경로 | 주요 매개변수 |
|---|---|
| `GET /api/cases` | `q`, `scope=1\|2`(제목/본문), `from`, `to`, `caseType`, `page`, `limit` |
| `GET /api/laws` | `q`, `scope=1\|2`(법령명/본문), `lawType`, `page`, `limit` |
| `GET /api/cases/<ID>` | `sections` 선택 사항 |
| `GET /api/laws/<ID>` | 법령 본문 |

목록의 기본 `limit`은 100이고 허용 범위는 1~100입니다. 논리 판례 검색의 검색어별 후보 조회는 최대 100건이며, `limit`은 최종 응답 건수를 제한합니다. 논리 검색은 다음 연속 페이지를 제공하지 않습니다.

상세 판례의 `sections`는 쉼표로 구분하며 다음 키를 지원합니다.

| 키 | 구간 |
|---|---|
| `order` | 주문 |
| `holding` | 판시사항 |
| `summary` | 판결요지 |
| `facts` | 범죄사실 |
| `sentencing` | 양형의 이유 |
| `reasoning` | 이유 |
| `law` | 법령의 적용 |

예: `GET /api/cases/123456?sections=order,sentencing`. 응답의 `returnedSections`는 실제 반환된 구간, `availableSections`는 본문에서 인식한 표제입니다. 구간 지정이 없으면 전문을 반환합니다. 어떤 표제도 찾지 못한 경우 `returnedSections`와 `content`가 비어 있을 수 있습니다. API 응답을 제한해도 원문 전체는 로컬 저장 문서에 보존합니다.

## 질문·답변 기록 API

- `GET /api/research-history`: 최근 기록 요약. `q`, `all`, `any`, `exclude`, `limit` 지원. 기본 상한은 500건입니다.
- `GET /api/research-history/<ID>`: 한 기록의 전체 내용
- `POST /api/research-history`: 질문과 다른 쟁점 요약 `title`, 질문·답변, 법령·판례·뉴스 근거를 저장합니다. 제목이 비었거나 질문과 같으면 400 오류를 반환합니다. 뉴스 항목은 `title`, `publisher`, `date`, `excerpt`, `sourceUrl`을 사용합니다. 비슷한 질문은 새 항목 대신 기존 기록을 보강할 수 있습니다.
- `DELETE /api/research-history/<ID>`: 해당 기록 삭제

기록 데이터는 개인 데이터입니다. 서버는 저장 폴더를 정적 파일로 제공하지 않습니다.

## 저장 위치

- 판례: `data/cases/<사건종류>/<판례ID>.json`
- 현행법령: `data/laws/current/<법령ID>.json`
- 연혁법령 영역(현재 검색 미연결): `data/laws/history/`
- 비정상 판례 API 응답: `data/quarantine/invalid-case-responses/`
- 질문·답변 기록: `data/research-history/`
- API 인증값: `.env` (저장소 제외)

열람한 문서는 정규화 메타데이터와 원천 API 응답 `raw`를 함께 저장합니다. 기존 `data/viewed` 판례는 서버 시작 시 사건 종류별 경로로 이동합니다. 저장소에는 사용자별 `data/` 문서가 포함되지 않습니다.

## 응답량 비교

검색 서버를 실행한 상태에서 아래 스크립트는 같은 조건의 기본 100건과 20건 목록 응답을 비교하고, 판례 ID를 주면 전문과 주문·양형 이유 응답도 비교합니다. 응답 본문을 출력하지 않고 바이트와 건수만 표시합니다.

```powershell
node scripts/measure-output.js cases "q=임대차&scope=2" 123456
node scripts/measure-output.js laws "q=민법&scope=1"
```

`LOCAL_LAWYER_URL` 환경 변수로 API 주소를 바꿀 수 있습니다. Codex의 실제 토큰 수는 확인할 수 없으므로 응답 바이트는 대리 지표입니다.

## 법제처 API 자료 신청

현재 선택한 자료는 인터넷 접근, 판례 목록·본문 JSON, 대한민국 현행법령 목록·본문 JSON입니다. 추가 자료가 필요한 기능은 [신청 가능 자료 카탈로그](moleg-api-catalog.md)에서 필요한 항목과 형식을 확인하고, 필요한 목록/본문 형식만 사용자에게 선택해 달라고 요청합니다. 전체 항목을 일괄 신청하지 않습니다.
