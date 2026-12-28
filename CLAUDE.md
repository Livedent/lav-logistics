# CLAUDE.md · 라브 물류 모듈 (Claude Code 작업 규칙)

이 저장소는 「라브 전자결재」(이재명 실장 사이트, GitHub Pages + Apps Script + 구글시트)에 붙는 **물류 모듈(#/logi)** 이다. Claude Code는 이 파일을 먼저 읽는다.

## 구조
| 위치 | 역할 |
|---|---|
| `src/server/LogiCore.gs` | 순수 계산. 시트·네트워크 호출 금지. 서버·화면(`src/web/logi-core.js`)·테스트가 같은 파일 |
| `src/server/Logi.gs` | 서버: 물류 DB 시트, 권한, 라우트, 트리거 |
| `src/server/LogiAI.gs` | AI 상호 검증 (매칭 보류만) |
| `src/web/logi.js`, `logi.css` | 화면. `window.LA`(api, run, esc, toast, ask, S)만 사용, 클릭 속성 `data-g` |
| `preview/` | 테스트 사이트. `gas-shim.js`가 Apps Script를 흉내 내 **실제 서버 코드를 그대로** 돌림. `preview/gas`, `preview/web`은 빌드 결과라 직접 고치지 않음 |
| `docs/INTEGRATION.md` | 실장님 사이트에 붙이는 위치 |

- 실장님 원본(app.js, Code.gs, Db.gs, ProdMap.gs …)은 INTEGRATION.md에 적힌 줄 외에는 고치지 않는다. 원본 저장소를 동시에 고치지 않는다.
- 데이터는 별도 시트 「물류 DB」(Config `logiSheetId`). 매칭 기준은 상품 매핑 DB만.

## 절대 규칙
1. **개인정보 금지**: 이름·주소·연락처·메모·송장번호 원문은 브라우저 밖으로 보내지 않는다(표시·짧은 키만). 서버도 거절. Git에는 가상 데이터만.
2. **애매하면 보류**: 매칭이 없거나 여러 개면 추정하지 않는다. 부분 출고 금지.
3. **숫자는 코드로 두 번**: 피킹(pickA/pickB), 재고(원장 합산/스냅샷+당일). AI는 수량·재고·금액을 계산하지 않는다.
4. **사람 확인**: SCM 승인은 보류 0 + 계산 일치일 때만. 현장 단계는 확인 메모 필수. AI 제안은 사람이 승인해야 매핑 요청이 생긴다. 상품명·옵션 글자가 같은 후보끼리는 AI 제안 금지(사람 판정).
5. **이지어드민 그대로**: 주문수집·매칭·합포·송장·배송처리는 SCM이 이지어드민에서. 원격 PC 화면 자동화 금지. CJ 지역코드 출력 순서는 당일 공지를 따르며 시스템이 정하지 않는다.
6. 비밀값은 스크립트 속성·Config에만. 공개 저장소이므로 커밋 전 `git diff` 확인.

## 작업 순서
1. `LogiCore.gs` 로직 → `test/golden/` 가상 케이스 → `node test/run-tests.js`
2. `Logi.gs`·`LogiAI.gs` → `logi.js` → `node tools/build-preview.js` → 테스트 사이트에서 클릭 확인 (SCM·보기 전용·관리자 3가지 역할, 모바일 폭)
3. 버전: `LogiCore.VERSION`, INTEGRATION.md `?v=`
4. 리뷰: Gemini에 diff 반론 받기(최대 2라운드), 합의 안 되면 FLOW 본사 물류 검수방에서 SCM 결정
5. 운영 전 2주 섀도 운영: 기존 방식과 같은 주문으로 피킹 수량·보류를 매일 비교
