/* 테스트 사이트용 Apps Script 흉내 (gas-shim) · 2026-12-28
 * 실제 서버 코드(Logi.gs · LogiAI.gs · LogiCore.gs)를 고치지 않고 브라우저에서 그대로 돌리기 위한 가짜 환경.
 *  - SpreadsheetApp: 브라우저 저장소(localStorage)에 시트를 흉내 냄 → '물류 DB' 시트 구조 그대로
 *  - Db / Org / ProdMap / Notify: 실장님 원본의 같은 이름 함수 중 물류가 쓰는 것만 흉내 (가상 데이터)
 *  - UrlFetchApp: Claude·Gemini 대신 가짜 검수자 2명 (글자 겹침으로 고름. 실제 AI 아님)
 *  - Notify.flowSend: FLOW로 보내지 않고 화면 오른쪽 아래 'FLOW 알림' 기록에 쌓음
 * 실제 운영에는 이 파일을 쓰지 않는다 (실장님 Code.gs·Db.gs·Org.gs·ProdMap.gs·Notify.gs 가 대신함).
 */
(function (g) {
  'use strict';
  const KEY = 'lav-logi-preview-v2';
  let ST = load();
  function blank() { return { books: {}, cfg: {}, props: {}, users: [], noti: [], reqs: [], seq: 0 }; }
  function load() { try { return JSON.parse(localStorage.getItem(KEY)) || blank(); } catch (e) { return blank(); } }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(ST)); } catch (e) { console.warn('저장 실패', e); } }

  // ---------- SpreadsheetApp ----------
  function Range(sh, r, c, nr, nc) { this.sh = sh; this.r = r; this.c = c; this.nr = nr || 1; this.nc = nc || 1; }
  Range.prototype.getValues = function () {
    const d = this.sh._d(), out = [];
    for (let i = 0; i < this.nr; i++) { const row = d[this.r - 1 + i] || [], o = []; for (let j = 0; j < this.nc; j++) { const v = row[this.c - 1 + j]; o.push(v == null ? '' : v); } out.push(o); }
    return out;
  };
  Range.prototype.getDisplayValues = function () { return this.getValues().map(r => r.map(v => String(v))); };
  Range.prototype.setValues = function (vals) {
    const d = this.sh._d();
    vals.forEach((row, i) => {
      const ri = this.r - 1 + i; while (d.length <= ri) d.push([]);
      row.forEach((v, j) => {
        // 진짜 시트처럼: 앞의 ' 는 '글자로 두기' 표시라 값에서 빠지고, 숫자 글자는 숫자가 된다
        if (typeof v === 'string' && v[0] === "'") v = v.slice(1);
        else if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) && !/^0\d/.test(v) && v.length < 9) v = Number(v);
        d[ri][this.c - 1 + j] = v;
      });
    });
    return this;
  };
  ['setFontWeight', 'setBackground', 'setNumberFormat'].forEach(k => { Range.prototype[k] = function () { return this; }; });
  function Sheet(book, name) { this.book = book; this.name = name; }
  Sheet.prototype._d = function () { return ST.books[this.book].sheets[this.name]; };
  Sheet.prototype.getName = function () { return this.name; };
  Sheet.prototype.getLastRow = function () { const d = this._d(); let n = d.length; while (n && !(d[n - 1] || []).some(v => v !== '' && v != null)) n--; return n; };
  Sheet.prototype.getRange = function (r, c, nr, nc) { return new Range(this, r, c, nr, nc); };
  Sheet.prototype.getDataRange = function () { const d = this._d(); return new Range(this, 1, 1, d.length, Math.max(0, ...d.map(r => r.length))); };
  Sheet.prototype.setFrozenRows = function () { };
  function Book(id) { this.id = id; }
  Book.prototype.getId = function () { return this.id; };
  Book.prototype.getSheetByName = function (n) { return ST.books[this.id].sheets[n] ? new Sheet(this.id, n) : null; };
  Book.prototype.insertSheet = function (n) { ST.books[this.id].sheets[n] = []; return new Sheet(this.id, n); };
  Book.prototype.deleteSheet = function (sh) { delete ST.books[this.id].sheets[sh.name]; };
  Book.prototype.getSheets = function () { return Object.keys(ST.books[this.id].sheets).map(n => new Sheet(this.id, n)); };
  g.SpreadsheetApp = {
    create(name) { const id = 'book' + (++ST.seq); ST.books[id] = { name, sheets: { Sheet1: [] } }; return new Book(id); },
    openById(id) { if (!ST.books[id]) throw new Error('시트 없음: ' + id); return new Book(id); }
  };

  // ---------- Utilities ----------
  g.Utilities = {
    formatDate(d, tz, fmt) {
      const k = new Date(d.getTime() + 9 * 3600000), p = n => String(n).padStart(2, '0');
      const T = { yyyy: k.getUTCFullYear(), yy: String(k.getUTCFullYear()).slice(2), MM: p(k.getUTCMonth() + 1), dd: p(k.getUTCDate()), HH: p(k.getUTCHours()), mm: p(k.getUTCMinutes()), ss: p(k.getUTCSeconds()) };
      return fmt.replace(/yyyy|yy|MM|dd|HH|mm|ss|'[^']*'/g, m => m[0] === "'" ? m.slice(1, -1) : T[m]);
    },
    parseCsv(s) { return s.split(/\r?\n/).filter(Boolean).map(l => l.split(',')); }
  };
  g.LockService = { getScriptLock: () => ({ tryLock: () => true, releaseLock() { } }) };
  g.ScriptApp = { getProjectTriggers: () => [], deleteTrigger() { }, newTrigger: () => { throw new Error('테스트 사이트에서는 트리거 없음'); } };
  g.DriveApp = { getFileById: () => ({ moveTo() { }, setTrashed() { } }), getFolderById: () => { throw new Error('테스트 사이트에서는 드라이브 없음'); } };
  g.MimeType = { GOOGLE_SHEETS: 'application/vnd.google-apps.spreadsheet' };
  g.MailApp = { sendEmail(to, title, text) { noti('메일', to, title, text); } };

  // ---------- 실장님 원본 공통 함수 흉내 (Code.gs) ----------
  g.err_ = (code, msg) => { const e = new Error(msg || code); e.code = code; return e; };
  g.nowIso_ = () => new Date().toISOString();
  g.prop_ = k => ST.props[k] || '';

  // ---------- Db / Org ----------
  g.Db = {
    cfg: (k, d) => (k in ST.cfg ? ST.cfg[k] : d),
    setCfg: (k, v) => { ST.cfg[k] = v; },
    one: (t, f, v) => ST.users.find(u => u[f] === v) || null,
    rows: () => ST.users.slice()
  };
  g.Org = { isGuest: u => !!(u && u.guest), has: (u, r) => !!(u && u.roles && u.roles.indexOf(r) >= 0) };

  // ---------- Notify (FLOW) ----------
  function noti(via, to, title, text, url) { ST.noti.unshift({ at: new Date().toISOString(), via, to, title, text, url: url || '' }); ST.noti = ST.noti.slice(0, 100); if (g.onLogiNoti) g.onLogiNoti(); }
  g.Notify = { flowSend(u, title, text, url) { noti('FLOW', u.name, title, text, url); return { ok: true }; } };

  // ---------- ProdMap (상품 매핑 DB 시트 구조만) ----------
  g.ProdMap = {
    TAB: {
      ec: { name: '이카운트 품목', head: ['품목코드', '품목명', '구분', '그룹1', '그룹2', '그룹3', '바코드', '사용'] },
      ez: { name: '이지어드민 상품', head: ['상품코드', '상품명', '공급처', '바코드', '연동코드', '등록일', '품절'] },
      mt: { name: '매칭', head: ['매칭번호', '판매처', '판매처 상품코드', '판매처 상품명', '판매처 옵션', '상품코드', '상품명', '수량'] },
      link: { name: '상품 연결표', head: ['이지어드민 상품코드', '이카운트 품목코드'] }
    },
    ok: c => !!(c && c.user && !c.user.guest),
    reqSave(d, c) {
      const id = 'REQ-' + String(ST.reqs.length + 1).padStart(3, '0');
      ST.reqs.push({ id, at: new Date().toISOString(), by: c.user.name, d });
      noti('상품 매핑', 'SCM', '[상품 매핑] 신규 매칭 요청 ' + id, d.shop + ' ' + d.shopCode + ' ' + d.shopName + ' / ' + d.shopOpt + '\n구성: ' + d.items.map(i => i.ez + ' x' + i.qty).join(' + ') + '\n' + d.memo);
      return { reqId: id };
    }
  };

  // ---------- UrlFetchApp: 가짜 AI 검수자 2명 ----------
  const bag = s => { const m = {}; String(s).toLowerCase().replace(/[^0-9a-z가-힣]/g, ' ').split(' ').forEach(w => { for (let i = 0; i + 1 < w.length + 1; i++) m[w.substr(i, 2)] = 1; }); return m; };
  const sim = (a, b) => { const A = bag(a), B = bag(b), ka = Object.keys(A); if (!ka.length) return 0; return ka.filter(k => B[k]).length / ka.length; };
  function fakeJudge(text, who) {
    const o = JSON.parse((text.match(/주문 줄\n(\{.*\})/) || [0, '{}'])[1]);
    const cands = []; text.replace(/^(\S+): (.*?) \/ (.*?) \/ (.*)$/gm, (m, no, sname, opt) => { cands.push({ no, sname, opt }); });
    const q = (o['상품명'] || '') + ' ' + (o['옵션'] || '');
    const th = who === 'B' ? 0.55 : 0.45; // 두 검수자 기준이 조금 달라 의견이 갈리기도 함
    let best = null, bs = 0; cands.forEach(c => { const s = sim(q, c.sname + ' ' + c.opt); if (s > bs) { bs = s; best = c; } });
    let choice = best && bs >= th ? best.no : 'NONE';
    let ev = best && choice !== 'NONE' ? `${best.no} 후보의 상품명 "${best.sname}"이 주문 상품명과 비슷함 (겹침 ${Math.round(bs * 100)}%)` : '후보 중 같은 상품·구성이 확실한 것이 없음';
    const other = text.match(/다른 검수자의 답: (\S+)/);
    if (other && choice === 'NONE' && other[1] !== 'NONE') { const c = cands.find(x => x.no === other[1]); if (c && sim(q, c.sname + ' ' + c.opt) >= 0.35) { choice = c.no; ev = `다시 보니 ${c.no} 후보의 상품명 "${c.sname}"이 주문과 같은 상품으로 보임`; } }
    return JSON.stringify({ choice, evidence: ev });
  }
  g.UrlFetchApp = {
    fetchAll(reqs) {
      return reqs.map(r => {
        const p = JSON.parse(r.payload), claude = /anthropic/.test(r.url);
        const text = claude ? p.messages[0].content : p.contents[0].parts[0].text;
        const ans = fakeJudge(text, claude ? 'B' : 'C');
        const body = claude ? { content: [{ text: ans }] } : { candidates: [{ content: { parts: [{ text: ans }] } }] };
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify(body) };
      });
    }
  };

  g.GasShim = { state: () => ST, save, reset() { localStorage.removeItem(KEY); ST = blank(); }, noti };
})(window);
