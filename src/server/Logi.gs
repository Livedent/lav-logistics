/**
 * 라브 전자결재 · 물류 (#/logi) 서버 v0.2 · 2026-12-28
 *
 * 설계안 v3 (2026-12-24) 1·2단계 기능:
 *  - 주문 엑셀(화면 올리기 또는 드라이브 폴더 자동 읽기) → 출력 전 점검표(매칭·주소·지역코드·메모·중복) → 세트 분해 → 피킹 이중 계산
 *  - SCM 승인 게이트 → 피킹리스트 → (이지어드민 송장은 SCM) → 배송처리 파일 → 재고 즉시 차감(로트 선입선출)
 *  - 재고 원장(로트·유통기한), 입고·조정, 실사(눈가림 실사표 → 차이 → 승인 → 조정), 발주 알림
 *  - 일일 대조(주문=송장=차감), 재고 이중 계산(전날 스냅샷+오늘 원장 vs 원장 합산), 품목 설정 변경 이력
 *  - AI 상호 검증(LogiAI.gs)과 FLOW 알림(Notify.flowSend 재사용)
 * 이지어드민은 그대로 쓴다 (주문수집·매칭·합포·송장·배송처리는 SCM이 이지어드민에서). 화면 클릭 자동화 없음.
 *
 * 데이터 = 별도 구글시트 '물류 DB' (Config logiSheetId). 결재 DB(Db SCHEMA)에 넣지 않는다 (ProdMap.gs와 같은 이유).
 * 받는 분 이름·주소·연락처·메모·송장번호 원문은 저장하지 않는다 (LogiCore.rowsFromTable 이 표시·짧은 키로 바꿈).
 * 매칭 기준 = 상품 매핑 DB 시트(ProdMap.TAB). 물류에서 매칭표를 따로 만들지 않는다.
 *
 * 권한
 *  - 보기: ProdMap.ok (라오 직원·최고관리자·Config prodMapUsers)
 *  - SCM(올리기·승인·단계·보류·입고·실사·AI 판정): 최고관리자 또는 Config logiEditors
 *  - 규칙(품목 설정) 변경: 최고관리자 또는 Config logiAdmins (없으면 logiEditors)
 *
 * Config: logiSheetId, logiEditors, logiAdmins, logiReviewers(FLOW 알림 받을 사람), logiEscalate(30분 무응답 시 멘션),
 *         logiInboxFolderId(드라이브 받은 파일 폴더), logiExpiryDays(기본 90), logiAiOn, logiAiMax, logiClaudeModel, logiGeminiModel
 * 스크립트 속성(비밀): CLAUDE_API_KEY, GEMINI_API_KEY (LogiAI.gs), FLOW_API_KEY·FLOW_BOT_ID (Notify.gs 기존)
 * 고급 서비스: Drive API (드라이브 폴더의 xlsx 자동 읽기에만 필요)
 */
var Logi = (function () {
  var C = LogiCore;
  var TAB = {
    batch: { name: '배치', head: ['배치번호', '종류', '채널', '작업일', '제목', '단계', '주문줄', '출고줄', '보류', '주의', '이중계산', '총수량', '상태', '파일키', '출처', '올린 사람', '올린 시각', '메모'] },
    line: { name: '출고줄', head: ['배치번호', '주문번호', '줄', '판매처', '이카운트 품목코드', '품목명', '수량', '이지어드민 상품코드'] },
    hold: { name: '점검표', head: ['배치번호', '구분', '주문번호', '줄', '판매처', '판매처 상품코드', '판매처 상품명', '옵션', '수량', '사유', '내용', '상태', '처리 메모', '처리자', '처리 시각'] },
    pick: { name: '피킹', head: ['배치번호', '이카운트 품목코드', '품목명', '수량', '주문 수', '로트 배정(유통기한 빠른 순)'] },
    ledger: { name: '재고원장', head: ['시각', '구분', '이카운트 품목코드', '품목명', '수량', '로트', '유통기한', '근거', '배치번호', '참조키', '입력자'] },
    file: { name: '파일기록', head: ['파일키', '종류', '채널', '파일 이름', '줄 수', '배치번호', '출처', '드라이브 ID', '처리자', '시각', '결과'] },
    item: { name: '품목설정', head: ['이카운트 품목코드', '품목명', '안전재고', '리드타임(일)', '커버일', '발주단위', '메모', '고친 사람', '고친 시각'] },
    cfglog: { name: '설정이력', head: ['시각', '대상', '항목', '이전', '이후', '처리자', '사유'] },
    snap: { name: '재고스냅샷', head: ['날짜', '이카운트 품목코드', '수량'] },
    count: { name: '실사', head: ['실사번호', '이카운트 품목코드', '품목명', '로트', '시스템 수량', '실사 수량', '차이', '상태', '메모', '입력자', '입력 시각', '승인자', '승인 시각'] },
    ai: { name: 'AI검수', head: ['시각', '배치번호', '주문번호', '줄', '판매처', '판매처 상품코드', '판매처 상품명', '옵션', 'A 규칙엔진', 'B Claude', 'C Gemini', '라운드', '결과', '제안', '쟁점', '판정', '판정 메모', '판정자', '판정 시각', '재알림', '매핑 요청번호'] },
    log: { name: '진행기록', head: ['시각', '배치번호', '단계', '동작', '처리자', '메모'] }
  };
  var ss_ = null, cache_ = {};
  var str = C.str;
  var TZ = 'Asia/Seoul';

  // ---------- 권한 ----------
  function names_(cfg) { return String(Db.cfg(cfg, '') || '').split(/[,\s]+/).filter(String); }
  function inList_(u, cfg) { var l = names_(cfg); return l.indexOf(u.email) >= 0 || l.indexOf(u.name) >= 0; }
  function canView(c) { return typeof ProdMap !== 'undefined' && ProdMap.ok(c); }
  function canEdit(c) { var u = c && c.user; if (!u || Org.isGuest(u)) return false; return Org.has(u, 'admin') || inList_(u, 'logiEditors'); }
  function canAdmin(c) { var u = c && c.user; if (!u || Org.isGuest(u)) return false; if (Org.has(u, 'admin')) return true; return names_('logiAdmins').length ? inList_(u, 'logiAdmins') : inList_(u, 'logiEditors'); }
  function needView(c) { if (!canView(c)) throw err_('forbidden', '물류 화면은 라이브오랄스(라오) 직원만 볼 수 있어요'); }
  function needEdit(c) { needView(c); if (!canEdit(c)) throw err_('forbidden', '물류 입력은 지정된 담당자(SCM, Config logiEditors)만 할 수 있어요'); }
  function needAdmin(c) { needView(c); if (!canAdmin(c)) throw err_('forbidden', '규칙 변경은 Config logiAdmins 담당자만 할 수 있어요'); }
  function who_(c) { return (c && c.user && c.user.name) || (c && c.name) || '시스템'; }

  // ---------- 시트 ----------
  function book() {
    if (ss_) return ss_;
    var id = String(Db.cfg('logiSheetId', '') || '');
    if (!id) throw err_('no_sheet', '물류 DB가 아직 없어요. 관리자가 Logi.setup()을 한 번 실행해 주세요');
    ss_ = SpreadsheetApp.openById(id); return ss_;
  }
  function tab(k) {
    var sh = book().getSheetByName(TAB[k].name);
    if (!sh) { sh = book().insertSheet(TAB[k].name); sh.getRange(1, 1, 1, TAB[k].head.length).setValues([TAB[k].head]); sh.setFrozenRows(1); }
    return sh;
  }
  // 시트가 숫자·날짜로 바꾸지 않게 (00419, 8809…, 2026-12-28)
  function cell(v) { v = v == null ? '' : v; return typeof v === 'string' && (/^[=+\-@]/.test(v) || /^0\d+$/.test(v) || /^\d{9,}$/.test(v) || /^\d{4}-\d{2}-\d{2}$/.test(v)) ? "'" + v : v; }
  function read(k) {
    if (cache_[k]) return cache_[k];
    var sh = tab(k), n = sh.getLastRow() - 1, w = TAB[k].head.length;
    var v = n < 1 ? [] : sh.getRange(2, 1, n, w).getValues().map(function (r) { return r.map(function (x) { return x instanceof Date ? Utilities.formatDate(x, TZ, "yyyy-MM-dd'T'HH:mm:ss") : x; }); });
    cache_[k] = v; return v;
  }
  function appendRows(k, rows) {
    if (!rows.length) return;
    var sh = tab(k), w = TAB[k].head.length;
    var vals = rows.map(function (r) { var o = []; for (var i = 0; i < w; i++) o.push(cell(r[i])); return o; });
    sh.getRange(sh.getLastRow() + 1, 1, vals.length, w).setValues(vals);
    delete cache_[k];
  }
  function setCells(k, rowIdx, col, vals) { tab(k).getRange(rowIdx + 2, col + 1, 1, vals.length).setValues([vals.map(cell)]); delete cache_[k]; }
  function log(no, step, act, c, memo) { appendRows('log', [[nowIso_(), no, step, act, who_(c), str(memo).slice(0, 300)]]); }
  /** 저장된 시각(UTC ISO 또는 시트가 바꾼 한국시간 글자) → 'yyyy-MM-dd HH:mm' 한국시간 */
  function kst_(v) { var s = str(v); return /Z$/.test(s) ? Utilities.formatDate(new Date(s), TZ, 'yyyy-MM-dd HH:mm') : s.slice(0, 16).replace('T', ' '); }
  function today() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }
  function stepIndex(ch, id) { var s = C.STEPS[ch] || []; for (var i = 0; i < s.length; i++) if (s[i][0] === id) return i; return s.length; }

  /** 최초 1회: 물류 DB 시트 만들기 (최고관리자가 편집기에서 실행) */
  function setup() {
    if (Db.cfg('logiSheetId', '')) return Db.cfg('logiSheetId', '');
    var ss = SpreadsheetApp.create('라브 전자결재 · 물류 DB (배치·점검표·피킹·재고원장·실사·AI검수)');
    Object.keys(TAB).forEach(function (k) {
      var sh = ss.insertSheet(TAB[k].name);
      sh.getRange(1, 1, 1, TAB[k].head.length).setValues([TAB[k].head]);
      try { sh.getRange(1, 1, 1, TAB[k].head.length).setFontWeight('bold').setBackground('#eef2ff'); sh.setFrozenRows(1); } catch (e) { /* 서식 없어도 됨 */ }
    });
    var s1 = ss.getSheetByName('Sheet1') || ss.getSheetByName('시트1'); if (s1) ss.deleteSheet(s1);
    var fid = String(Db.cfg('prodMapFolderId', '') || '') || prop_('ROOT_FOLDER_ID');
    try { DriveApp.getFileById(ss.getId()).moveTo(DriveApp.getFolderById(fid)); } catch (e) { /* 폴더 이동 실패해도 사용 가능 */ }
    Db.setCfg('logiSheetId', ss.getId(), '물류 DB (Logi.gs)');
    return ss.getId();
  }
  /** 시간 트리거: 받은 파일 10분마다, AI 재알림 10분마다, 17시 일일 대조, 23시 재고 스냅샷 */
  function installTriggers() {
    var want = { logiInboxTick_: 1, logiAiTick_: 1, logiReportTick_: 1, logiSnapshotTick_: 1 };
    ScriptApp.getProjectTriggers().forEach(function (t) { if (want[t.getHandlerFunction()]) ScriptApp.deleteTrigger(t); });
    ScriptApp.newTrigger('logiInboxTick_').timeBased().everyMinutes(10).create();
    ScriptApp.newTrigger('logiAiTick_').timeBased().everyMinutes(10).create();
    ScriptApp.newTrigger('logiReportTick_').timeBased().atHour(17).nearMinute(5).everyDays(1).inTimezone(TZ).create();
    ScriptApp.newTrigger('logiSnapshotTick_').timeBased().atHour(23).nearMinute(50).everyDays(1).inTimezone(TZ).create();
    return Object.keys(want);
  }

  function bootInfo(c) { return canView(c) ? { edit: canEdit(c), admin: canAdmin(c), ai: typeof LogiAI !== 'undefined' && LogiAI.on(), ver: C.VERSION } : null; }

  // ---------- 상품 매핑 DB (ProdMap 시트를 직접 읽기: 자동 읽기 트리거에도 쓰려고) ----------
  function mapData_() {
    if (cache_.pm) return cache_.pm;
    var id = String(Db.cfg('prodMapSheetId', '') || '');
    if (!id) throw err_('no_map', '상품 매핑 DB가 없어요 (상품 매핑 메뉴에서 먼저 불러오기)');
    var ss = SpreadsheetApp.openById(id), out = {};
    ['ec', 'ez', 'mt', 'link'].forEach(function (k) {
      var t = ProdMap.TAB[k], sh = ss.getSheetByName(t.name), n = sh ? sh.getLastRow() - 1 : 0;
      out[k] = n < 1 ? [] : sh.getRange(2, 1, n, t.head.length).getDisplayValues();
    });
    cache_.pm = out; return out;
  }
  function index_() { return cache_.idx || (cache_.idx = C.buildIndex(mapData_())); }

  // ---------- 공통 계산 ----------
  function batchObj(r) {
    return { no: str(r[0]), kind: str(r[1]), ch: str(r[2]), day: str(r[3]).slice(0, 10), title: str(r[4]), step: Number(r[5]) || 0, orderLines: Number(r[6]) || 0, outLines: Number(r[7]) || 0, holds: Number(r[8]) || 0, warns: Number(r[9]) || 0, verify: str(r[10]), total: Number(r[11]) || 0, status: str(r[12]) || '진행', fileKey: str(r[13]), source: str(r[14]), by: str(r[15]), at: str(r[16]), memo: str(r[17]) };
  }
  function ledgerObjs() { return read('ledger').map(function (r) { return { at: str(r[0]), type: str(r[1]), ec: C.code(r[2]), name: str(r[3]), qty: Number(r[4]) || 0, lot: str(r[5]), exp: str(r[6]).slice(0, 10), why: str(r[7]), no: str(r[8]), ref: str(r[9]), by: str(r[10]) }; }); }
  /** 배송처리로 이미 차감한 참조키 (orderNo#line#ec) */
  function refs_() { var m = {}; ledgerObjs().forEach(function (l) { if (l.type === 'OUT' && l.ref) m[l.ref] = 1; }); return m; }
  function linesOf_(no) { return read('line').filter(function (r) { return str(r[0]) === no; }).map(function (r) { return { batch: no, orderNo: str(r[1]), line: str(r[2]), shop: str(r[3]), ec: C.code(r[4]), ecName: str(r[5]), qty: Number(r[6]) || 0 }; }); }
  function withShipped_(b, refs) {
    if (b.kind !== 'order') return b;
    var ls = linesOf_(b.no); b.shipped = ls.filter(function (l) { return refs[C.lineKey(l.orderNo, l.line) + '#' + l.ec]; }).length;
    return b;
  }
  /** 진행 중(취소 아님) 주문 배치의 주문줄 → 배치번호. 같은 주문을 두 배치에서 출고하지 않게 */
  function activeKeys_() {
    var live = {}, out = {};
    read('batch').map(batchObj).forEach(function (b) { if (b.kind === 'order' && b.status !== '취소') live[b.no] = 1; });
    read('line').forEach(function (r) { if (live[str(r[0])]) out[C.lineKey(r[1], r[2])] = str(r[0]); });
    read('hold').forEach(function (r) { if (live[str(r[0])] && str(r[1]) === '보류' && str(r[11]) !== '처리') out[C.lineKey(r[2], r[3])] = out[C.lineKey(r[2], r[3])] || str(r[0]); });
    return out;
  }
  function itemsMap_() {
    var m = {}, ec = index_().ec;
    read('item').forEach(function (r) { var e = C.code(r[0]); if (e) m[e] = { name: str(r[1]) || (ec[e] && ec[e].name) || '', safety: Number(r[2]) || 0, lead: Number(r[3]) || 0, cover: r[4] === '' ? 14 : Number(r[4]) || 0, unit: Number(r[5]) || 1, memo: str(r[6]) }; });
    return m;
  }

  // ---------- 조회 ----------
  function get(d, c) {
    needView(c);
    var day = str(d.day) || today(), refs = refs_();
    var batches = read('batch').map(batchObj).filter(function (b) {
      if (b.status === '취소') return b.day === day;
      return b.day === day || (b.kind === 'order' && b.step < (C.STEPS[b.ch] || []).length);
    }).map(function (b) { return withShipped_(b, refs); });
    var live = {}; batches.forEach(function (b) { live[b.no] = 1; });
    var openHolds = read('hold').filter(function (r) { return live[str(r[0])] && str(r[1]) === '보류' && str(r[11]) !== '처리'; }).length;
    var led = ledgerObjs(), stk = C.stock(led), lots = C.lotStock(led);
    var notShippedPick = [];
    batches.forEach(function (b) { if (b.kind === 'order' && b.status !== '취소' && b.step < stepIndex(b.ch, 'shipped')) read('pick').forEach(function (r) { if (str(r[0]) === b.no) notShippedPick.push({ ec: C.code(r[1]), ecName: str(r[2]), qty: Number(r[3]) || 0, orderNo: b.no }); }); });
    var aiOpen = read('ai').filter(function (r) { return /SUGGEST|HUMAN/.test(str(r[12])) && !str(r[15]); }).length;
    return {
      day: day, channels: C.CHANNELS, steps: C.STEPS, batches: batches, openHolds: openHolds, aiOpen: aiOpen,
      short: C.shortage(C.pickA(notShippedPick), stk),
      expiring: C.expiring(lots, today(), Number(Db.cfg('logiExpiryDays', 90)) || 90).length,
      negative: Object.keys(stk).filter(function (k) { return stk[k] < 0; }).length,
      edit: canEdit(c), sheetUrl: 'https://docs.google.com/spreadsheets/d/' + Db.cfg('logiSheetId', '') + '/edit'
    };
  }

  function batch(d, c) {
    needView(c);
    var no = str(d.no);
    var b = read('batch').map(batchObj).filter(function (x) { return x.no === no; })[0];
    if (!b) throw err_('not_found', '배치를 찾을 수 없어요: ' + no);
    withShipped_(b, refs_());
    return {
      batch: b, steps: C.STEPS[b.ch] || [],
      holds: read('hold').filter(function (r) { return str(r[0]) === no; }).map(function (r) { return { type: str(r[1]), orderNo: str(r[2]), line: str(r[3]), shop: str(r[4]), sc: str(r[5]), sname: str(r[6]), opt: str(r[7]), qty: str(r[8]), reason: str(r[9]), detail: str(r[10]), st: str(r[11]), memo: str(r[12]), by: str(r[13]), at: str(r[14]) }; }),
      pick: read('pick').filter(function (r) { return str(r[0]) === no; }).map(function (r) { return { ec: C.code(r[1]), name: str(r[2]), qty: Number(r[3]) || 0, orders: Number(r[4]) || 0, lots: str(r[5]) }; }),
      ai: read('ai').filter(function (r) { return str(r[1]) === no; }).map(aiObj_),
      out: b.kind === 'ship' ? ledgerObjs().filter(function (l) { return l.no === no && l.type === 'OUT'; }).map(function (l) { return { ref: l.ref, ec: l.ec, name: l.name, qty: l.qty, lot: l.lot, exp: l.exp }; }) : [],
      log: read('log').filter(function (r) { return str(r[1]) === no; }).map(function (r) { return { at: str(r[0]), step: str(r[2]), act: str(r[3]), by: str(r[4]), memo: str(r[5]) }; }).reverse()
    };
  }
  function aiObj_(r) { return { at: str(r[0]), no: str(r[1]), orderNo: str(r[2]), line: str(r[3]), shop: str(r[4]), sc: str(r[5]), sname: str(r[6]), opt: str(r[7]), A: str(r[8]), B: str(r[9]), C: str(r[10]), rounds: Number(r[11]) || 0, result: str(r[12]), choice: str(r[13]), why: str(r[14]), judge: str(r[15]), memo: str(r[16]), by: str(r[17]), jat: str(r[18]), reqId: str(r[20]) }; }

  // ---------- 올리기 (화면) ----------
  /** d = { kind:'order'|'ship', ch, title, rows, cols, fileKey, fileName } — rows는 LogiCore.rowsFromTable 결과 */
  function upload(d, c) {
    needEdit(c);
    return ingest_({ kind: str(d.kind) || 'order', ch: str(d.ch), title: str(d.title), rows: d.rows, cols: d.cols || [], fileKey: str(d.fileKey), fileName: str(d.fileName), source: '화면' }, c);
  }

  /** 화면·드라이브 공통 처리 */
  function ingest_(p, c) {
    var kind = p.kind === 'ship' ? 'ship' : 'order', ch = kind === 'ship' ? (C.STEPS[p.ch] ? p.ch : 'ship') : p.ch;
    if (kind === 'order' && !C.STEPS[ch]) throw err_('invalid', '채널을 골라 주세요');
    var rows = Array.isArray(p.rows) ? p.rows : [];
    if (!rows.length) throw err_('invalid', '파일에 주문 줄이 없어요');
    if (rows.length > 5000) throw err_('invalid', '한 번에 5,000줄까지 올릴 수 있어요');
    (p.cols || []).forEach(function (h) { if (C.isPrivate(h)) throw err_('private', '개인정보 열(' + h + ')은 보낼 수 없어요. 화면을 새로고침한 뒤 다시 올려 주세요'); });
    if (!/^[0-9a-f]{13}$/.test(p.fileKey)) throw err_('invalid', '파일 확인값이 없어요. 화면을 새로고침해 주세요');
    var dupFile = read('file').filter(function (r) { return str(r[0]) === p.fileKey && str(r[10]) === '처리'; })[0];
    if (dupFile) throw err_('dup_file', '같은 파일을 이미 처리했어요 (' + str(dupFile[5]) + ', ' + kst_(dupFile[9]) + ')');

    var clean = C.cleanRows(rows), idx = index_();
    var ex = C.explode(clean, idx, { existing: kind === 'order' ? activeKeys_() : {} });
    var v = C.pickVerify(ex.lines);
    var no0 = ({ jasamol: 'JA', shopee: 'SP', oliveyoung: 'OY', b2b: 'BB', ship: 'DV' })[kind === 'ship' ? 'ship' : ch] + '-' + Utilities.formatDate(new Date(), TZ, 'yyMMdd-HHmmss'), no = no0, dupN = 2;
    while (read('batch').some(function (r) { return str(r[0]) === no; })) no = no0 + '-' + dupN++; // 같은 초에 두 명이 올려도 번호가 겹치지 않게
    var t = nowIso_(), by = who_(c), led = ledgerObjs(), lots = C.lotStock(led);
    var chName = (C.CHANNELS.filter(function (x) { return x[0] === ch; })[0] || [0, '배송처리'])[1];
    var title = p.title.slice(0, 60) || (kind === 'ship' ? '배송처리' : chName) + ' ' + today().slice(5).replace('-', '/');

    var holdRows = ex.holds.map(function (h) { return [no, '보류', h.orderNo, h.line, h.shop, h.sc, h.sname, h.opt, h.qty, h.reason, h.detail, '대기', '', '', '']; })
      .concat(ex.warns.map(function (w) { return [no, '주의', w.orders.join(','), '', '', '', '', '', '', w.type, w.detail, '확인 필요', '', '', '']; }));
    var result = { no: no, kind: kind, orderLines: clean.length, outLines: ex.lines.length, holds: ex.holds.length, warns: ex.warns.length, verify: v.ok ? 'OK' : 'NG', total: v.total };

    if (kind === 'order') {
      appendRows('batch', [[no, 'order', ch, today(), title, C.startStep(ch), clean.length, ex.lines.length, ex.holds.length, ex.warns.length, v.ok ? 'OK' : 'NG', v.total, '진행', p.fileKey, p.source, by, t, '']]);
      appendRows('line', ex.lines.map(function (l) { return [no, l.orderNo, l.line, l.shop, l.ec, l.ecName, l.qty, l.from]; }));
      appendRows('pick', v.pick.map(function (pk) {
        var f = C.fefo(lots[pk.ec], pk.qty, today());
        var plan = f.alloc.map(function (a) { return a.lot + (a.exp ? '(' + a.exp + ')' : '') + ' ' + a.qty; }).join(', ') + (f.short > 0 ? ' · 부족 ' + f.short : '');
        return [no, pk.ec, pk.name, pk.qty, pk.orders, plan];
      }));
    } else {
      // 배송처리: 같은 주문줄·품목은 한 번만 차감, 로트는 유통기한 빠른 순
      var dd = C.shipDeduct(ex.lines, refs_(), led, today());
      appendRows('batch', [[no, 'ship', ch, today(), title, C.STEPS.ship.length, clean.length, ex.lines.length, ex.holds.length, ex.warns.length, v.ok ? 'OK' : 'NG', v.total, '진행', p.fileKey, p.source, by, t, '차감 ' + dd.out.length + '줄 · 이미 차감 ' + dd.skipped]]);
      appendRows('ledger', dd.out.map(function (o) { return [t, 'OUT', o.ec, o.ecName, o.qty, o.lot, o.exp, '배송처리', no, o.ref, by]; }));
      result.deducted = dd.out.length; result.skipped = dd.skipped; result.short = dd.short;
      // 시스템 단계 자동 완료: 출고줄이 모두 차감된 주문 배치는 '배송처리 → 재고 차감'을 끝낸다
      var refsNow = refs_(), bs = read('batch'), auto = [];
      for (var bi = 0; bi < bs.length; bi++) {
        var ob = batchObj(bs[bi]);
        if (ob.kind !== 'order' || ob.status === '취소' || ob.step !== stepIndex(ob.ch, 'shipped')) continue;
        withShipped_(ob, refsNow);
        if (ob.outLines > 0 && ob.shipped >= ob.outLines) { setCells('batch', bi, 5, [ob.step + 1]); log(ob.no, 'shipped', '자동 완료', c, '배송처리 ' + no + ' 로 출고줄 ' + ob.outLines + '줄 모두 차감'); auto.push(ob.no); }
      }
      result.autoDone = auto;
    }
    appendRows('hold', holdRows);
    appendRows('file', [[p.fileKey, kind, ch, p.fileName, clean.length, no, p.source, p.driveId || '', by, t, '처리']]);
    log(no, 'upload', '올리기', c, (p.fileName || '') + ' ' + clean.length + '줄 (' + p.source + ')');
    log(no, 'check', v.ok ? '점검표·계산 완료' : '이중 계산 불일치', c, '출고줄 ' + ex.lines.length + ' · 보류 ' + ex.holds.length + ' · 주의 ' + ex.warns.length + (v.ok ? '' : ' · 차이 ' + JSON.stringify(v.diff).slice(0, 200)) + (result.deducted != null ? ' · 차감 ' + result.deducted + '줄' : ''));
    if (!v.ok) notify_('[물류] 수량 이중 계산 불일치', no + ' ' + title + '\n두 계산 결과가 달라 진행을 막았어요. 개발 담당 확인 필요.', no);
    if (result.short && result.short.length) notify_('[물류] 배송처리 차감 중 재고 부족', no + '\n' + result.short.map(function (s) { return s.ec + ' 부족 ' + s.qty; }).join('\n') + '\n입고 누락 여부를 확인해 주세요.', no);
    return result;
  }

  // ---------- 배치 취소 ----------
  function cancel(d, c) {
    needEdit(c);
    var no = str(d.no), memo = str(d.memo), rows = read('batch'), i = -1;
    if (!memo) throw err_('invalid', '취소 사유를 적어 주세요');
    for (var k = 0; k < rows.length; k++) if (str(rows[k][0]) === no) i = k;
    if (i < 0) throw err_('not_found', '배치를 찾을 수 없어요');
    var b = withShipped_(batchObj(rows[i]), refs_());
    if (b.kind !== 'order') throw err_('invalid', '배송처리 배치는 취소 대신 재고 조정으로 고쳐 주세요');
    if (b.shipped > 0) throw err_('invalid', '이미 배송처리로 차감된 줄이 있어 취소할 수 없어요');
    setCells('batch', i, 12, ['취소']);
    log(no, 'cancel', '배치 취소', c, memo);
    return { no: no, status: '취소' };
  }

  // ---------- 단계 넘기기 ----------
  function step(d, c) {
    needEdit(c);
    var no = str(d.no), rows = read('batch'), i = -1;
    for (var k = 0; k < rows.length; k++) if (str(rows[k][0]) === no) { i = k; break; }
    if (i < 0) throw err_('not_found', '배치를 찾을 수 없어요');
    var b = withShipped_(batchObj(rows[i]), refs_()), want = Number(d.step);
    if (want !== b.step) throw err_('conflict', '다른 사람이 먼저 진행했어요. 새로고침해 주세요');
    var chk = C.canAdvance(b.ch, b.step, b);
    if (!chk.ok) throw err_('gate', chk.why);
    var st = C.STEPS[b.ch][b.step];
    if (st[2] === 'field' && !str(d.memo)) throw err_('invalid', '현장 확인 내용(누구에게 어떻게 확인했는지)을 적어 주세요');
    setCells('batch', i, 5, [b.step + 1]);
    log(no, st[0], '완료', c, d.memo);
    return { no: no, step: b.step + 1 };
  }

  // ---------- 점검표 처리 ----------
  /** d = { no, orderNo, line, memo, type } 보류: '처리'(이번 출고 제외·이지어드민 정리) / 주의: '확인' */
  function holdSet(d, c) {
    needEdit(c);
    var no = str(d.no), memo = str(d.memo), type = str(d.type) || '보류';
    if (!memo) throw err_('invalid', '어떻게 처리했는지 메모를 적어 주세요');
    var rows = read('hold'), n = 0;
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (str(r[0]) === no && str(r[1]) === type && str(r[2]) === str(d.orderNo) && str(r[3]) === str(d.line) && !/처리|확인함/.test(str(r[11]))) {
        setCells('hold', i, 11, [type === '보류' ? '처리' : '확인함', memo, who_(c), nowIso_()]); n++;
      }
    }
    if (!n) throw err_('not_found', '열린 항목을 찾을 수 없어요');
    var left = read('hold').filter(function (r) { return str(r[0]) === no && str(r[1]) === '보류' && str(r[11]) !== '처리'; }).length;
    var warnLeft = read('hold').filter(function (r) { return str(r[0]) === no && str(r[1]) === '주의' && str(r[11]) !== '확인함'; }).length;
    var bs = read('batch'); for (var k = 0; k < bs.length; k++) if (str(bs[k][0]) === no) setCells('batch', k, 8, [left, warnLeft]);
    log(no, 'hold', type + ' 처리', c, d.orderNo + '#' + d.line + ' ' + memo);
    return { left: left, warnLeft: warnLeft };
  }

  // ---------- 재고 ----------
  function stockGet(d, c) {
    needView(c);
    var led = ledgerObjs(), stk = C.stock(led), lots = C.lotStock(led), ec = index_().ec, items = itemsMap_();
    var outs = led.filter(function (l) { return l.type === 'OUT'; }).map(function (l) { return { day: l.at.slice(0, 10), ec: l.ec, qty: l.qty }; });
    Object.keys(items).forEach(function (k) { if (!items[k].name && ec[k]) items[k].name = ec[k].name; });
    return {
      rows: Object.keys(stk).sort().map(function (k) { return { ec: k, name: (ec[k] && ec[k].name) || '', qty: stk[k], lots: (lots[k] || []).filter(function (l) { return l.qty !== 0; }) }; }),
      expiring: C.expiring(lots, today(), Number(Db.cfg('logiExpiryDays', 90)) || 90),
      reorder: C.reorder(stk, outs, items, today()).map(function (r) { r.name = r.name || (ec[r.ec] && ec[r.ec].name) || ''; return r; }),
      recent: led.slice(-80).reverse(),
      edit: canEdit(c)
    };
  }
  /** d = { type: IN|ADJ|OPEN, ec, qty, lot, exp, why } — 출고(OUT)는 배송처리 파일로만 */
  function ledgerAdd(d, c) {
    needEdit(c);
    var type = str(d.type).toUpperCase(), ec = C.code(d.ec), q = C.num(d.qty), why = str(d.why), lot = str(d.lot), exp = str(d.exp);
    if (['IN', 'ADJ', 'OPEN'].indexOf(type) < 0) throw err_('invalid', '입고·조정·기초재고만 직접 넣을 수 있어요 (출고는 배송처리 파일로 자동)');
    if (!ec || isNaN(q) || q === 0 || (type !== 'ADJ' && q < 0)) throw err_('invalid', '품목코드와 수량을 확인해 주세요');
    if (!why) throw err_('invalid', '근거(입고 문서번호·실사 번호·메모)를 적어 주세요');
    if (exp && !/^\d{4}-\d{2}-\d{2}$/.test(exp)) throw err_('invalid', '유통기한은 2027-03-01 형식으로');
    var idx = index_();
    if (!idx.ec[ec]) throw err_('invalid', '이카운트 품목 목록에 없는 코드예요: ' + ec);
    appendRows('ledger', [[nowIso_(), type === 'OPEN' ? 'IN' : type, ec, idx.ec[ec].name, q, lot, exp, (type === 'OPEN' ? '[기초재고] ' : '') + why, '', '', who_(c)]]);
    return { ok: true };
  }

  // ---------- 품목 설정 (규칙 = 설정값 + 변경 이력) ----------
  function items(d, c) {
    needView(c);
    var m = itemsMap_(), ec = index_().ec;
    var list = Object.keys(ec).filter(function (k) { return ec[k].use; }).sort().map(function (k) { var x = m[k] || {}; return { ec: k, name: ec[k].name, safety: x.safety || 0, lead: x.lead || 0, cover: x.cover == null ? 14 : x.cover, unit: x.unit || 1, memo: x.memo || '' }; });
    return { items: list, history: read('cfglog').slice(-50).reverse().map(function (r) { return { at: str(r[0]), target: str(r[1]), field: str(r[2]), from: str(r[3]), to: str(r[4]), by: str(r[5]), why: str(r[6]) }; }), admin: canAdmin(c) };
  }
  /** d = { ec, safety, lead, cover, unit, memo, why } */
  function itemSet(d, c) {
    needAdmin(c);
    var ec = C.code(d.ec), why = str(d.why), idx = index_();
    if (!idx.ec[ec]) throw err_('invalid', '없는 품목코드예요');
    if (!why) throw err_('invalid', '바꾸는 이유를 적어 주세요 (변경 이력에 남아요)');
    var F = [['safety', 2, '안전재고'], ['lead', 3, '리드타임(일)'], ['cover', 4, '커버일'], ['unit', 5, '발주단위'], ['memo', 6, '메모']];
    var rows = read('item'), i = -1;
    for (var k = 0; k < rows.length; k++) if (C.code(rows[k][0]) === ec) i = k;
    var old = i >= 0 ? rows[i] : [ec, idx.ec[ec].name, '', '', '', '', '', '', ''];
    var row = old.slice(), changes = [];
    F.forEach(function (f) {
      if (!(f[0] in d)) return;
      var v = f[0] === 'memo' ? str(d[f[0]]) : C.num(d[f[0]]);
      if (f[0] !== 'memo' && (isNaN(v) || v < 0)) throw err_('invalid', f[2] + '은(는) 0 이상 숫자로');
      if (String(old[f[1]]) !== String(v)) { changes.push([nowIso_(), ec + ' ' + idx.ec[ec].name, f[2], String(old[f[1]]), String(v), who_(c), why]); row[f[1]] = v; }
    });
    if (!changes.length) return { changed: 0 };
    row[1] = idx.ec[ec].name; row[7] = who_(c); row[8] = nowIso_();
    if (i >= 0) setCells('item', i, 0, row); else appendRows('item', [row]);
    appendRows('cfglog', changes);
    return { changed: changes.length };
  }

  // ---------- 실사 ----------
  /** 실사 시작: 지금 원장 기준 로트별 수량을 고정. 실사표에는 시스템 수량을 인쇄하지 않는다(눈가림) */
  function countNew(d, c) {
    needEdit(c);
    var lots = C.lotStock(ledgerObjs()), ec = index_().ec, id0 = 'CNT-' + Utilities.formatDate(new Date(), TZ, 'yyMMdd-HHmm'), id = id0, t = nowIso_(), dn = 2;
    while (read('count').some(function (r) { return str(r[0]) === id; })) id = id0 + '-' + dn++;
    var only = str(d.ecs) ? str(d.ecs).split(/[,\s]+/).filter(String) : null, rows = [];
    Object.keys(lots).sort().forEach(function (k) {
      if (only && only.indexOf(k) < 0) return;
      lots[k].forEach(function (l) { if (l.qty !== 0) rows.push([id, k, (ec[k] && ec[k].name) || '', l.lot, l.qty, '', '', '세는 중', '', '', '', '', '']); });
    });
    if (!rows.length) throw err_('invalid', '실사할 재고가 없어요');
    appendRows('count', rows);
    log(id, 'count', '실사 시작', c, rows.length + '줄');
    return { id: id, n: rows.length, at: t };
  }
  function countGet(d, c) {
    needView(c);
    var id = str(d.id), ids = {};
    read('count').forEach(function (r) { ids[str(r[0])] = str(r[7]); });
    var rows = read('count').filter(function (r) { return str(r[0]) === id; }).map(function (r) { return { ec: C.code(r[1]), name: str(r[2]), lot: str(r[3]), system: Number(r[4]) || 0, counted: r[5] === '' ? null : Number(r[5]), diff: r[6] === '' ? null : Number(r[6]), st: str(r[7]), memo: str(r[8]) }; });
    return { id: id, rows: rows, list: Object.keys(ids).sort().reverse().slice(0, 20).map(function (k) { return { id: k, st: ids[k] }; }) };
  }
  /** d = { id, counted: { 'ec|lot': 수량 }, memo } */
  function countSave(d, c) {
    needEdit(c);
    var id = str(d.id), rows = read('count'), counted = d.counted || {}, n = 0;
    var sys = [], at = [];
    rows.forEach(function (r, i) { if (str(r[0]) === id) { if (str(r[7]) === '승인') throw err_('invalid', '이미 승인된 실사예요'); sys.push({ ec: C.code(r[1]), lot: str(r[3]), qty: Number(r[4]) || 0 }); at.push(i); } });
    var diff = C.countDiff(sys, counted);
    diff.forEach(function (x, j) { if (x.counted == null) return; setCells('count', at[j], 5, [x.counted, x.diff, '입력됨', str(d.memo), who_(c), nowIso_()]); n++; });
    return { saved: n, diffs: diff.filter(function (x) { return x.diff; }).length };
  }
  /** 차이를 재고 조정(ADJ)으로 반영 */
  function countApprove(d, c) {
    needEdit(c);
    var id = str(d.id), memo = str(d.memo), rows = read('count'), adj = [], idxs = [];
    if (!memo) throw err_('invalid', '승인 메모(차이 원인 등)를 적어 주세요');
    rows.forEach(function (r, i) { if (str(r[0]) === id) { if (str(r[5]) === '') throw err_('invalid', '아직 안 센 줄이 있어요: ' + r[1] + ' ' + r[3]); idxs.push(i); if (Number(r[6])) adj.push([nowIso_(), 'ADJ', C.code(r[1]), str(r[2]), Number(r[6]), str(r[3]) === '(로트없음)' ? '' : str(r[3]), '', '[실사] ' + id + ' ' + memo, id, '', who_(c)]); } });
    if (!idxs.length) throw err_('not_found', '실사를 찾을 수 없어요');
    appendRows('ledger', adj);
    idxs.forEach(function (i) { setCells('count', i, 7, ['승인']); setCells('count', i, 11, [who_(c), nowIso_()]); });
    log(id, 'count', '실사 승인', c, '조정 ' + adj.length + '줄 · ' + memo);
    return { adjusted: adj.length };
  }

  // ---------- 일일 대조 리포트 ----------
  function report(d, c) {
    if (c) needView(c);
    var day = str(d && d.day) || today();
    var bs = read('batch').map(batchObj).filter(function (b) { return b.day === day && b.status !== '취소'; });
    var planned = [];
    bs.forEach(function (b) { if (b.kind === 'order' && b.step > stepIndex(b.ch, 'approve')) planned = planned.concat(linesOf_(b.no)); });
    var led = ledgerObjs();
    var shippedToday = led.filter(function (l) { return l.type === 'OUT' && l.ref && l.at.slice(0, 10) === day; });
    var plannedRefs = {}; planned.forEach(function (p) { plannedRefs[C.lineKey(p.orderNo, p.line) + '#' + p.ec] = 1; });
    // 계획분은 날짜와 상관없이 차감 여부를 보고, 계획 외 출고는 오늘 차감분만 본다
    var shippedAll = led.filter(function (l) { return l.type === 'OUT' && l.ref && (plannedRefs[l.ref] || l.at.slice(0, 10) === day); }).map(function (l) { return { ref: l.ref, ec: l.ec, qty: l.qty }; });
    var rec = C.reconcile(planned, shippedAll);
    var prevDay = C.addDays(day, -1), snap = {};
    read('snap').forEach(function (r) { if (str(r[0]).slice(0, 10) === prevDay) snap[C.code(r[1])] = Number(r[2]) || 0; });
    var hasSnap = Object.keys(snap).length > 0;
    var upTo = led.filter(function (l) { return l.at.slice(0, 10) <= day; });
    var sv = hasSnap ? C.stockVerify(snap, led.filter(function (l) { return l.at.slice(0, 10) === day; }), C.stock(upTo)) : { ok: null, diff: [] };
    var stk = C.stock(led);
    var dupInv = read('hold').filter(function (r) { return str(r[9]) === 'DUP_INVOICE' && bs.some(function (b) { return b.no === str(r[0]); }); }).map(function (r) { return { no: str(r[0]), orders: str(r[2]) }; });
    var out = {
      day: day, batches: bs.length, plannedLines: planned.length, shippedLines: shippedToday.length,
      reconcile: rec, stockCheck: { ok: sv.ok, diff: sv.diff, snapDay: hasSnap ? prevDay : '' },
      negative: Object.keys(stk).filter(function (k) { return stk[k] < 0; }).map(function (k) { return { ec: k, qty: stk[k] }; }),
      dupInvoice: dupInv,
      openHolds: read('hold').filter(function (r) { return str(r[1]) === '보류' && str(r[11]) !== '처리' && bs.some(function (b) { return b.no === str(r[0]); }); }).length
    };
    out.ok = rec.ok && sv.ok !== false && !out.negative.length && !dupInv.length;
    return out;
  }
  function reportTick() {
    var r = report({ day: today() }, null);
    if (r.ok) return r;
    var lines = ['일일 대조 ' + r.day + ' · 계획 ' + r.plannedLines + '줄 / 오늘 차감 ' + r.shippedLines + '줄'];
    if (r.reconcile.notShipped.length) lines.push('승인됐지만 배송처리 안 된 줄 ' + r.reconcile.notShipped.length);
    if (r.reconcile.unplanned.length) lines.push('점검 없이 배송처리된 줄 ' + r.reconcile.unplanned.length);
    if (r.reconcile.qtyDiff.length) lines.push('수량이 다른 줄 ' + r.reconcile.qtyDiff.length);
    if (r.stockCheck.ok === false) lines.push('재고 이중 계산 불일치 ' + r.stockCheck.diff.length + '품목');
    if (r.negative.length) lines.push('마이너스 재고 ' + r.negative.length + '품목');
    if (r.dupInvoice.length) lines.push('송장번호 중복 의심 ' + r.dupInvoice.length + '건');
    notify_('[물류] 일일 대조 불일치', lines.join('\n'), 'report');
    return r;
  }
  function snapshotTick() {
    var day = today(), stk = C.stock(ledgerObjs());
    if (read('snap').some(function (r) { return str(r[0]).slice(0, 10) === day; })) return 0;
    var rows = Object.keys(stk).sort().map(function (k) { return [day, k, stk[k]]; });
    appendRows('snap', rows); return rows.length;
  }

  // ---------- 드라이브 폴더 자동 읽기 ----------
  /** 파일 이름 규칙: 자사몰_… / 스마트스토어_… / 쇼피_… / 올리브영_… / B2B_…·샘플_…·공구_… / 배송처리_… */
  function kindOf_(name) {
    var n = String(name);
    if (/^배송처리/.test(n)) return { kind: 'ship', ch: 'ship' };
    if (/^(자사몰|스마트스토어)/.test(n)) return { kind: 'order', ch: 'jasamol' };
    if (/^쇼피|^shopee/i.test(n)) return { kind: 'order', ch: 'shopee' };
    if (/^올리브영/.test(n)) return { kind: 'order', ch: 'oliveyoung' };
    if (/^(B2B|샘플|공구)/i.test(n)) return { kind: 'order', ch: 'b2b' };
    return null;
  }
  function tableOf_(file) {
    var mt = file.getMimeType(), name = file.getName();
    if (/csv|text\/plain/.test(mt) || /\.csv$/i.test(name)) {
      var s = file.getBlob().getDataAsString('UTF-8');
      if (s.indexOf('\uFFFD') >= 0) s = file.getBlob().getDataAsString('EUC-KR');
      return Utilities.parseCsv(s);
    }
    if (mt === MimeType.GOOGLE_SHEETS) return SpreadsheetApp.openById(file.getId()).getSheets()[0].getDataRange().getDisplayValues();
    // xlsx·xls: 잠깐 구글 시트로 바꿔 읽고 바로 휴지통 (Drive 고급 서비스 필요)
    var tmp = Drive.Files.copy({ name: '[임시] ' + name, mimeType: MimeType.GOOGLE_SHEETS }, file.getId());
    try { return SpreadsheetApp.openById(tmp.id).getSheets()[0].getDataRange().getDisplayValues(); }
    finally { try { DriveApp.getFileById(tmp.id).setTrashed(true); } catch (e) { /* 무시 */ } }
  }
  function sub_(folder, name) { var it = folder.getFoldersByName(name); return it.hasNext() ? it.next() : folder.createFolder(name); }
  function inboxTick() {
    var fid = String(Db.cfg('logiInboxFolderId', '') || ''); if (!fid) return 0;
    var lock = LockService.getScriptLock(); if (!lock.tryLock(5000)) return 0;
    var n = 0, t0 = Date.now();
    try {
      var folder = DriveApp.getFolderById(fid), done = sub_(folder, '처리완료'), bad = sub_(folder, '확인 필요');
      var seen = {}; read('file').forEach(function (r) { if (str(r[7])) seen[str(r[7])] = 1; });
      var it = folder.getFiles(), sys = { email: 'logi-inbox', name: '드라이브 자동 읽기', user: null };
      while (it.hasNext() && Date.now() - t0 < 240000) {
        var f = it.next(); if (seen[f.getId()]) continue;
        var k = kindOf_(f.getName());
        try {
          if (!k) throw err_('invalid', '파일 이름 앞에 채널을 붙여 주세요 (자사몰_ / 쇼피_ / 올리브영_ / B2B_ / 배송처리_)');
          var tb = tableOf_(f), t = C.rowsFromTable(tb, { kind: k.kind, requireRegion: k.ch === 'jasamol' });
          var r = ingest_({ kind: k.kind, ch: k.ch, title: f.getName().replace(/\.[^.]+$/, '').slice(0, 60), rows: t.rows, cols: Object.keys(t.map).map(function (x) { return t.head[t.map[x]]; }), fileKey: t.fileKey, fileName: f.getName(), source: '드라이브', driveId: f.getId() }, sys);
          f.moveTo(done); n++;
          if (r.holds || r.warns) notify_('[물류] 점검표 확인 요청', f.getName() + '\n보류 ' + r.holds + ' · 주의 ' + r.warns + ' · 출고줄 ' + r.outLines, r.no);
          if (k.kind === 'order' && typeof LogiAI !== 'undefined' && LogiAI.on()) { try { LogiAI.run({ no: r.no }, null); } catch (e) { console.error(e); } }
        } catch (e) {
          appendRows('file', [['', k ? k.kind : '', k ? k.ch : '', f.getName(), '', '', '드라이브', f.getId(), '드라이브 자동 읽기', nowIso_(), '오류: ' + String(e.message || e).slice(0, 150)]]);
          try { f.moveTo(bad); } catch (x) { /* 무시 */ }
          notify_('[물류] 받은 파일 처리 못 함', f.getName() + '\n' + String(e.message || e).slice(0, 300), 'inbox');
        }
      }
    } finally { lock.releaseLock(); }
    return n;
  }

  // ---------- FLOW 알림 (실장님 Notify.flowSend 재사용, 안 되면 메일) ----------
  function reviewers_(extraCfg) {
    var list = names_('logiReviewers').concat(extraCfg ? names_(extraCfg) : []), out = [], seen = {};
    list.forEach(function (n) {
      var u = Db.one('Users', 'email', n) || Db.rows('Users').filter(function (x) { return x.name === n && x.status === 'active'; })[0];
      if (u && !seen[u.email]) { seen[u.email] = 1; out.push(u); }
    });
    return out;
  }
  /** 받는 사람 = Config logiReviewers (본사 물류 검수: SCM·개발 담당). 김포방에는 보내지 않는다. 고객 정보 없이 배치·주문번호만 */
  function notify_(title, text, ref, extraCfg) {
    var url = String(prop_('APP_URL') || '') + (ref ? '#/logi/' + (/^[A-Z]{2}-/.test(ref) ? 'b/' + encodeURIComponent(ref) : ref) : '#/logi/today');
    reviewers_(extraCfg).forEach(function (u) {
      var r = { ok: false };
      try { if (typeof Notify !== 'undefined') r = Notify.flowSend(u, title, text, url); } catch (e) { r = { ok: false }; }
      if (!r.ok) { try { MailApp.sendEmail(u.email, title, text + '\n\n' + url); } catch (e) { console.error(e); } }
    });
  }

  return {
    setup: setup, installTriggers: installTriggers, bootInfo: bootInfo,
    get: get, batch: batch, upload: upload, cancel: cancel, step: step, holdSet: holdSet,
    stockGet: stockGet, ledgerAdd: ledgerAdd, items: items, itemSet: itemSet,
    countNew: countNew, countGet: countGet, countSave: countSave, countApprove: countApprove,
    report: report, reportTick: reportTick, snapshotTick: snapshotTick, inboxTick: inboxTick,
    // LogiAI.gs가 쓰는 내부 도구
    _: { read: read, appendRows: appendRows, setCells: setCells, index: index_, aiObj: aiObj_, notify: notify_, needEdit: needEdit, needView: needView, who: who_, log: log, canEdit: canEdit },
    TAB: TAB
  };
})();

// 시간 트리거 진입점 (Logi.installTriggers 가 등록)
function logiInboxTick_() { return Logi.inboxTick(); }
function logiReportTick_() { return Logi.reportTick(); }
function logiSnapshotTick_() { return Logi.snapshotTick(); }
function logiAiTick_() { return typeof LogiAI !== 'undefined' ? LogiAI.remind() : 0; }
