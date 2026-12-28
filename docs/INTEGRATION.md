# 실장님 사이트(라브 전자결재)에 붙이기 · v0.2

대상: 원본 `Livedent/live-approval-src` (비공개, code/server·code/web·tools) → 배포 `Livedent/live-approval`(화면) + Apps Script 서버.
기존 동작은 바꾸지 않고 **파일 복사 + 아래 줄 추가**만 한다. 상품 매핑(#/map)·근태(#/att)를 붙인 방식과 같다.
작업은 live-approval-src의 README·작업현황.md 절차를 따른다 (시작할 때 받기 → 수정 → 테스트 → 배포 → 올리기, 두 곳에서 동시에 고치지 않기).

> 붙이기 전 확인: 테스트 사이트(`preview/`)에서 같은 코드가 돌아간다. 테스트 사이트의 `gas-shim.js`·`app-shim.js`·`preview.css`는 **붙이지 않는다** (실장님 Code.gs·Db.gs·Org.gs·ProdMap.gs·Notify.gs·app.js가 대신함).

## 1. 파일 복사 (그대로)
| 이 저장소 | 실장님 쪽 |
|---|---|
| `src/web/logi.js`, `src/web/logi.css`, `src/web/logi-core.js` | `code/web/` (prodmap.js 옆) → 배포 저장소 루트 |
| `src/server/LogiCore.gs`, `Logi.gs`, `LogiAI.gs` | `code/server/` → Apps Script 프로젝트 새 파일 3개 |
| `test/golden/*.json` + `test/run-tests.js` 단위 검사 | `tools/test.js`에 같은 케이스 추가 |

`logi-core.js`는 `LogiCore.gs`와 **같은 파일**이다 (`node tools/build-preview.js`가 복사, 테스트가 같은지 검사).

## 2. index.html (3줄 추가)
```html
<link rel="stylesheet" href="logi.css?v=0.2.0">      <!-- prodmap.css 아래 -->
<script src="logi-core.js?v=0.2.0"></script>          <!-- prodmap.js 아래 -->
<script src="logi.js?v=0.2.0"></script>               <!-- logi-core.js 아래, app.js 위 -->
```

## 3. app.js (4곳 추가)
```js
// (1) firstHash() 정규식에 logi 추가
/^#\/(doc|req|rules|report|org|map|att|logi)\b/

// (2) route() 안, map 분기 바로 아래
if (h[0] === 'logi') { if (!(S.boot.logi && window.LogiUI)) return location.replace('#/dashboard'); S.view = 'logi'; markNav(); closePanel(); return window.LogiUI.render(h[1]); }

// (3) 왼쪽 메뉴: 입고 현황 링크 바로 아래
${b.logi ? `<a href="#/logi/today" data-v="logi">${icon('inbox')}물류<small class="nb">출고·재고</small></a>` : ''}

// (4) READS 집합에 읽기 동작 추가 (처리 중 표시용)
'logiGet', 'logiBatch', 'logiStock', 'logiItems', 'logiCountGet', 'logiReport', 'logiAiList'
```
화면은 `window.LA`의 `api, run, esc, toast, ask, S`만 쓴다 (app.js v1.33.0에 이미 있음).

## 4. Code.gs (3곳 추가)
```js
// WRITE_ACTIONS 에 추가
logiUpload: 1, logiCancel: 1, logiStep: 1, logiHold: 1, logiLedgerAdd: 1, logiItemSet: 1,
logiCountNew: 1, logiCountSave: 1, logiCountApprove: 1, logiAiRun: 1, logiAiJudge: 1,

// ROUTES 에 추가
logiGet: function (d, c) { return Logi.get(d, c); },
logiBatch: function (d, c) { return Logi.batch(d, c); },
logiStock: function (d, c) { return Logi.stockGet(d, c); },
logiItems: function (d, c) { return Logi.items(d, c); },
logiCountGet: function (d, c) { return Logi.countGet(d, c); },
logiReport: function (d, c) { return Logi.report(d, c); },
logiAiList: function (d, c) { return LogiAI.list(d, c); },
logiUpload: function (d, c) { return Logi.upload(d, c); },
logiCancel: function (d, c) { return Logi.cancel(d, c); },
logiStep: function (d, c) { return Logi.step(d, c); },
logiHold: function (d, c) { return Logi.holdSet(d, c); },
logiLedgerAdd: function (d, c) { return Logi.ledgerAdd(d, c); },
logiItemSet: function (d, c) { return Logi.itemSet(d, c); },
logiCountNew: function (d, c) { return Logi.countNew(d, c); },
logiCountSave: function (d, c) { return Logi.countSave(d, c); },
logiCountApprove: function (d, c) { return Logi.countApprove(d, c); },
logiAiRun: function (d, c) { return LogiAI.run(d, c); },
logiAiJudge: function (d, c) { return LogiAI.judge(d, c); },

// boot 안, prodMap 줄 아래
if (typeof Logi !== 'undefined') b.logi = Logi.bootInfo(c);
```

## 5. 붙일 때 실장님 원본과 맞춰 볼 것 (테스트 사이트는 흉내라 실제 이름 확인 필요)
| 물류 코드가 부르는 것 | 확인 |
|---|---|
| `ProdMap.ok(c)`, `ProdMap.TAB.{ec,ez,mt,link}`, Config `prodMapSheetId` | 상품 매핑 시트 열 순서 (LogiCore.buildIndex 주석) |
| `ProdMap.reqSave({ shop, shopCode, shopName, shopOpt, items:[{ez,qty}], memo }, c)` → `{ reqId }` | 신규 매칭 요청 필드 이름 |
| `Notify.flowSend(user, title, text, url)` → `{ ok }` | FLOW 알림 (실패 시 메일) |
| `Db.cfg / Db.setCfg / Db.one('Users','email',x) / Db.rows('Users')`, `Org.has(u,'admin')`, `Org.isGuest(u)` | 권한 |
| `err_(code, msg)`, `nowIso_()`, `prop_(key)` | Code.gs 공통 함수 |

## 6. 최초 1회 설정 (최고관리자)
1. Apps Script 편집기에서 `Logi.setup()` 실행 → 「물류 DB」 시트 생성, Config `logiSheetId` 자동 저장
2. `Logi.installTriggers()` 실행 → 드라이브 받은 파일 10분·AI 재알림 10분·17시 일일 대조·23:50 재고 스냅샷
3. Config: `logiEditors`(SCM), `logiAdmins`(품목 설정), `logiReviewers`(FLOW 알림 받을 사람), `logiEscalate`(30분 무응답 멘션), `logiInboxFolderId`(드라이브 폴더, 선택)
4. AI 검수(선택): Config `logiAiOn=on`, 스크립트 속성 `CLAUDE_API_KEY`·`GEMINI_API_KEY`, 모델명 `logiClaudeModel`·`logiGeminiModel` (회사 계약 모델명 확인 필요)
5. 드라이브 xlsx 자동 읽기(선택): 고급 서비스 Drive API 켜기
6. 재고 탭 「기초재고」로 이카운트 현재고를 로트·유통기한과 함께 한 번 옮김 (근거: 이카운트 재고현황 조회일)
7. 웹 앱 새 버전 배포 → 화면 `?v=` 숫자 올림

## 7. 되돌리기
index.html 3줄·app.js 4곳·Code.gs 3곳을 지우면 원래대로. 물류 DB 시트는 별도라 결재 데이터에 영향 없음.
