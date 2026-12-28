/**
 * 라브 물류 · 계산 엔진 (LogiCore) v0.1 · 2026-12-28
 *
 * 순수 계산만 한다 (시트·네트워크 없음). 같은 파일을
 *   - Apps Script 서버(Logi.gs)에서 그대로 쓰고
 *   - 노트북에서 node test/run-tests.js 로 골든셋 검증한다.
 *
 * 원칙
 *  1. 매칭이 애매하면 정하지 않고 보류(hold)로 돌린다. 임의 추정 금지.
 *  2. 수량·재고는 서로 다른 두 방식으로 계산해 같을 때만 통과(pickVerify).
 *  3. 받는 분 이름·주소·연락처는 받지도 저장하지도 않는다 (화면에서 이미 뺀 뒤 들어온다).
 */
var LogiCore = (function () {
  'use strict';

  // ---------- 공통 ----------
  function str(v) { return String(v == null ? '' : v).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim(); }
  function code(v) { return str(v).replace(/^'/, ''); }
  function num(v) {
    var s = str(v).replace(/[,\s]/g, '');
    if (!/^-?\d+(\.\d+)?$/.test(s)) return NaN;
    return Number(s);
  }
  /** 옵션 비교용: 가격 문구((+1,000원), [+2000]), 공백, 대소문자, 구분기호 차이를 없앤다 */
  function normOpt(v) {
    return str(v)
      .replace(/[\(\[]\s*[+\-]?\s*[\d,]+\s*원?\s*[\)\]]/g, '')
      .replace(/[+\-]\s*[\d,]+\s*원/g, '')
      .replace(/[\s_\/|:;,·]+/g, '')
      .toLowerCase();
  }
  function key(shop, sc, opt) { return str(shop) + '|' + code(sc) + '|' + normOpt(opt); }

  // ---------- 1. 매칭 기준표 만들기 (상품 매핑 DB = ProdMap.get 결과) ----------
  /**
   * pm.mt   : [매칭번호, 판매처, 판매처상품코드, 판매처상품명, 판매처옵션, 상품코드(이지어드민), 상품명, 수량, ...]
   * pm.link : [이지어드민 상품코드, 이카운트 품목코드, ...]
   * pm.ec   : [품목코드, 품목명, 구분, 그룹1, 그룹2, 그룹3, 바코드, 사용]
   * pm.ez   : [상품코드, 상품명, 공급처, 바코드, 연동코드, 등록일, 품절]
   */
  function buildIndex(pm) {
    pm = pm || {};
    var ec = {}, link = {}, byKey = {}, ezName = {};
    (pm.ec || []).forEach(function (r) {
      var c = code(r[0]); if (!c) return;
      ec[c] = { code: c, name: str(r[1]), use: str(r[7]) !== 'N' && str(r[7]) !== '미사용' };
    });
    (pm.ez || []).forEach(function (r) { var c = code(r[0]); if (c) ezName[c] = str(r[1]); });
    (pm.link || []).forEach(function (r) { var z = code(r[0]), e = code(r[1]); if (z && e) link[z] = e; });
    // 같은 매칭번호의 여러 줄 = 구성품 여러 개 (세트)
    var groups = {};
    (pm.mt || []).forEach(function (r) {
      var no = str(r[0]), k = key(r[1], r[2], r[4]);
      if (!code(r[2])) return;
      var g = groups[no + '#' + k] || (groups[no + '#' + k] = { no: no, key: k, items: [] });
      g.items.push({ ez: code(r[5]), qty: num(r[7]) });
    });
    Object.keys(groups).forEach(function (gk) {
      var g = groups[gk];
      (byKey[g.key] || (byKey[g.key] = [])).push(g);
    });
    return { ec: ec, link: link, byKey: byKey, ezName: ezName };
  }

  function sig(items) {
    return items.map(function (i) { return i.ez + 'x' + i.qty; }).sort().join(',');
  }

  // ---------- 2. 주문 → 이카운트 품목 (세트 분해) ----------
  /**
   * orders: [{ orderNo, line, shop, sc, sname, opt, qty, ez? }]
   *   ez 가 있으면(이지어드민에서 이미 매칭된 다운로드) 그 상품코드를 바로 쓴다.
   *   없으면 판매처+판매처상품코드+옵션으로 매칭표에서 찾는다.
   * 돌려줌: { lines: [{orderNo, line, ec, ecName, qty, from}], holds: [{orderNo, line, reason, detail}] }
   */
  var REASON = {
    BAD_QTY: '주문 수량이 숫자가 아니거나 0 이하',
    NO_MATCH: '매칭표에 없는 판매처 상품·옵션',
    MULTI_MATCH: '같은 상품·옵션에 구성이 다른 매칭이 2개 이상',
    QTY0: '매칭 구성 수량이 0이거나 숫자가 아님',
    NO_LINK: '이지어드민 상품이 이카운트 품목과 연결되지 않음',
    BAD_EC: '연결된 이카운트 품목이 목록에 없거나 사용 중단',
    DUP: '같은 주문번호·줄번호가 두 번 들어옴'
  };

  function explode(orders, idx) {
    var lines = [], holds = [], seen = {};
    (orders || []).forEach(function (o, i) {
      var orderNo = str(o.orderNo), ln = str(o.line || (i + 1));
      var id = orderNo + '#' + ln;
      function hold(r, d) { holds.push({ orderNo: orderNo, line: ln, shop: str(o.shop), sname: str(o.sname), opt: str(o.opt), qty: str(o.qty), reason: r, detail: d || REASON[r] }); }
      if (seen[id]) return hold('DUP');
      seen[id] = 1;
      var q = num(o.qty);
      if (!(q > 0) || Math.floor(q) !== q) return hold('BAD_QTY');

      var items;
      if (code(o.ez)) {
        items = [{ ez: code(o.ez), qty: 1 }];
      } else {
        var cand = idx.byKey[key(o.shop, o.sc, o.opt)] || [];
        if (!cand.length) return hold('NO_MATCH');
        var sigs = {}; cand.forEach(function (g) { sigs[sig(g.items)] = g; });
        var uniq = Object.keys(sigs);
        if (uniq.length > 1) return hold('MULTI_MATCH', REASON.MULTI_MATCH + ' (매칭번호 ' + cand.map(function (g) { return g.no; }).join(', ') + ')');
        items = sigs[uniq[0]].items;
      }

      var out = [];
      for (var k = 0; k < items.length; k++) {
        var it = items[k];
        if (!(it.qty > 0)) return hold('QTY0', REASON.QTY0 + ' (' + it.ez + ')');
        var e = idx.link[it.ez];
        if (!e) return hold('NO_LINK', REASON.NO_LINK + ' (' + it.ez + ' ' + (idx.ezName[it.ez] || '') + ')');
        var ecRow = idx.ec[e];
        if (!ecRow || !ecRow.use) return hold('BAD_EC', REASON.BAD_EC + ' (' + e + ')');
        out.push({ orderNo: orderNo, line: ln, shop: str(o.shop), ec: e, ecName: ecRow.name, qty: q * it.qty, from: it.ez });
      }
      // 한 구성품이라도 막히면 그 주문줄 전체를 보류 (부분 출고 방지)
      Array.prototype.push.apply(lines, out);
    });
    return { lines: lines, holds: holds };
  }

  // ---------- 3. 피킹리스트 (이중 계산) ----------
  /** 방식 A: 품목코드별 합계 (객체 누적) */
  function pickA(lines) {
    var m = {};
    lines.forEach(function (l) {
      var x = m[l.ec] || (m[l.ec] = { ec: l.ec, name: l.ecName, qty: 0, orders: {} });
      x.qty += l.qty; x.orders[l.orderNo] = 1;
    });
    return Object.keys(m).sort().map(function (k) { var x = m[k]; return { ec: x.ec, name: x.name, qty: x.qty, orders: Object.keys(x.orders).length }; });
  }
  /** 방식 B: 정렬 후 구간 합 (A와 다른 경로). 검증 전용 */
  function pickB(lines) {
    var s = lines.slice().sort(function (a, b) { return a.ec < b.ec ? -1 : a.ec > b.ec ? 1 : 0; });
    var out = [], cur = null, sum = 0;
    for (var i = 0; i <= s.length; i++) {
      var ec = i < s.length ? s[i].ec : null;
      if (ec !== cur) { if (cur !== null) out.push({ ec: cur, qty: sum }); cur = ec; sum = 0; }
      if (i < s.length) sum = sum + s[i].qty;
    }
    return out;
  }
  /** 두 방식이 품목 수·품목별 수량·총수량까지 같아야 ok */
  function pickVerify(lines) {
    var a = pickA(lines), b = pickB(lines), diff = [];
    var mb = {}; b.forEach(function (x) { mb[x.ec] = x.qty; });
    a.forEach(function (x) { if (mb[x.ec] !== x.qty) diff.push({ ec: x.ec, a: x.qty, b: mb[x.ec] }); delete mb[x.ec]; });
    Object.keys(mb).forEach(function (k) { diff.push({ ec: k, a: undefined, b: mb[k] }); });
    var totA = a.reduce(function (t, x) { return t + x.qty; }, 0);
    var totB = 0; for (var i = 0; i < lines.length; i++) totB += lines[i].qty;
    if (totA !== totB) diff.push({ ec: '(총수량)', a: totA, b: totB });
    return { ok: diff.length === 0, pick: a, total: totA, diff: diff };
  }

  // ---------- 4. 재고 ----------
  /**
   * ledger: [{ ec, type: 'IN'|'OUT'|'ADJ', qty }]  (ADJ는 +/- 가능, 실사 조정)
   * 돌려줌: { ec: 현재고 }
   */
  function stock(ledger) {
    var m = {};
    (ledger || []).forEach(function (r) {
      var q = num(r.qty), e = code(r.ec);
      if (!e || isNaN(q)) return;
      var t = str(r.type).toUpperCase();
      m[e] = (m[e] || 0) + (t === 'IN' ? q : t === 'OUT' ? -q : t === 'ADJ' ? q : 0);
    });
    return m;
  }
  /** 피킹 수량이 현재고보다 많은 품목 */
  function shortage(pick, stk) {
    return pick.filter(function (p) { return (stk[p.ec] || 0) < p.qty; })
      .map(function (p) { return { ec: p.ec, name: p.name, need: p.qty, have: stk[p.ec] || 0, short: p.qty - (stk[p.ec] || 0) }; });
  }

  // ---------- 5. 진행 단계 ----------
  /**
   * 채널별 단계. who: sys(시스템 자동) / scm(본사 SCM이 화면에서 확인) / field(현장 확인 → SCM이 대신 체크)
   * gate: 이 단계를 넘기려면 보류 0건·이중계산 통과가 필요
   */
  var STEPS = {
    jasamol: [
      ['upload', '이지어드민 주문 엑셀 올리기', 'scm'],
      ['match', '매칭·세트 분해·이중 계산', 'sys', 'gate'],
      ['approve', 'SCM 확인 (보류 0건)', 'scm', 'gate'],
      ['pick', '피킹리스트 출력', 'scm'],
      ['invoice', '이지어드민 송장 출력', 'scm'],
      ['printed', '출력 확인 (현장)', 'field'],
      ['shipped', '출고 완료', 'field'],
      ['sales', '판매입력·재고 차감', 'sys']
    ],
    shopee: [
      ['upload', '쇼피 주문 엑셀 올리기', 'scm'],
      ['match', '매칭·세트 분해·이중 계산', 'sys', 'gate'],
      ['approve', '영업/해외팀 확인', 'scm', 'gate'],
      ['pick', '피킹리스트·Packing List 출력', 'scm'],
      ['awb', 'AWB 출력', 'scm'],
      ['printed', '출력 확인 (현장)', 'field'],
      ['shipped', '출고 완료', 'field'],
      ['sales', '판매입력·재고 차감', 'sys']
    ],
    oliveyoung: [
      ['upload', '올리브영 발주 엑셀 올리기', 'scm'],
      ['match', '매칭·LOT 배분·이중 계산', 'sys', 'gate'],
      ['approve', 'SCM 확인', 'scm', 'gate'],
      ['pick', '피킹리스트·납품확인서 출력', 'scm'],
      ['label', '라벨 출력', 'scm'],
      ['printed', '출력 확인 (현장)', 'field'],
      ['shipped', '납품 출고 완료', 'field'],
      ['sales', '판매입력·재고 차감', 'sys']
    ],
    b2b: [
      ['upload', 'B2B·샘플 주문 올리기', 'scm'],
      ['match', '매칭·이중 계산', 'sys', 'gate'],
      ['approve', 'SCM 확인', 'scm', 'gate'],
      ['invoice', '송장 출력', 'scm'],
      ['printed', '출력 확인 (현장)', 'field'],
      ['shipped', '출고 완료', 'field'],
      ['sales', '판매입력·재고 차감', 'sys']
    ]
  };
  var CHANNELS = [['jasamol', '자사몰·스마트스토어'], ['shopee', '쇼피'], ['oliveyoung', '올리브영'], ['b2b', 'B2B·샘플']];

  /** 다음 단계로 넘어가도 되는지 */
  function canAdvance(ch, stepIdx, batch) {
    var st = (STEPS[ch] || [])[stepIdx];
    if (!st) return { ok: false, why: '없는 단계' };
    if (st[3] === 'gate') {
      if (Number(batch.holds) > 0) return { ok: false, why: '보류 ' + batch.holds + '건이 남아 있어요' };
      if (String(batch.verify) !== 'OK') return { ok: false, why: '수량 이중 계산이 맞지 않아요' };
    }
    return { ok: true };
  }

  // ---------- 6. 엑셀 열 이름 맞추기 ----------
  /** 이지어드민·쇼피·올리브영 다운로드의 열 이름 후보. 처음 보는 이름이면 화면에서 사람이 고른다 */
  var COLS = {
    orderNo: ['관리번호', '주문번호', 'Order ID', 'order_sn', '발주번호'],
    line: ['주문상세번호', '상세번호', '순번', '줄번호'],
    shop: ['판매처', '쇼핑몰', '판매처명', '채널'],
    sc: ['판매처 상품코드', '판매처상품코드', '쇼핑몰상품코드', '상품번호', 'Product ID'],
    sname: ['판매처 상품명', '판매처상품명', '상품명', 'Product Name'],
    opt: ['판매처 옵션', '판매처옵션', '옵션', '옵션명', 'Variation Name'],
    qty: ['수량', '주문수량', '상품수량', 'Quantity', '발주수량'],
    ez: ['이지어드민 상품코드', '상품코드(이지)', '어드민상품코드']
  };
  /** 개인정보 열: 서버로 보내지 않는다 */
  var PRIVATE = /(수령|수취|받는|주문자|구매자|이름|성명|연락처|전화|휴대|핸드폰|주소|우편|이메일|메일|배송메모|배송 메시지|요청사항|recipient|phone|address|buyer|name$)/i;

  function mapHeader(head) {
    var m = {};
    Object.keys(COLS).forEach(function (f) {
      for (var i = 0; i < head.length; i++) {
        var h = str(head[i]);
        if (COLS[f].some(function (c) { return c.toLowerCase() === h.toLowerCase(); })) { m[f] = i; break; }
      }
    });
    return m;
  }
  function isPrivate(h) { return PRIVATE.test(str(h)) && !/상품명|Product Name/i.test(str(h)); }

  return {
    str: str, code: code, num: num, normOpt: normOpt, key: key,
    buildIndex: buildIndex, explode: explode, REASON: REASON,
    pickA: pickA, pickB: pickB, pickVerify: pickVerify,
    stock: stock, shortage: shortage,
    STEPS: STEPS, CHANNELS: CHANNELS, canAdvance: canAdvance,
    COLS: COLS, mapHeader: mapHeader, isPrivate: isPrivate,
    VERSION: '0.1.0'
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = LogiCore;
