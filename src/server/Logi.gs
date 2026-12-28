/**
 * 라브 전자결재 · 물류 (#/logi) 서버 v0.1 · 2026-12-28
 *
 * 왜: 원격 PC 화면을 루틴이 클릭하던 방식 대신, SCM이 이지어드민·쇼피·올리브영 엑셀을 올리면
 *     서버가 매칭·세트 분해·수량 이중 계산·재고 대조를 하고, 단계별 진행을 사람이 확인하며 넘긴다.
 *     이지어드민은 그대로 쓴다 (주문수집·송장·배송처리). 여기는 계산·점검·기록의 원본.
 *
 * 데이터 = 별도 구글시트 '물류 DB' (Config logiSheetId). 결재 DB(Db SCHEMA)에 넣지 않는다 (ProdMap.gs와 같은 이유).
 *   받는 분 이름·주소·연락처는 화면(logi.js)에서 빼고 보낸다. 서버도 한 번 더 확인해 거절한다.
 * 매칭 기준 = 상품 매핑 DB (ProdMap.get). 매칭을 여기서 따로 만들지 않는다.
 * 계산 = LogiCore.gs (node 골든셋 테스트와 같은 코드).
 *
 * 권한
 *  - 보기: ProdMap.ok (라오 직원·최고관리자·Config prodMapUsers)
 *  - 올리기·단계 넘기기·보류 처리·재고 기록: 최고관리자 또는 Config logiEditors (이름·이메일 쉼표)
 *
 * 라우트 (Code.gs ROUTES에 추가): logiGet, logiBatch, logiUpload, logiStep, logiHold, logiStock, logiLedgerAdd
 * WRITE_ACTIONS: logiUpload, logiStep, logiHold, logiLedgerAdd
 */
var Logi = (function () {
  var C = LogiCore;
  var TAB = {
    batch: { name: '배치', head: ['배치번호', '채널', '작업일', '제목', '단계', '주문줄', '출고줄', '보류', '이중계산', '총수량', '올린 사람', '올린 시각', '메모'] },
    line: { name: '출고줄', head: ['배치번호', '주문번호', '줄', '판매처', '이카운트 품목코드', '품목명', '수량', '이지어드민 상품코드'] },
    hold: { name: '보류', head: ['배치번호', '주문번호', '줄', '판매처', '판매처 상품명', '옵션', '수량', '사유', '내용', '상태', '처리 메모', '처리자', '처리 시각'] },
    pick: { name: '피킹', head: ['배치번호', '이카운트 품목코드', '품목명', '수량', '주문 수'] },
    ledger: { name: '재고원장', head: ['시각', '구분', '이카운트 품목코드', '품목명', '수량', '근거', '배치번호', '입력자'] },
    log: { name: '진행기록', head: ['시각', '배치번호', '단계', '동작', '처리자', '메모'] }
  };
  var ss_ = null;
  var str = C.str;

  // ---------- 권한 ----------
  function canView(c) { return typeof ProdMap !== 'undefined' && ProdMap.ok(c); }
  function canEdit(c) {
    var u = c && c.user; if (!u || Org.isGuest(u)) return false;
    if (Org.has(u, 'admin')) return true;
    var list = String(Db.cfg('logiEditors', '') || '').split(/[,\s]+/).filter(String);
    return list.indexOf(u.email) >= 0 || list.indexOf(u.name) >= 0;
  }
  function needView(c) { if (!canView(c)) throw err_('forbidden', '물류 화면은 라이브오랄스(라오) 직원만 볼 수 있어요'); }
  function needEdit(c) { needView(c); if (!canEdit(c)) throw err_('forbidden', '물류 입력은 지정된 담당자(Config logiEditors)만 할 수 있어요'); }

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
  function cell(v) { v = v == null ? '' : v; return typeof v === 'string' && (/^[=+\-@]/.test(v) || /^0\d+$/.test(v) || /^\d{9,}$/.test(v)) ? "'" + v : v; }
  function read(k) {
    var sh = tab(k), n = sh.getLastRow() - 1, w = TAB[k].head.length;
    if (n < 1) return [];
    return sh.getRange(2, 1, n, w).getValues().map(function (r) { return r.map(function (v) { return v instanceof Date ? v.toISOString() : v; }); });
  }
  function appendRows(k, rows) {
    if (!rows.length) return;
    var sh = tab(k), w = TAB[k].head.length;
    var vals = rows.map(function (r) { var o = []; for (var i = 0; i < w; i++) o.push(cell(r[i])); return o; });
    sh.getRange(sh.getLastRow() + 1, 1, vals.length, w).setValues(vals);
  }
  /** 첫 칸이 key인 줄의 열 col(0부터)을 val로 */
  function setCell(k, matchFn, col, val) {
    var rows = read(k);
    for (var i = 0; i < rows.length; i++) if (matchFn(rows[i])) { tab(k).getRange(i + 2, col + 1).setValue(cell(val)); return true; }
    return false;
  }
  function log(batchNo, step, act, c, memo) { appendRows('log', [[nowIso_(), batchNo, step, act, c.user.name, str(memo).slice(0, 300)]]); }

  /** 최초 1회: 물류 DB 시트 만들기 (최고관리자가 편집기에서 실행) */
  function setup() {
    if (Db.cfg('logiSheetId', '')) return Db.cfg('logiSheetId', '');
    var ss = SpreadsheetApp.create('라브 전자결재 · 물류 DB (배치·출고줄·보류·피킹·재고원장)');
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

  function bootInfo(c) { return canView(c) ? { edit: canEdit(c), ver: C.VERSION } : null; }

  // ---------- 조회 ----------
  function batchObj(r) {
    return { no: str(r[0]), ch: str(r[1]), day: str(r[2]).slice(0, 10), title: str(r[3]), step: Number(r[4]) || 0, orderLines: Number(r[5]) || 0, outLines: Number(r[6]) || 0, holds: Number(r[7]) || 0, verify: str(r[8]), total: Number(r[9]) || 0, by: str(r[10]), at: str(r[11]), memo: str(r[12]) };
  }
  function today() { return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd'); }

  /** 첫 화면: 오늘(또는 d.day) 배치 + 열린 보류 + 재고 부족 */
  function get(d, c) {
    needView(c);
    var day = str(d.day) || today();
    var batches = read('batch').map(batchObj).filter(function (b) { return b.day === day || (b.step < (C.STEPS[b.ch] || []).length - 1 && b.day < day); });
    var openHolds = read('hold').filter(function (r) { return str(r[9]) !== '처리' && batches.some(function (b) { return b.no === str(r[0]); }); }).length;
    var stk = C.stock(ledgerObjs());
    var pickToday = read('pick').filter(function (r) { var b = batches.filter(function (x) { return x.no === str(r[0]); })[0]; return b && b.step < stepIndex(b.ch, 'shipped'); })
      .map(function (r) { return { ec: C.code(r[1]), name: str(r[2]), qty: Number(r[3]) || 0 }; });
    var merged = C.pickA(pickToday.map(function (p) { return { ec: p.ec, ecName: p.name, qty: p.qty, orderNo: '-' }; }));
    return { day: day, channels: C.CHANNELS, steps: C.STEPS, batches: batches, openHolds: openHolds, short: C.shortage(merged, stk), edit: canEdit(c), sheetUrl: 'https://docs.google.com/spreadsheets/d/' + Db.cfg('logiSheetId', '') + '/edit' };
  }
  function stepIndex(ch, id) { var s = C.STEPS[ch] || []; for (var i = 0; i < s.length; i++) if (s[i][0] === id) return i; return s.length; }

  /** 배치 상세: 보류·피킹·진행기록 */
  function batch(d, c) {
    needView(c);
    var no = str(d.no);
    var b = read('batch').map(batchObj).filter(function (x) { return x.no === no; })[0];
    if (!b) throw err_('not_found', '배치를 찾을 수 없어요: ' + no);
    return {
      batch: b, steps: C.STEPS[b.ch] || [],
      holds: read('hold').filter(function (r) { return str(r[0]) === no; }).map(function (r) { return { orderNo: str(r[1]), line: str(r[2]), shop: str(r[3]), sname: str(r[4]), opt: str(r[5]), qty: str(r[6]), reason: str(r[7]), detail: str(r[8]), st: str(r[9]), memo: str(r[10]), by: str(r[11]), at: str(r[12]) }; }),
      pick: read('pick').filter(function (r) { return str(r[0]) === no; }).map(function (r) { return { ec: C.code(r[1]), name: str(r[2]), qty: Number(r[3]) || 0, orders: Number(r[4]) || 0 }; }),
      log: read('log').filter(function (r) { return str(r[1]) === no; }).map(function (r) { return { at: str(r[0]), step: str(r[2]), act: str(r[3]), by: str(r[4]), memo: str(r[5]) }; }).reverse()
    };
  }

  // ---------- 올리기 → 계산 ----------
  /**
   * d = { ch, title, rows: [{orderNo, line, shop, sc, sname, opt, qty, ez}], cols: [원본 열 이름...] }
   * 1) 개인정보 열이 섞였으면 거절  2) 매칭·세트 분해  3) 피킹 이중 계산  4) 저장
   */
  function upload(d, c) {
    needEdit(c);
    var ch = str(d.ch);
    if (!C.STEPS[ch]) throw err_('invalid', '채널을 골라 주세요');
    var rows = Array.isArray(d.rows) ? d.rows : [];
    if (!rows.length) throw err_('invalid', '올린 파일에 주문 줄이 없어요');
    if (rows.length > 5000) throw err_('invalid', '한 번에 5,000줄까지 올릴 수 있어요');
    (d.cols || []).forEach(function (h) { if (C.isPrivate(h)) throw err_('private', '개인정보 열(' + h + ')이 들어 있어요. 화면을 새로고침한 뒤 다시 올려 주세요'); });
    rows.forEach(function (r) { Object.keys(r).forEach(function (k) { if (['orderNo', 'line', 'shop', 'sc', 'sname', 'opt', 'qty', 'ez'].indexOf(k) < 0) throw err_('private', '허용되지 않은 칸: ' + k); }); });

    var idx = C.buildIndex(ProdMap.get({}, c));
    var ex = C.explode(rows, idx);
    var v = C.pickVerify(ex.lines);
    var no = ch.slice(0, 2).toUpperCase() + '-' + Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyMMdd-HHmmss');
    var t = nowIso_(), by = c.user.name;

    appendRows('batch', [[no, ch, today(), str(d.title).slice(0, 60) || C.CHANNELS.filter(function (x) { return x[0] === ch; })[0][1], 2, rows.length, ex.lines.length, ex.holds.length, v.ok ? 'OK' : 'NG', v.total, by, t, '']]);
    appendRows('line', ex.lines.map(function (l) { return [no, l.orderNo, l.line, l.shop, l.ec, l.ecName, l.qty, l.from]; }));
    appendRows('hold', ex.holds.map(function (h) { return [no, h.orderNo, h.line, h.shop, h.sname, h.opt, h.qty, h.reason, h.detail, '대기', '', '', '']; }));
    appendRows('pick', v.pick.map(function (p) { return [no, p.ec, p.name, p.qty, p.orders]; }));
    log(no, 'upload', '올리기', c, rows.length + '줄');
    log(no, 'match', v.ok ? '계산 완료' : '이중 계산 불일치', c, '출고줄 ' + ex.lines.length + ' · 보류 ' + ex.holds.length + (v.ok ? '' : ' · 차이 ' + JSON.stringify(v.diff).slice(0, 200)));
    return { no: no, orderLines: rows.length, outLines: ex.lines.length, holds: ex.holds.length, verify: v.ok ? 'OK' : 'NG', total: v.total };
  }

  // ---------- 단계 넘기기 ----------
  /** d = { no, step(넘길 단계 번호), memo }. 순서대로만, gate 단계는 보류 0·이중계산 OK 필요 */
  function step(d, c) {
    needEdit(c);
    var no = str(d.no), rows = read('batch'), i = -1;
    for (var k = 0; k < rows.length; k++) if (str(rows[k][0]) === no) { i = k; break; }
    if (i < 0) throw err_('not_found', '배치를 찾을 수 없어요');
    var b = batchObj(rows[i]), want = Number(d.step);
    if (want !== b.step) throw err_('conflict', '다른 사람이 먼저 진행했어요. 새로고침해 주세요');
    var chk = C.canAdvance(b.ch, b.step, b);
    if (!chk.ok) throw err_('gate', chk.why);
    var st = C.STEPS[b.ch][b.step];
    tab('batch').getRange(i + 2, 5).setValue(b.step + 1);
    log(no, st[0], '완료', c, d.memo);
    // 출고 완료 → 재고원장에 출고(OUT) 기록 (피킹 수량 기준, 한 번만)
    if (st[0] === 'shipped') {
      var done = read('ledger').some(function (r) { return str(r[6]) === no && str(r[1]) === 'OUT'; });
      if (!done) appendRows('ledger', read('pick').filter(function (r) { return str(r[0]) === no; }).map(function (r) { return [nowIso_(), 'OUT', C.code(r[1]), str(r[2]), Number(r[3]) || 0, '출고 완료', no, c.user.name]; }));
    }
    return { no: no, step: b.step + 1 };
  }

  // ---------- 보류 처리 ----------
  /**
   * d = { no, orderNo, line, memo }  → 상태 '처리'. 보류 수를 다시 센다.
   * 매칭 자체를 고치는 건 상품 매핑(#/map)에서 하고, 고친 뒤 같은 엑셀을 다시 올린다(새 배치).
   * 여기 '처리'는 "이 주문은 이번 출고에서 뺐다/이지어드민에서 취소했다"처럼 사람이 판단한 결과만 기록.
   */
  function holdSet(d, c) {
    needEdit(c);
    var no = str(d.no), memo = str(d.memo);
    if (!memo) throw err_('invalid', '어떻게 처리했는지 메모를 적어 주세요');
    var rows = read('hold'), n = 0;
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (str(r[0]) === no && str(r[1]) === str(d.orderNo) && str(r[2]) === str(d.line) && str(r[9]) !== '처리') {
        tab('hold').getRange(i + 2, 10, 1, 4).setValues([['처리', memo, c.user.name, nowIso_()]]); n++;
      }
    }
    if (!n) throw err_('not_found', '열린 보류를 찾을 수 없어요');
    var left = read('hold').filter(function (r) { return str(r[0]) === no && str(r[9]) !== '처리'; }).length;
    setCell('batch', function (r) { return str(r[0]) === no; }, 7, left);
    log(no, 'hold', '보류 처리', c, d.orderNo + '#' + d.line + ' ' + memo);
    return { left: left };
  }

  // ---------- 재고 ----------
  function ledgerObjs() { return read('ledger').map(function (r) { return { ec: C.code(r[2]), type: str(r[1]), qty: r[4] }; }); }
  function stockGet(d, c) {
    needView(c);
    var stk = C.stock(ledgerObjs());
    var names = {}; read('ledger').forEach(function (r) { names[C.code(r[2])] = str(r[3]); });
    return { rows: Object.keys(stk).sort().map(function (k) { return { ec: k, name: names[k] || '', qty: stk[k] }; }), recent: read('ledger').slice(-50).reverse().map(function (r) { return { at: str(r[0]), type: str(r[1]), ec: C.code(r[2]), name: str(r[3]), qty: Number(r[4]) || 0, why: str(r[5]), no: str(r[6]), by: str(r[7]) }; }) };
  }
  /** d = { type: IN|ADJ|OPEN, ec, qty, why }. OPEN = 기초재고(이카운트 현재고를 처음 한 번 옮길 때) */
  function ledgerAdd(d, c) {
    needEdit(c);
    var type = str(d.type).toUpperCase(), ec = C.code(d.ec), q = C.num(d.qty), why = str(d.why);
    if (['IN', 'ADJ', 'OPEN'].indexOf(type) < 0) throw err_('invalid', '구분은 입고·조정·기초재고만 직접 넣을 수 있어요 (출고는 배치에서 자동)');
    if (!ec || isNaN(q) || (type !== 'ADJ' && q <= 0)) throw err_('invalid', '품목코드와 수량을 확인해 주세요');
    if (!why) throw err_('invalid', '근거(입고 문서번호·실사 메모 등)를 적어 주세요');
    var idx = C.buildIndex(ProdMap.get({}, c));
    if (!idx.ec[ec]) throw err_('invalid', '이카운트 품목 목록에 없는 코드예요: ' + ec);
    appendRows('ledger', [[nowIso_(), type === 'OPEN' ? 'IN' : type, ec, idx.ec[ec].name, q, (type === 'OPEN' ? '[기초재고] ' : '') + why, '', c.user.name]]);
    return { ok: true };
  }

  return { setup: setup, bootInfo: bootInfo, get: get, batch: batch, upload: upload, step: step, holdSet: holdSet, stockGet: stockGet, ledgerAdd: ledgerAdd, TAB: TAB };
})();
