# CLAUDE.md · 라브 물류 모듈 (Claude Code 작업 규칙)

이 저장소는 「라브 전자결재」(이재명 실장 사이트, GitHub Pages + Apps Script + 구글시트)에 붙는 **물류 모듈(#/logi)** 이다.
Claude Code는 이 파일을 먼저 읽고 아래 규칙대로 작업한다.

## 구조 (실장님 사이트 규칙을 그대로 따른다)
| 위치 | 역할 |
|---|---|
| `src/server/LogiCore.gs` | 순수 계산 (매칭·세트 분해·피킹 이중 계산·재고). 시트/네트워크 호출 금지 |
| `src/server/Logi.gs` | Apps Script 서버. 물류 DB 시트 읽기/쓰기, 권한, 라우트 |
| `src/web/logi.js`, `logi.css` | 화면. `window.LA`(api, run, esc, toast, S)만 사용, 클릭 속성은 `data-g` |
| `preview/index.html` | 가짜 API로 화면 미리보기 (`python -m http.server` 후 열기) |
| `test/run-tests.js`, `test/golden/*.json` | 골든셋 테스트 (`node test/run-tests.js`) |
| `docs/INTEGRATION.md` | 실장님 사이트에 붙이는 수정 위치 (index.html·app.js·Code.gs) |

- 실장님 사이트의 기존 파일(app.js, Code.gs, Db.gs, ProdMap.gs …)은 **INTEGRATION.md에 적힌 몇 줄 외에는 고치지 않는다.**
- 데이터는 결재 DB가 아니라 별도 시트 「물류 DB」(Config `logiSheetId`). ProdMap.gs와 같은 방식.
- 매칭 기준은 상품 매핑 DB(`ProdMap.get`)만 쓴다. 물류 모듈에서 매칭표를 따로 만들지 않는다.

## 절대 규칙
1. **개인정보 금지**: 받는 분 이름·주소·연락처·이메일은 화면에서 버리고 서버로 보내지 않는다. 서버도 거절한다. Git에도 실제 주문 파일을 올리지 않는다 (테스트는 가상 데이터만).
2. **애매하면 보류**: 매칭이 없거나 2개 이상이면 추정하지 말고 hold. 부분 출고 금지(구성품 하나라도 막히면 그 주문줄 전체 보류).
3. **수량은 코드로 두 번 계산**: `pickA`와 `pickB`가 다르면 진행 불가. AI가 수량·재고·금액을 계산하지 않는다.
4. **사람 확인 단계(gate)**: 보류 0건 + 이중 계산 OK일 때만 넘어간다. 현장 확인 단계는 확인 메모 필수.
5. **이지어드민은 그대로 유지**: 주문수집·송장·배송처리는 이지어드민에서 사람이 한다. 원격 PC 화면 클릭 자동화는 만들지 않는다.
6. 비밀값(API 키·비밀번호)은 코드에 넣지 않는다. Apps Script 스크립트 속성 또는 Config에만.
7. 공개 저장소일 수 있으므로 커밋 전에 `git diff`로 실제 데이터·개인정보가 없는지 확인한다.

## 작업 순서 (기능 추가·수정 때마다)
1. `LogiCore.gs`에 로직 → `test/golden/`에 가상 케이스 추가 → `node test/run-tests.js` 통과
2. `Logi.gs` 라우트 → `logi.js` 화면 → `preview/index.html` 가짜 API도 같이 고쳐 화면 확인
3. 버전 올리기: `LogiCore.VERSION`, INTEGRATION.md의 `?v=` 숫자
4. 리뷰: Gemini에 diff를 보여 주고 반론 받기 (최대 2라운드). 합의 안 되면 FLOW 본사 물류 검수방에 올려 SCM이 결정
5. 운영 반영 전 2주 섀도 운영: 기존 방식과 같은 주문으로 결과(피킹 수량·보류)를 매일 비교

## 다음 할 일 (v0.2 후보)
- 올리브영 LOT 배분(유통기한 빠른 순) · 납품확인서 출력
- 쇼피 Packing List 출력
- 출고 완료 후 이카운트 판매입력용 엑셀 내보내기 (이카운트 API는 비용 확인 후)
- 채널별 진행을 FLOW/구글챗으로 알림 (Notify.gs 재사용)
- 6개 회차 병렬: 배치 단위로 이미 독립. 재고 차감만 LockService 안에서
