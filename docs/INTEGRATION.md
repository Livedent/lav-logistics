# 실장님 사이트(라브 전자결재)에 붙이기

대상: 원본 `Livedent/live-approval-src` (비공개, code/server·code/web·tools) → 배포 `Livedent/live-approval`(화면) + Apps Script 서버.
기존 동작은 바꾸지 않고, 아래 줄만 **추가**한다. 상품 매핑(#/map)·근태(#/att)를 붙인 방식과 같다.
작업은 live-approval-src의 README·작업현황.md·SKILL.md 절차를 따른다 (시작할 때 받기 → 수정 → 테스트 → 배포 → 올리기, 두 곳에서 동시에 고치지 않기).

## 1. 파일 복사
| 이 저장소 | 실장님 쪽 |
|---|---|
| `src/web/logi.js`, `src/web/logi.css` | live-approval-src `code/web/` (prodmap.js 옆) → 배포 저장소 루트 |
| `src/server/LogiCore.gs`, `src/server/Logi.gs` | live-approval-src `code/server/` → Apps Script 프로젝트에 새 파일 2개 |
| `test/run-tests.js` 골든셋 | `tools/test.js`에 같은 케이스 추가 (체험 모드 demo-engine.js는 tools/build-demo.js로 다시 생성) |

## 2. index.html (2줄 추가)
```html
<link rel="stylesheet" href="logi.css?v=0.1.0">      <!-- prodmap.css 아래 -->
<script src="logi.js?v=0.1.0"></script>               <!-- prodmap.js 아래, app.js 위 -->
```

## 3. app.js (4곳 추가)
```js
// (1) firstHash() 정규식에 logi 추가
/^#\/(doc|req|rules|report|org|map|att|logi)\b/

// (2) route() 안, map 분기 바로 아래
if (h[0] === 'logi') { if (!(S.boot.logi && window.LogiUI)) return location.replace('#/dashboard'); S.view = 'logi'; markNav(); closePanel(); return window.LogiUI.render(h[1]); }

// (3) 왼쪽 메뉴: 상품 매핑 링크 바로 아래
${b.logi ? `<a href="#/logi/today" data-v="logi">${icon('inbox')}물류<small class="nb">주문 계산·출고 단계·재고</small></a>` : ''}

// (4) READS 집합에 읽기 동작 추가 (처리 중 표시용)
'logiGet', 'logiBatch', 'logiStock'
```

## 4. Code.gs (3곳 추가)
```js
// WRITE_ACTIONS 에 추가
logiUpload: 1, logiStep: 1, logiHold: 1, logiLedgerAdd: 1,

// ROUTES 에 추가
logiGet: function (d, c) { return Logi.get(d, c); },
logiBatch: function (d, c) { return Logi.batch(d, c); },
logiUpload: function (d, c) { return Logi.upload(d, c); },
logiStep: function (d, c) { return Logi.step(d, c); },
logiHold: function (d, c) { return Logi.holdSet(d, c); },
logiStock: function (d, c) { return Logi.stockGet(d, c); },
logiLedgerAdd: function (d, c) { return Logi.ledgerAdd(d, c); },

// boot 안, prodMap 줄 아래
if (typeof Logi !== 'undefined') b.logi = Logi.bootInfo(c);
```

## 5. 최초 1회 설정 (최고관리자)
1. Apps Script 편집기에서 `Logi.setup()` 실행 → 「물류 DB」 시트 생성, Config `logiSheetId` 자동 저장
2. Config `logiEditors` = 올리기·단계 진행 담당자 (예: `최성민,SCM담당자 이메일`)
3. 재고 탭에서 「기초재고」로 이카운트 현재고를 한 번 옮김 (근거: 이카운트 재고현황 조회일)
4. 웹 앱 새 버전 배포 → 화면 `?v=` 숫자 올림

## 6. 되돌리기
index.html 2줄·app.js 4곳·Code.gs 3곳을 지우면 원래대로. 물류 DB 시트는 별도라 결재 데이터에 영향 없음.
