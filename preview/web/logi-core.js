/**
 * 라브 물류 · 계산 엔진 (LogiCore) v0.2 · 2026-12-28
 *
 * 순수 계산만 한다 (시트·네트워크 없음). 같은 파일을
 *   - Apps Script 서버(Logi.gs·LogiAI.gs)
 *   - 화면(web/logi-core.js 로 복사, logi.js가 사용)
 *   - node test/run-tests.js 골든셋
 * 세 곳에서 그대로 쓴다. 고치면 세 곳 모두 같은 파일로 바꾼다.
 *
 * 원칙 (설계안 v3)
 *  1. 매칭이 애매하면 정하지 않고 보류. 부분 출고 금지.
 *  2. 수량·재고는 서로 다른 두 방식으로 계산해 같을 때만 통과. AI는 숫자를 만들지 않는다.
 *  3. 받는 분 이름·주소·연락처는 이 엔진 밖으로 내보내지 않는다.
 *     점검에 필요한 것은 "표시(flag)"와 "되돌릴 수 없는 짧은 키(hash)"로만 바꿔서 넘긴다.
 *  4. 같은 파일·같은 주문은 두 번 처리하지 않는다 (파일키, 주문줄 키).
 */
var LogiCore = (function () {
  'use strict';
  var VERSION = '0.2.0';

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
  function lineKey(orderNo, line) { return str(orderNo) + '#' + str(line); }
  function ymd(d) { return String(d || '').slice(0, 10); }
  function addDays(day, n) { var t = new Date(day + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
  function daysBetween(a, b) { return Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000); }

  /**
   * 짧은 키 (FNV-1a 두 벌 → 13자리 16진수). 화면·서버·테스트에서 같은 값.
   * 같은 받는 분 묶기·같은 파일 찾기용. 원문으로 되돌릴 수 없고, 한 배치 안에서만 비교한다.
   */
  function hash(s) {
    s = String(s == null ? '' : s);
    var h1 = 0x811c9dc5, h2 = 0x01000193 ^ 0x5bd1e995;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      h1 ^= c; h1 = Math.imul ? Math.imul(h1, 16777619) : (h1 * 16777619) | 0;
      h2 ^= c; h2 = Math.imul ? Math.imul(h2, 2246822519) : (h2 * 2246822519) | 0;
    }
    var a = (h1 >>> 0).toString(16), b = ((h2 >>> 0) & 0x1fffff).toString(16);
    return ('00000000' + a).slice(-8) + ('00000' + b).slice(-5);
  }

  // ---------- 0. 엑셀 표 → 서버로 보낼 줄 (개인정보 제거) ----------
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
  /** 점검에만 쓰고 서버로 보내지 않는 열 (표시·짧은 키로만 바꾼다) */
  var LOCAL = {
    rname: ['수령자', '수령자명', '받는분', '받는 분', '수취인', '수령인', 'Recipient'],
    phone: ['수령자 연락처', '수령자연락처', '수령자 핸드폰', '수령자핸드폰', '연락처', '전화번호', '휴대폰', '핸드폰', 'Phone'],
    addr: ['수령자 주소', '수령자주소', '받는분주소', '주소', '배송지 주소', '배송지', 'Address'],
    region: ['CJ지역코드', 'CJ 지역코드', '지역코드', '분류코드'],
    memo: ['배송메모', '배송 메모', '메모', '주문메모', '배송 메시지', '요청사항', '보류사유', '보류'],
    inv: ['송장번호', '운송장번호', 'Tracking Number', 'Tracking No']
  };
  var PRIVATE = /(수령|수취|받는|주문자|구매자|이름|성명|연락처|전화|휴대|핸드폰|주소|우편|이메일|메일|메모|메시지|요청사항|송장번호|운송장|recipient|phone|address|buyer|tracking|name$)/i;
  function isPrivate(h) { return PRIVATE.test(str(h)) && !/상품명|Product Name|판매처명/i.test(str(h)); }
  var SEND_KEYS = ['orderNo', 'line', 'shop', 'sc', 'sname', 'opt', 'qty', 'ez', 'flags', 'rk', 'ik'];

  function findCol(head, names) {
    for (var i = 0; i < head.length; i++) {
      var h = str(head[i]).toLowerCase();
      for (var j = 0; j < names.length; j++) if (names[j].toLowerCase() === h) return i;
    }
    return -1;
  }
  function headerRow(table) {
    for (var i = 0; i < Math.min(10, table.length); i++) if (findCol(table[i], COLS.qty) >= 0) return i;
    return 0;
  }
  function mapHeader(head) {
    var m = {};
    Object.keys(COLS).forEach(function (f) { var i = findCol(head, COLS[f]); if (i >= 0) m[f] = i; });
    return m;
  }
  function localMap(head) {
    var m = {};
    Object.keys(LOCAL).forEach(function (f) { var i = findCol(head, LOCAL[f]); if (i >= 0) m[f] = i; });
    return m;
  }
  var HOLD_MEMO_RE = /보류|출고\s*(중지|보류|금지)|취소\s*요청|환불|교환\s*요청|반품\s*요청/;
  /** 주소 점검 (주소 원문은 반환하지 않고 표시만) */
  function addrFlags(addr) {
    var a = str(addr);
    if (!a) return ['ADDR_EMPTY'];
    if (a.replace(/\s/g, '').length < 10 || !/\d/.test(a)) return ['ADDR_SHORT'];
    return [];
  }
  function normPerson(s) { return str(s).replace(/[\s\-().]/g, '').toLowerCase(); }
  /** 파일 내용 키: 머리줄 + 모든 줄. 같은 파일을 두 번 올리면 같은 값 */
  function fileKey(table) { return hash(JSON.stringify(table)); }

  /**
   * 엑셀 표(2차원 배열) → { head, hi, map, priv, rows, fileKey }
   * opts: { kind: 'order'|'ship', requireRegion: bool, map: 사람이 고친 열 번호(선택) }
   * rows 의 각 줄은 SEND_KEYS 칸만 갖는다. 이름·주소·연락처·메모·송장번호 원문은 없다.
   */
  function rowsFromTable(table, opts) {
    opts = opts || {};
    var hi = headerRow(table), head = (table[hi] || []).map(str);
    var map = opts.map || mapHeader(head), loc = localMap(head);
    var priv = head.filter(isPrivate);
    var rows = [];
    for (var r = hi + 1; r < table.length; r++) {
      var t = table[r] || [];
      if (!t.some(function (v) { return str(v); })) continue;
      var o = {};
      Object.keys(map).forEach(function (f) { if (COLS[f] && map[f] != null && map[f] >= 0 && !isPrivate(head[map[f]])) o[f] = str(t[map[f]]); });
      if (!o.line) o.line = String(r - hi);
      var flags = [];
      if (loc.addr != null) flags = flags.concat(addrFlags(t[loc.addr]));
      if (opts.requireRegion && loc.region != null && !str(t[loc.region])) flags.push('NO_REGION');
      if (loc.memo != null && HOLD_MEMO_RE.test(str(t[loc.memo]))) flags.push('HOLD_MEMO');
      if (flags.length) o.flags = flags;
      if (loc.rname != null || loc.phone != null || loc.addr != null) {
        var p = [loc.rname, loc.phone, loc.addr].map(function (i) { return i == null ? '' : normPerson(t[i]); }).join('|');
        if (p.replace(/\|/g, '')) o.rk = hash(p);
      }
      if (opts.kind === 'ship' && loc.inv != null && str(t[loc.inv])) o.ik = hash(str(t[loc.inv]).replace(/\D/g, ''));
      rows.push(o);
    }
    return { head: head, hi: hi, map: map, local: Object.keys(loc), priv: priv, rows: rows, fileKey: fileKey(table) };
  }
  /** 서버에서 한 번 더: 허용 칸만 남기고, 표시 값도 정해진 것만 */
  var FLAG_OK = { ADDR_EMPTY: 1, ADDR_SHORT: 1, NO_REGION: 1, HOLD_MEMO: 1 };
  function cleanRows(rows) {
    return (rows || []).map(function (r) {
      var o = {};
      SEND_KEYS.forEach(function (k) {
        if (!(k in r)) return;
        if (k === 'flags') o.flags = (Array.isArray(r.flags) ? r.flags : []).filter(function (f) { return FLAG_OK[f]; });
        else if (k === 'rk' || k === 'ik') { if (/^[0-9a-f]{13}$/.test(String(r[k]))) o[k] = String(r[k]); }
        else o[k] = str(r[k]).slice(0, 200);
      });
      return o;
    });
  }

  // ---------- 1. 매칭 기준표 (상품 매핑 DB = ProdMap.get 결과) ----------
  /**
   * pm.mt   : [매칭번호, 판매처, 판매처상품코드, 판매처상품명, 판매처옵션, 상품코드(이지어드민), 상품명, 수량, ...]
   * pm.link : [이지어드민 상품코드, 이카운트 품목코드, ...]
   * pm.ec   : [품목코드, 품목명, 구분, 그룹1, 그룹2, 그룹3, 바코드, 사용]
   * pm.ez   : [상품코드, 상품명, 공급처, 바코드, 연동코드, 등록일, 품절]
   */
  function buildIndex(pm) {
    pm = pm || {};
    var ec = {}, link = {}, byKey = {}, ezName = {}, groups = {};
    (pm.ec || []).forEach(function (r) {
      var c = code(r[0]); if (!c) return;
      ec[c] = { code: c, name: str(r[1]), use: str(r[7]) !== 'N' && str(r[7]) !== '미사용' };
    });
    (pm.ez || []).forEach(function (r) { var c = code(r[0]); if (c) ezName[c] = str(r[1]); });
    (pm.link || []).forEach(function (r) { var z = code(r[0]), e = code(r[1]); if (z && e) link[z] = e; });
    (pm.mt || []).forEach(function (r) {
      var no = str(r[0]), k = key(r[1], r[2], r[4]);
      if (!code(r[2])) return;
      var gk = no + '#' + k;
      var g = groups[gk] || (groups[gk] = { no: no, key: k, shop: str(r[1]), sc: code(r[2]), sname: str(r[3]), opt: str(r[4]), items: [] });
      g.items.push({ ez: code(r[5]), qty: num(r[7]) });
    });
    var list = [];
    Object.keys(groups).forEach(function (gk) { var g = groups[gk]; list.push(g); (byKey[g.key] || (byKey[g.key] = [])).push(g); });
    return { ec: ec, link: link, byKey: byKey, ezName: ezName, groups: list };
  }
  function sig(items) { return items.map(function (i) { return i.ez + 'x' + i.qty; }).sort().join(','); }

  // ---------- 2. 주문 → 이카운트 품목 (점검표 + 세트 분해) ----------
  var REASON = {
    BAD_QTY: '주문 수량이 숫자가 아니거나 0 이하',
    NO_MATCH: '매칭표에 없는 판매처 상품·옵션',
    MULTI_MATCH: '같은 상품·옵션에 구성이 다른 매칭이 2개 이상',
    QTY0: '매칭 구성 수량이 0이거나 숫자가 아님',
    NO_LINK: '이지어드민 상품이 이카운트 품목과 연결되지 않음',
    BAD_EC: '연결된 이카운트 품목이 목록에 없거나 사용 중단',
    DUP: '같은 주문번호·줄번호가 파일 안에 두 번',
    DUP_BATCH: '이미 다른 배치에서 처리 중인 주문줄',
    ADDR_EMPTY: '주소가 비어 있음',
    ADDR_SHORT: '주소가 짧거나 번지가 없음 (상세주소 확인)',
    NO_REGION: 'CJ 지역코드가 비어 있음',
    HOLD_MEMO: '메모에 보류·취소·환불 문구'
  };
  var WARN = {
    SAME_RECIPIENT: '같은 받는 분의 주문이 여러 건 (합포 확인)',
    DUP_INVOICE: '같은 송장번호가 다른 주문에 쓰임 (중복 출력 의심)'
  };
  var FLAG_ORDER = ['ADDR_EMPTY', 'ADDR_SHORT', 'NO_REGION', 'HOLD_MEMO'];

  /**
   * orders: cleanRows 결과. opts.existing: { 'orderNo#line': 배치번호 } (진행 중 다른 배치)
   * 돌려줌: { lines, holds, warns }
   */
  function explode(orders, idx, opts) {
    opts = opts || {};
    var existing = opts.existing || {};
    var lines = [], holds = [], seen = {};
    (orders || []).forEach(function (o, i) {
      var orderNo = str(o.orderNo), ln = str(o.line || (i + 1)), id = lineKey(orderNo, ln);
      function hold(r, d) { holds.push({ orderNo: orderNo, line: ln, shop: str(o.shop), sc: code(o.sc), sname: str(o.sname), opt: str(o.opt), qty: str(o.qty), reason: r, detail: d || REASON[r] }); }
      if (seen[id]) return hold('DUP');
      seen[id] = 1;
      if (existing[id]) return hold('DUP_BATCH', REASON.DUP_BATCH + ' (' + existing[id] + ')');
      var fl = (o.flags || []).slice().sort(function (a, b) { return FLAG_ORDER.indexOf(a) - FLAG_ORDER.indexOf(b); });
      if (fl.length) return hold(fl[0], fl.map(function (f) { return REASON[f]; }).join(' · '));
      var q = num(o.qty);
      if (!(q > 0) || Math.floor(q) !== q) return hold('BAD_QTY');

      var items;
      if (code(o.ez)) items = [{ ez: code(o.ez), qty: 1 }];
      else {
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
      Array.prototype.push.apply(lines, out);
    });
    return { lines: lines, holds: holds, warns: warnings(orders) };
  }

  /** 막지는 않지만 SCM이 봐야 하는 것 */
  function warnings(orders) {
    var byRk = {}, byIk = {}, w = [];
    (orders || []).forEach(function (o) {
      if (o.rk) (byRk[o.rk] = byRk[o.rk] || {})[str(o.orderNo)] = 1;
      if (o.ik) (byIk[o.ik] = byIk[o.ik] || {})[str(o.orderNo)] = 1;
    });
    Object.keys(byRk).forEach(function (k) { var n = Object.keys(byRk[k]); if (n.length > 1) w.push({ type: 'SAME_RECIPIENT', orders: n.sort(), detail: WARN.SAME_RECIPIENT + ' ' + n.length + '건' }); });
    Object.keys(byIk).forEach(function (k) { var n = Object.keys(byIk[k]); if (n.length > 1) w.push({ type: 'DUP_INVOICE', orders: n.sort(), detail: WARN.DUP_INVOICE + ' ' + n.length + '건' }); });
    return w;
  }

  // ---------- 3. 피킹리스트 (이중 계산) ----------
  function pickA(lines) {
    var m = {};
    lines.forEach(function (l) {
      var x = m[l.ec] || (m[l.ec] = { ec: l.ec, name: l.ecName, qty: 0, orders: {} });
      x.qty += l.qty; x.orders[l.orderNo] = 1;
    });
    return Object.keys(m).sort().map(function (k) { var x = m[k]; return { ec: x.ec, name: x.name, qty: x.qty, orders: Object.keys(x.orders).length }; });
  }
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

  // ---------- 4. 재고 원장 (로트·유통기한) ----------
  /** ledger: [{ ec, type: IN|OUT|ADJ, qty, lot, exp }] → { ec: 수량 } (방식 A: 원장 전체 합산) */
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
  /** 로트별 재고: { ec: [{lot, exp, qty}] } 유통기한 빠른 순 */
  function lotStock(ledger) {
    var m = {};
    (ledger || []).forEach(function (r) {
      var q = num(r.qty), e = code(r.ec); if (!e || isNaN(q)) return;
      var t = str(r.type).toUpperCase(), lot = str(r.lot) || '(로트없음)', k = e + '\u0001' + lot;
      var x = m[k] || (m[k] = { ec: e, lot: lot, exp: '', qty: 0 });
      if (str(r.exp) && (!x.exp || str(r.exp) < x.exp)) x.exp = ymd(r.exp);
      x.qty += t === 'IN' ? q : t === 'OUT' ? -q : t === 'ADJ' ? q : 0;
    });
    var out = {};
    Object.keys(m).forEach(function (k) { var x = m[k]; (out[x.ec] = out[x.ec] || []).push({ lot: x.lot, exp: x.exp, qty: x.qty }); });
    Object.keys(out).forEach(function (e) { out[e].sort(function (a, b) { return (a.exp || '9999') < (b.exp || '9999') ? -1 : (a.exp || '9999') > (b.exp || '9999') ? 1 : a.lot < b.lot ? -1 : 1; }); });
    return out;
  }
  /**
   * 선입선출(유통기한 빠른 순) 배정. 지난 로트는 쓰지 않는다.
   * lots: lotStock(...)[ec], 돌려줌 { alloc: [{lot, exp, qty}], short }
   */
  function fefo(lots, need, today) {
    var alloc = [], left = need;
    (lots || []).forEach(function (l) {
      if (left <= 0 || l.qty <= 0) return;
      if (l.exp && today && l.exp < today) return;
      var q = Math.min(l.qty, left);
      alloc.push({ lot: l.lot, exp: l.exp, qty: q }); left -= q;
    });
    return { alloc: alloc, short: left };
  }
  /**
   * 배송처리 → 출고(OUT) 줄. 같은 주문줄·품목은 한 번만 (refs: 이미 차감한 참조키).
   * 돌려줌 { out: [{ref, orderNo, line, ec, ecName, qty, lot, exp}], skipped, short: [{ec, qty}] }
   */
  function shipDeduct(lines, refs, ledger, today) {
    refs = refs || {};
    var lots = lotStock(ledger), used = {}, out = [], skipped = 0, short = [];
    lines.forEach(function (l) {
      var ref = lineKey(l.orderNo, l.line) + '#' + l.ec;
      if (refs[ref] || used[ref]) { skipped++; return; }
      used[ref] = 1;
      var f = fefo(lots[l.ec], l.qty, today);
      f.alloc.forEach(function (a) {
        out.push({ ref: ref, orderNo: l.orderNo, line: l.line, ec: l.ec, ecName: l.ecName, qty: a.qty, lot: a.lot, exp: a.exp });
        (lots[l.ec] || []).forEach(function (x) { if (x.lot === a.lot) x.qty -= a.qty; });
      });
      if (f.short > 0) { out.push({ ref: ref, orderNo: l.orderNo, line: l.line, ec: l.ec, ecName: l.ecName, qty: f.short, lot: '', exp: '' }); short.push({ ec: l.ec, qty: f.short }); }
    });
    return { out: out, skipped: skipped, short: short };
  }
  /** 방식 B: 전날 마감 재고 + 오늘 입고 − 출고 ± 조정 → 원장 합산(방식 A)과 비교 */
  function stockVerify(prevSnap, dayLedger, nowStock) {
    var b = {}; Object.keys(prevSnap || {}).forEach(function (k) { b[k] = Number(prevSnap[k]) || 0; });
    var delta = stock(dayLedger); Object.keys(delta).forEach(function (k) { b[k] = (b[k] || 0) + delta[k]; });
    var keys = {}; Object.keys(b).concat(Object.keys(nowStock || {})).forEach(function (k) { keys[k] = 1; });
    var diff = [];
    Object.keys(keys).sort().forEach(function (k) { var x = b[k] || 0, y = (nowStock || {})[k] || 0; if (x !== y) diff.push({ ec: k, byDay: x, byLedger: y }); });
    return { ok: diff.length === 0, diff: diff };
  }
  function shortage(pick, stk) {
    return pick.filter(function (p) { return (stk[p.ec] || 0) < p.qty; })
      .map(function (p) { return { ec: p.ec, name: p.name, need: p.qty, have: stk[p.ec] || 0, short: p.qty - (stk[p.ec] || 0) }; });
  }
  /** 유통기한 임박·지남 로트 */
  function expiring(lots, today, days) {
    var out = [], lim = addDays(today, days || 90);
    Object.keys(lots || {}).forEach(function (e) {
      lots[e].forEach(function (l) { if (l.qty > 0 && l.exp && l.exp <= lim) out.push({ ec: e, lot: l.lot, exp: l.exp, qty: l.qty, left: daysBetween(today, l.exp) }); });
    });
    return out.sort(function (a, b) { return a.exp < b.exp ? -1 : 1; });
  }

  // ---------- 5. 발주 알림 ----------
  /**
   * outs: [{ day, ec, qty }] 최근 출고. items: { ec: { safety, lead, cover, unit, name } }
   * 하루 평균 = 최근 window일 출고 합 / 출고 기록이 있는 날 수 (3일 미만이면 평균 안 냄 → 안전재고만)
   * 제안 수량 = 평균 × (리드타임 + 커버일) + 안전재고 − 현재고, 발주단위로 올림
   */
  function reorder(stk, outs, items, today, window) {
    window = window || 14;
    var from = addDays(today, -window), by = {};
    (outs || []).forEach(function (o) { var d = ymd(o.day); if (d > from && d <= today) { var x = by[o.ec] || (by[o.ec] = { days: {}, qty: 0 }); x.days[d] = 1; x.qty += Number(o.qty) || 0; } });
    var keys = {}; Object.keys(items || {}).concat(Object.keys(by)).forEach(function (k) { keys[k] = 1; });
    var out = [];
    Object.keys(keys).sort().forEach(function (e) {
      var it = (items || {})[e] || {}, h = by[e], nd = h ? Object.keys(h.days).length : 0;
      var avg = nd >= 3 ? h.qty / nd : 0;
      var safety = Number(it.safety) || 0, lead = Number(it.lead) || 0, cover = it.cover == null ? 14 : Number(it.cover) || 0, unit = Number(it.unit) || 1;
      var have = (stk || {})[e] || 0, point = Math.ceil(avg * lead + safety);
      if (have > point) return;
      var need = Math.ceil(avg * (lead + cover) + safety - have);
      if (need <= 0) return;
      need = Math.ceil(need / unit) * unit;
      out.push({ ec: e, name: it.name || '', have: have, avg: Math.round(avg * 10) / 10, days: nd, safety: safety, lead: lead, point: point, suggest: need, daysLeft: avg > 0 ? Math.floor(have / avg) : null });
    });
    return out;
  }

  // ---------- 6. 실사 ----------
  /** system: [{ec, lot, qty}] (실사 시작 시점), counted: { 'ec|lot': 수량 } → 차이 */
  function countDiff(system, counted) {
    return (system || []).map(function (s) {
      var k = s.ec + '|' + s.lot, has = counted && Object.prototype.hasOwnProperty.call(counted, k) && str(counted[k]) !== '';
      var c = has ? num(counted[k]) : NaN;
      return { ec: s.ec, lot: s.lot, system: s.qty, counted: has ? c : null, diff: has && !isNaN(c) ? c - s.qty : null };
    });
  }

  // ---------- 7. 일일 대조 (주문 = 송장 = 차감) ----------
  /**
   * planned: [{batch, orderNo, line, ec, qty}] 오늘 승인된 배치의 출고줄
   * shipped: [{ref, ec, qty}] 오늘까지 배송처리로 차감된 OUT (ref = orderNo#line#ec)
   * 돌려줌 { ok, notShipped, unplanned, qtyDiff }
   */
  function reconcile(planned, shipped) {
    var plan = {}, ship = {};
    (planned || []).forEach(function (p) { var r = lineKey(p.orderNo, p.line) + '#' + p.ec; plan[r] = { batch: p.batch, orderNo: p.orderNo, line: p.line, ec: p.ec, qty: (plan[r] ? plan[r].qty : 0) + Number(p.qty) }; });
    (shipped || []).forEach(function (s) { ship[s.ref] = (ship[s.ref] || 0) + Number(s.qty); });
    var notShipped = [], qtyDiff = [], unplanned = [];
    Object.keys(plan).forEach(function (r) {
      if (!(r in ship)) notShipped.push(plan[r]);
      else if (ship[r] !== plan[r].qty) qtyDiff.push({ ref: r, batch: plan[r].batch, plan: plan[r].qty, shipped: ship[r] });
    });
    Object.keys(ship).forEach(function (r) { if (!plan[r]) unplanned.push({ ref: r, qty: ship[r] }); });
    return { ok: !notShipped.length && !qtyDiff.length && !unplanned.length, notShipped: notShipped, unplanned: unplanned, qtyDiff: qtyDiff };
  }

  // ---------- 8. 진행 단계 ----------
  /** [id, 이름, 누가(sys/scm/field), gate] gate: hold(보류 0·이중계산) / ship(배송처리 차감 완료) */
  var STEPS = {
    jasamol: [
      ['upload', '이지어드민 주문 엑셀', 'scm'],
      ['check', '출력 전 점검표 (매칭·주소·지역코드·메모·중복)', 'sys'],
      ['approve', 'SCM 점검표 승인', 'scm', 'hold'],
      ['pick', '피킹리스트 출력', 'scm'],
      ['invoice', '이지어드민 합포·송장 출력 (1~4 → G·나머지)', 'scm'],
      ['printed', '출력 장수 확인 (현장 사진·전화)', 'field'],
      ['shipped', '배송처리 파일 → 재고 차감', 'sys', 'ship'],
      ['loaded', '적재·상차 확인', 'field']
    ],
    shopee: [
      ['upload', '쇼피 주문 엑셀', 'scm'],
      ['check', '출력 전 점검표', 'sys'],
      ['approve', '영업/해외팀·SCM 승인', 'scm', 'hold'],
      ['pick', '피킹리스트·Packing List 출력', 'scm'],
      ['awb', 'AWB 출력 (GK420d)', 'scm'],
      ['printed', '출력 장수 확인', 'field'],
      ['shipped', '배송처리 파일 → 재고 차감', 'sys', 'ship'],
      ['loaded', '이지어드민 수출 등록·배송중 확인', 'scm']
    ],
    oliveyoung: [
      ['upload', '올리브영 발주 엑셀', 'scm'],
      ['check', '점검표 + 로트 배정(유통기한 빠른 순)', 'sys'],
      ['approve', 'SCM 승인', 'scm', 'hold'],
      ['pick', '피킹리스트·납품확인서 출력', 'scm'],
      ['label', '라벨 출력 (GK420d)', 'scm'],
      ['printed', '출력 확인', 'field'],
      ['shipped', '출고 파일 → 재고 차감', 'sys', 'ship'],
      ['loaded', '납품 상차 확인', 'field']
    ],
    b2b: [
      ['upload', 'B2B·샘플·공구 주문', 'scm'],
      ['check', '출력 전 점검표', 'sys'],
      ['approve', 'SCM 승인', 'scm', 'hold'],
      ['invoice', '송장 출력', 'scm'],
      ['printed', '출력 확인', 'field'],
      ['shipped', '배송처리 파일 → 재고 차감', 'sys', 'ship'],
      ['loaded', '적재·상차 확인', 'field']
    ],
    ship: [
      ['upload', '배송처리 파일', 'scm'],
      ['deduct', '재고 차감 (로트 선입선출)', 'sys']
    ]
  };
  var CHANNELS = [['jasamol', '자사몰·스마트스토어'], ['shopee', '쇼피'], ['oliveyoung', '올리브영'], ['b2b', 'B2B·샘플·공구']];
  /** 올린 직후 시작 단계 (올리기·점검표는 서버가 바로 끝낸다) */
  function startStep(ch) { return ch === 'ship' ? 2 : 2; }

  function canAdvance(ch, stepIdx, batch) {
    var st = (STEPS[ch] || [])[stepIdx];
    if (!st) return { ok: false, why: '없는 단계' };
    if (String(batch.status || '') === '취소') return { ok: false, why: '취소된 배치예요' };
    if (st[3] === 'hold') {
      if (Number(batch.holds) > 0) return { ok: false, why: '보류 ' + batch.holds + '건이 남아 있어요 (처리하거나 이번 출고에서 빼 주세요)' };
      if (String(batch.verify) !== 'OK') return { ok: false, why: '수량 이중 계산이 맞지 않아요' };
    }
    if (st[3] === 'ship') {
      if (Number(batch.shipped) < Number(batch.outLines)) return { ok: false, why: '배송처리 파일로 차감된 줄 ' + batch.shipped + '/' + batch.outLines + ' (배송처리 파일을 올려 주세요)' };
    }
    return { ok: true };
  }

  // ---------- 9. AI 상호 검증 (합의 판정만, AI 호출은 LogiAI.gs) ----------
  /**
   * A = 규칙 엔진 답 (매칭번호 / 'NONE' 없음 / 'AMBIG' 여러 개), B = Claude, C = Gemini (매칭번호 / 'NONE' / null=응답 실패)
   * AUTO    : A = B = C (매칭번호)  → 자동 확정 (보류 건에서는 생기지 않음: A가 이미 정했으면 보류가 아님)
   * SUGGEST : B = C = 매칭번호, A는 NONE/AMBIG → FLOW로 "AI 제안 승인 요청"
   * HUMAN   : 그 밖 (불일치, 둘 다 NONE, 응답 실패) → FLOW로 "사람 판정"
   */
  function consensus(A, B, C) {
    var ok = function (x) { return x && x !== 'NONE' && x !== 'AMBIG'; };
    if (ok(A) && A === B && B === C) return { result: 'AUTO', choice: A };
    if (B == null || C == null) return { result: 'HUMAN', choice: null, why: 'AI 응답 실패' };
    if (ok(B) && B === C) {
      if (ok(A) && A !== B) return { result: 'HUMAN', choice: null, why: 'AI 둘은 ' + B + ', 규칙 엔진은 ' + A };
      return { result: 'SUGGEST', choice: B, why: 'AI 둘이 같은 매칭 제안' };
    }
    if (B === 'NONE' && C === 'NONE') return { result: 'HUMAN', choice: null, why: 'AI 둘 다 맞는 매칭 없음 (신규 매칭 필요)' };
    return { result: 'HUMAN', choice: null, why: 'AI 의견 불일치 (' + B + ' / ' + C + ')' };
  }
  /**
   * 반박 라운드에서 답을 바꿀 때: 근거에 고른 매칭번호와 그 후보의 상품명 또는 옵션 원문이 들어 있어야 유효.
   * 근거 없이 상대를 따라가면 무효 → 이전 답 유지.
   */
  function validChange(prev, next, evidence, candidates) {
    if (next === prev) return true;
    var ev = str(evidence);
    if (next === 'NONE') return ev.length >= 10;
    var c = (candidates || []).filter(function (x) { return x.no === next; })[0];
    if (!c) return false;
    if (ev.indexOf(c.no) < 0) return false;
    var bits = [c.sname, c.opt].map(str).filter(function (s) { return s.length >= 2; });
    return bits.some(function (b) { return ev.indexOf(b) >= 0 || ev.indexOf(normOpt(b)) >= 0; });
  }
  /** 후보 고르기: 같은 판매처 매칭 중 상품명·옵션 글자가 많이 겹치는 순 (AI에 보낼 목록) */
  function candidates(idx, o, n) {
    var bag = function (s) { var m = {}; normOpt(s).replace(/[^0-9a-z가-힣]/g, ' ').split(' ').forEach(function (w) { if (w.length >= 1) for (var i = 0; i + 1 < w.length + 1; i++) m[w.substr(i, 2)] = 1; }); return m; };
    var q = bag(str(o.sname) + ' ' + str(o.opt)), qn = Object.keys(q).length || 1;
    var scored = (idx.groups || []).filter(function (g) { return g.shop === str(o.shop); }).map(function (g) {
      var b = bag(g.sname + ' ' + g.opt), hit = 0; Object.keys(q).forEach(function (k) { if (b[k]) hit++; });
      return { g: g, s: hit / qn + (g.sc === code(o.sc) ? 0.5 : 0) };
    }).sort(function (a, b) { return b.s - a.s; }).slice(0, n || 15);
    return scored.map(function (x) {
      var g = x.g;
      return { no: g.no, sc: g.sc, sname: g.sname, opt: g.opt, items: g.items.map(function (it) { var e = idx.link[it.ez]; return { ez: it.ez, ec: e || '', name: (e && idx.ec[e] ? idx.ec[e].name : idx.ezName[it.ez] || ''), qty: it.qty }; }) };
    });
  }

  return {
    VERSION: VERSION, str: str, code: code, num: num, normOpt: normOpt, key: key, lineKey: lineKey, hash: hash, addDays: addDays,
    COLS: COLS, LOCAL: LOCAL, isPrivate: isPrivate, mapHeader: mapHeader, headerRow: headerRow, addrFlags: addrFlags,
    rowsFromTable: rowsFromTable, cleanRows: cleanRows, fileKey: fileKey,
    buildIndex: buildIndex, explode: explode, warnings: warnings, REASON: REASON, WARN: WARN,
    pickA: pickA, pickB: pickB, pickVerify: pickVerify,
    stock: stock, lotStock: lotStock, fefo: fefo, shipDeduct: shipDeduct, stockVerify: stockVerify, shortage: shortage, expiring: expiring,
    reorder: reorder, countDiff: countDiff, reconcile: reconcile,
    STEPS: STEPS, CHANNELS: CHANNELS, startStep: startStep, canAdvance: canAdvance,
    consensus: consensus, validChange: validChange, candidates: candidates
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = LogiCore;
