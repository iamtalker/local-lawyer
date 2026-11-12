# AI 연동

`mcp-server.js`는 AI 도구(Codex, Claude Code 등)와 로컬 변호사 HTTP API 사이의 MCP 연결입니다. 법제처 OC 인증값은 로컬 서버에만 보관되고 MCP 메시지나 AI 설정에 복사되지 않습니다. 로컬 변호사는 AI API를 호출하지 않으므로 AI 쪽 키는 필요 없습니다.

## 제공 도구

| 도구 | 용도 |
|---|---|
| `search_cases` | 판례 검색. 검색어 여러 개를 한 번에 받아 중복 제거된 후보 목록 반환 |
| `get_case` | 판례 읽기. 기본은 요약 보기, `find`·`sections`·`offset`으로 필요한 대목만 추가 |
| `search_laws`, `get_law` | 현행법령 검색, 조문 지정 읽기 |
| `check_fraud` | 상황 설명을 사기 수법 사전과 대조하고 판례 후보 반환 |
| `get_research_history` | 저장된 기록 검색, `id`로 한 건 읽기 |
| `save_research_answer` | 질문·요약 제목·답변·근거(·사기 판정 등급) 저장 |

도구 응답은 컨텍스트를 아끼기 위해 JSON이 아닌 줄 단위 평문입니다. 검색 API가 꺼져 있으면 MCP 서버가 `node server.js --no-browser`로 시작한 뒤 요청을 처리합니다.

## Codex

사용자 설정(`%USERPROFILE%\.codex\config.toml`)에 등록합니다. 확인은 `codex mcp get local-lawyer`, 제거는 `codex mcp remove local-lawyer`입니다. 설정을 바꾼 뒤에는 Codex를 다시 시작하거나 새 세션을 엽니다.

```toml
[mcp_servers.local-lawyer]
command = 'C:\Program Files\nodejs\node.exe'
args = ['C:\MyData\claude program\1. 개발중\local lawyer\local-lawyer-app\mcp-server.js']
cwd = 'C:\MyData\claude program\1. 개발중\local lawyer\local-lawyer-app'
```

## Claude Code

저장소에 `.mcp.json`이 들어 있어서 `local-lawyer-app` 폴더나 그 상위 폴더를 Claude Code로 열면 `local-lawyer` 서버 사용 여부를 묻습니다. 승인하면 같은 도구를 씁니다. `CLAUDE.md`가 `AGENTS.md`를 불러오므로 지침도 같습니다.

MCP를 쓰지 않는 AI도 이 폴더를 읽고 명령을 실행할 수 있으면 [API 안내](api-and-data.md)의 HTTP API로 같은 일을 할 수 있습니다.
