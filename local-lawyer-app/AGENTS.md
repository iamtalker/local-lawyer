# 작업 지침

로컬 변호사는 법제처 공개 자료(판례·현행법령)를 검색·보관하고, 사기 수법 사전과 질문·답변 기록을 제공하는 로컬 도구입니다. 서버는 AI를 호출하지 않습니다. 판단은 이 도구를 쓰는 AI(당신)가 합니다. OC 인증값과 개인 기록을 출력·채팅·로그에 노출하지 않습니다.

## 화면 구성

상단 화면은 **검색**과 **질문·답변 기록** 두 개다. 수법 사전은 검색의 자료종류에서 찾고, 사기 여부 판단은 AI의 MCP `check_fraud`와 판례 조사로 수행한다. 결과 등급은 질문·답변 기록에 유지한다.

## 도구

MCP 서버 `local-lawyer`가 연결되어 있으면 그 도구를 씁니다: `search_cases`, `get_case`, `search_laws`, `get_law`, `check_fraud`, `get_research_history`, `save_research_answer`. MCP 서버는 검색 서버가 꺼져 있으면 스스로 켭니다.

MCP가 없으면 `http://localhost:4173`의 HTTP API를 직접 씁니다. `GET /api/status`에 응답이 없으면 이 폴더에서 `node server.js --no-browser`를 시작하고 그 사실을 사용자에게 알립니다. 직접 호출할 때는 [API 안내](docs/api-and-data.md)의 압축 매개변수(`compact=1`, `view=brief`, `find`, `articles`)를 반드시 붙입니다. 붙이지 않으면 전문이 그대로 옵니다.

## 컨텍스트 절약

판례 전문은 수만 자, 법령 전문은 수십만 자입니다. 통째로 읽으면 질문 하나로 컨텍스트가 찹니다. 아래 순서로 필요한 만큼만 읽습니다.

1. `get_research_history`로 같은 쟁점의 기록이 있는지 먼저 봅니다. 있으면 그 답변을 바탕으로 달라진 부분만 조사합니다.
2. `search_cases`는 검색어 여러 개를 `queries`에 한 번에 넣습니다. 중복이 제거된 한 줄짜리 후보 목록이 옵니다.
3. `get_case`는 기본이 요약 보기(판시사항·판결요지·주문)입니다. 후보는 요약 보기로 걸러 냅니다.
4. 쟁점에 대한 판단 대목이 필요하면 `find`에 단어를 넣어 그 주변만 읽습니다. `sections`나 `offset`으로 더 읽는 것은 그래도 부족할 때만 합니다.
5. 법령은 `get_law`에 `articles`(조문 번호)나 `find`(단어)를 지정합니다. 지정하지 않으면 목차만 옵니다.

이미 읽은 판례를 다시 조회하지 않고, 도구 응답을 답변에 통째로 옮기지 않습니다. 문서도 지금 작업에 해당하는 것만 읽습니다.

## 문서 선택

| 작업 | 읽을 문서 |
|---|---|
| 법률 질문에 답하기, 기록 저장 | [법률 리서치 지침](docs/legal-research.md) |
| "이거 사기인가요?" 같은 사기 여부 질문 | [사기 판정 지침](docs/fraud-check.md) |
| `server.js`·API·저장 구조 변경 | [API 및 데이터 안내](docs/api-and-data.md) |
| MCP 연결 설정 | [AI 연동 안내](docs/codex-integration.md) |
| 실행·화면 흐름 | [사용 안내](docs/user-guide.md) |
| 법제처 신청 자료 추가 | [API 신청 자료 목록](docs/moleg-api-catalog.md) |

법률·사기 질문에는 판례 확인 없이 답하지 않고, 답변을 마치기 전에 `save_research_answer`로 저장합니다. 저장 성공 응답을 받지 못했으면 기록됐다고 말하지 않습니다.
