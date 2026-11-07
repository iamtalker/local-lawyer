# Codex 연동

`mcp-server.js`는 Codex MCP 도구와 로컬 변호사 HTTP API 사이의 연결입니다. 법제처 OC 인증값은 기존 로컬 서버에만 보관되고 MCP 메시지나 Codex 설정에 복사되지 않습니다.

## 제공 도구

- `search_cases`, `search_laws`: 판례·현행법령 검색
- `get_case`, `get_law`: 판례·법령 원문 조회
- `get_research_history`: 저장된 리서치 기록 검색
- `save_research_answer`: 질문, 쟁점 요약 제목, 답변, 확인한 근거를 로컬에 저장

검색 API가 꺼져 있으면 MCP 서버가 `node server.js --no-browser`로 시작한 뒤 요청을 처리합니다. 법률 답변을 마치기 전에 `save_research_answer`를 호출하고 성공 응답의 기록 ID를 확인합니다. 저장 제목은 질문과 달라야 하며 비어 있거나 질문과 같은 제목은 저장되지 않습니다.

## 연결 상태

현재 Codex 사용자 설정(`%USERPROFILE%\.codex\config.toml`)에 `local-lawyer` stdio 서버가 등록되어 있습니다. 확인 명령은 `codex mcp get local-lawyer`입니다. 설정을 새로 적용한 뒤에는 Codex 앱을 다시 시작하거나 새 세션을 열어 MCP 도구 목록을 갱신합니다.

연결을 제거하려면 `codex mcp remove local-lawyer`를 실행합니다. 다시 등록할 때는 다음 항목을 `config.toml`의 `[mcp_servers.local-lawyer]`에 둡니다.

```toml
[mcp_servers.local-lawyer]
command = 'C:\Program Files\nodejs\node.exe'
args = ['C:\MyData\claude program\1. 개발중\local lawyer\local-lawyer-app\mcp-server.js']
cwd = 'C:\MyData\claude program\1. 개발중\local lawyer\local-lawyer-app'
```
