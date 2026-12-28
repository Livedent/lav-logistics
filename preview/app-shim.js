/* 테스트 사이트 틀 (app-shim) · 2026-12-28
 * 실장님 app.js 중 물류 화면이 쓰는 부분만 흉내: 사이드바·window.LA(api, run, esc, toast, ask, S)·#/logi 라우팅
 * ROUTES 표 = 실장님 Code.gs 에 넣을 물류 라우트와 같은 내용 (docs/INTEGRATION.md)
 * 모든 데이터는 가상. 새로고침해도 이 브라우저에 남고, [처음 상태로]를 누르면 예시 데이터로 돌아간다.
 */
(function () {
  'use strict';
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ROLE_KEY = 'lav-logi-preview-role';

  // ---------- Code.gs 라우트 (그대로 옮겨 붙일 표) ----------
  const READ = { logiGet: (d, c) => Logi.get(d, c), logiBatch: (d, c) => Logi.batch(d, c), logiStock: (d, c) => Logi.stockGet(d, c), logiItems: (d, c) => Logi.items(d, c), logiCountGet: (d, c) => Logi.countGet(d, c), logiReport: (d, c) => Logi.report(d, c), logiAiList: (d, c) => LogiAI.list(d, c) };
  const WRITE = { logiUpload: (d, c) => Logi.upload(d, c), logiCancel: (d, c) => Logi.cancel(d, c), logiStep: (d, c) => Logi.step(d, c), logiHold: (d, c) => Logi.holdSet(d, c), logiLedgerAdd: (d, c) => Logi.ledgerAdd(d, c), logiItemSet: (d, c) => Logi.itemSet(d, c), logiCountNew: (d, c) => Logi.countNew(d, c), logiCountSave: (d, c) => Logi.countSave(d, c), logiCountApprove: (d, c) => Logi.countApprove(d, c), logiAiRun: (d, c) => LogiAI.run(d, c), logiAiJudge: (d, c) => LogiAI.judge(d, c) };

  const ctx = () => { const u = GasShim.state().users.find(x => x.email === (localStorage.getItem(ROLE_KEY) || 'scm@lav.test')) || GasShim.state().users[0]; return { user: u, name: u.name }; };
  async function api(action, data) {
    await new Promise(r => setTimeout(r, 120)); // 서버 왕복 느낌
    const fn = READ[action] || WRITE[action];
    if (!fn) throw new Error('없는 기능: ' + action);
    const res = fn(JSON.parse(JSON.stringify(data || {})), ctx());
    if (WRITE[action]) GasShim.save();
    return JSON.parse(JSON.stringify(res == null ? null : res)); // 실제 서버처럼 JSON으로 오감
  }
  async function run(fn, btn) { if (btn) btn.disabled = true; try { return await fn(); } catch (e) { console.error(e); toast(e.message, true); return null; } finally { if (btn) btn.disabled = false; } }
  function toast(m, bad) { const t = $('#toast'); t.textContent = m; t.className = 'show' + (bad ? ' bad' : ''); clearTimeout(t._h); t._h = setTimeout(() => { t.className = ''; }, 3200); }
  // 실장님 app.js ask() 와 같은 모양·옵션
  function ask(title, o) {
    o = o || {};
    return new Promise(res => {
      const d = $('#dlg'); d.onclick = null;
      d.innerHTML = `<form method="dialog" class="dlg"><h3>${esc(title)}</h3>${o.text ? `<p class="sub">${esc(o.text)}</p>` : ''}
        ${o.input === false ? '' : o.line ? `<input class="ask-in" maxlength="80" placeholder="${esc(o.placeholder || '')}" value="${esc(o.value || '')}" autofocus>` : `<textarea rows="3" placeholder="${esc(o.placeholder || '')}">${esc(o.value || '')}</textarea>`}
        <div class="row-btn"><button value="" class="btn" formnovalidate>취소</button><button value="ok" class="btn ${o.bad ? 'bad' : 'pri'}">${esc(o.ok || '확인')}</button></div></form>`;
      d.onclose = () => { if (d.returnValue !== 'ok') return res(null); const v = o.input === false ? '' : ($('textarea', d) || $('.ask-in', d)).value.trim(); if (o.required && !v) { toast('내용을 입력해 주세요', true); return res(null); } res(v); };
      d.returnValue = ''; d.showModal(); if (o.input !== false) ($('textarea', d) || $('.ask-in', d)).focus();
    });
  }
  const S = { boot: {} };
  window.LA = { api, run, esc, toast, ask, $, $$, S, isMe: () => false };

  // ---------- 예시 데이터 (전부 가상) ----------
  const PM = {
    ec: [['TP-001', '시린이 치약 100g', '제품', '', '', '', '', 'Y'], ['TB-001', '초극세모 칫솔', '제품', '', '', '', '', 'Y'], ['MS-001', '마우스 스프레이 17ml', '제품', '', '', '', '', 'Y'], ['FL-001', '치실 50m', '제품', '', '', '', '', 'Y'], ['GL-001', '가글 250ml', '제품', '', '', '', '', 'Y'], ['GL-002', '가글 750ml', '제품', '', '', '', '', 'Y']],
    ez: [['00101', '시린이 치약'], ['00102', '초극세모 칫솔'], ['00103', '마우스 스프레이'], ['00104', '치실'], ['00105', '가글 250'], ['00106', '가글 750'], ['00199', '연결 안 된 사은품']],
    link: [['00101', 'TP-001'], ['00102', 'TB-001'], ['00103', 'MS-001'], ['00104', 'FL-001'], ['00105', 'GL-001'], ['00106', 'GL-002']],
    mt: [['M1', '자사몰', 'P100', '시린이 치약', '', '00101', '', '1'], ['M2', '자사몰', 'P200', '치약1+칫솔2 세트', '기본', '00101', '', '1'], ['M2', '자사몰', 'P200', '치약1+칫솔2 세트', '기본', '00102', '', '2'],
      ['M3', '쇼피', 'SP1', 'Mouth Spray', '2pcs', '00103', '', '2'], ['M4', '자사몰', 'P300', '치실 50m', '', '00104', '', '1'],
      ['M6', '자사몰', 'P400', '가글', '1개', '00105', '', '1'], ['M7', '자사몰', 'P400', '가글', '1개', '00106', '', '1'],
      ['M5', '자사몰', 'P500', '사은품 증정 세트', '', '00199', '', '1'], ['M8', '올리브영', 'OY1', '시린이 치약 100g', '', '00101', '', '1'], ['M9', '자사몰', 'P600', '가글 대용량', '750ml', '00106', '', '1']]
  };
  const H = ['관리번호', '주문상세번호', '판매처', '판매처 상품코드', '판매처 상품명', '판매처 옵션', '수량', '수령자명', '수령자 연락처', '수령자 주소', 'CJ지역코드', '배송메모'];
  const A = '서울특별시 가상구 가상로 12 101동 101호';
  const JASAMOL = [H,
    ['J-2001', '1', '자사몰', 'P100', '시린이 치약', '', '2', '가상일', '010-0000-0001', A, '1', ''],
    ['J-2002', '1', '자사몰', 'P200', '치약1+칫솔2 세트', '기본 (+1,000원)', '1', '가상일', '010-0000-0001', A, '1', ''],
    ['J-2003', '1', '자사몰', 'P200', '치약1+칫솔2 세트', '민트 3개입', '1', '가상이', '010-0000-0002', '경기도 가상시 가상로 34', '3', ''],
    ['J-2004', '1', '자사몰', 'P400', '가글', '1개', '2', '가상삼', '010-0000-0003', '부산광역시 가상구 가상로 56', '5', ''],
    ['J-2005', '1', '자사몰', 'P500', '사은품 증정 세트', '', '1', '가상사', '010-0000-0004', '대전광역시 가상구 가상로 78', '2', ''],
    ['J-2006', '1', '자사몰', 'P100', '시린이 치약', '', '1', '가상오', '010-0000-0005', '', '1', ''],
    ['J-2007', '1', '자사몰', 'P300', '치실 50m', '', '3', '가상육', '010-0000-0006', '광주광역시 가상구 가상로 90', '', ''],
    ['J-2008', '1', '자사몰', 'P100', '시린이 치약', '', '1', '가상칠', '010-0000-0007', '인천광역시 가상구 가상로 11', '4', '출고 보류 부탁드려요'],
    ['J-2009', '1', '자사몰', 'P900', '덴탈 여행 키트', '파우치형', '1', '가상팔', '010-0000-0008', '울산광역시 가상구 가상로 22', '6', '']];
  const SHOPEE = [['관리번호', '주문상세번호', '판매처', '판매처 상품코드', '판매처 상품명', '판매처 옵션', '수량', '수령자명', '수령자 주소'],
    ['SG-3001', '1', '쇼피', 'SP1', 'Mouth Spray', '2pcs', '3', 'Test A', 'Virtual Rd 1 Singapore 000001'], ['SG-3002', '1', '쇼피', 'SP1', 'Mouth Spray', '2pcs', '2', 'Test B', 'Virtual Rd 2 Singapore 000002']];
  const OLIVE = [['발주번호', '순번', '판매처', '판매처 상품코드', '판매처 상품명', '판매처 옵션', '발주수량'], ['OY-4001', '1', '올리브영', 'OY1', '시린이 치약 100g', '', '24']];

  function seed() {
    GasShim.reset();
    const st = GasShim.state();
    st.users = [{ email: 'scm@lav.test', name: '최성민', team: '물류(SCM) 담당', roles: [], status: 'active' }, { email: 'admin@lav.test', name: '이재명', team: '최고관리자', roles: ['admin'], status: 'active' }, { email: 'view@lav.test', name: '김열람', team: '라오 직원(보기만)', roles: [], status: 'active' }];
    Object.assign(st.cfg, { logiEditors: 'scm@lav.test', logiAdmins: 'scm@lav.test', logiReviewers: 'scm@lav.test', logiEscalate: 'admin@lav.test', logiAiOn: 'on', logiAiMax: 10, logiExpiryDays: 90 });
    Object.assign(st.props, { CLAUDE_API_KEY: 'test', GEMINI_API_KEY: 'test', APP_URL: '' });
    const pm = SpreadsheetApp.create('상품 매핑 DB (가상)');
    Object.keys(PM).forEach(k => { const t = ProdMap.TAB[k], sh = pm.insertSheet(t.name); sh.getRange(1, 1, 1, t.head.length).setValues([t.head]); const rows = PM[k].map(r => t.head.map((_, i) => r[i] == null ? '' : "'" + r[i])); sh.getRange(2, 1, rows.length, t.head.length).setValues(rows); });
    st.cfg.prodMapSheetId = pm.getId();
    const admin = { user: st.users[1] }, scm = { user: st.users[0] };
    Logi.setup();
    const C = LogiCore, day = n => new Date(Date.now() - n * 86400000).toISOString();
    // 기초 입고 20일 전 (로트·유통기한)
    const ins = [['TP-001', '시린이 치약 100g', 60, 'L-2603', '2027-03-31'], ['TP-001', '시린이 치약 100g', 40, 'L-2609', '2027-09-30'], ['TB-001', '초극세모 칫솔', 40, 'L-B1', '2028-12-31'], ['MS-001', '마우스 스프레이 17ml', 30, 'L-M1', '2027-02-20'], ['FL-001', '치실 50m', 30, 'L-F1', '2028-06-30'], ['GL-001', '가글 250ml', 6, 'L-G1', '2026-12-20'], ['GL-001', '가글 250ml', 20, 'L-G2', '2027-06-30'], ['GL-002', '가글 750ml', 12, 'L-H1', '2027-08-31']];
    Logi._.appendRows('ledger', ins.map(x => [day(20), 'IN', x[0], x[1], x[2], x[3], x[4], '[기초재고] 가상 데이터', '', '', '최성민']));
    // 지난 7일 출고 기록 (발주 알림 계산용)
    const outs = []; for (let n = 7; n >= 1; n--) { outs.push([day(n), 'OUT', 'TB-001', '초극세모 칫솔', 4, 'L-B1', '2028-12-31', '배송처리(지난 기록)', '', '', '시스템']); outs.push([day(n), 'OUT', 'TP-001', '시린이 치약 100g', 5, 'L-2603', '2027-03-31', '배송처리(지난 기록)', '', '', '시스템']); }
    Logi._.appendRows('ledger', outs);
    // 어제 마감 재고 스냅샷 (재고 이중 계산 비교용)
    const yday = Utilities.formatDate(new Date(Date.now() - 86400000), 'Asia/Seoul', 'yyyy-MM-dd');
    const led = Logi._.read('ledger').map(r => ({ at: String(r[0]), type: r[1], ec: r[2], qty: r[4] }));
    const snap = C.stock(led.filter(l => Utilities.formatDate(new Date(l.at), 'Asia/Seoul', 'yyyy-MM-dd') <= yday));
    Logi._.appendRows('snap', Object.keys(snap).sort().map(k => [yday, k, snap[k]]));
    // 품목 설정 (변경 이력에 남음)
    Logi.itemSet({ ec: 'TB-001', safety: 10, lead: 7, cover: 14, unit: 50, why: '초기 설정 (가상)' }, scm);
    Logi.itemSet({ ec: 'TP-001', safety: 20, lead: 10, cover: 14, unit: 100, why: '초기 설정 (가상)' }, scm);
    Logi.itemSet({ ec: 'MS-001', safety: 10, lead: 14, cover: 14, unit: 20, why: '초기 설정 (가상)' }, scm);
    // 배치 3개
    const up = (table, ch, title) => { const t = C.rowsFromTable(table, { kind: 'order', requireRegion: ch === 'jasamol' }); return Logi.upload({ kind: 'order', ch, title, rows: C.cleanRows(t.rows), cols: Object.keys(t.map).map(k => t.head[t.map[k]]), fileKey: t.fileKey, fileName: title + '.xlsx' }, scm); };
    const j = up(JASAMOL, 'jasamol', '자사몰 오전 1차 (예시)');
    LogiAI.run({ no: j.no }, scm);
    const s = up(SHOPEE, 'shopee', '쇼피 (예시)');
    [['', 2], ['', 3], ['', 4], ['김포 현장 전화 확인, AWB 2장 출력 사진 받음 (가상)', 5]].forEach(x => Logi.step({ no: s.no, step: x[1], memo: x[0] }, scm));
    up(OLIVE, 'oliveyoung', '올리브영 발주 (예시)');
    st.noti = st.noti.filter(n => !/상품 매핑/.test(n.title));
    GasShim.save();
    localStorage.setItem(ROLE_KEY, 'scm@lav.test');
  }

  // ---------- 화면 틀 (실장님 app.js 사이드바와 같은 클래스) ----------
  const P = { menu: 'M4 7h16M4 12h16M4 17h16', home: 'M3 11l9-8 9 8M5 10v10h14V10', link: 'M10 14a4 4 0 005.66 0l3-3a4 4 0 00-5.66-5.66l-1 1M14 10a4 4 0 00-5.66 0l-3 3a4 4 0 005.66 5.66l1-1', inbox: 'M4 13h4l2 3h4l2-3h4M4 13l2-8h12l2 8v6H4z', truck: 'M3 6h11v10H3zM14 10h4l3 3v3h-7M7 19a2 2 0 100-4 2 2 0 000 4zM17 19a2 2 0 100-4 2 2 0 000 4z', check: 'M5 12l5 5L20 7', bell: 'M6 9a6 6 0 0112 0c0 6 2 7 2 7H4s2-1 2-7zM10 20h4', book: 'M4 5a2 2 0 012-2h13v16H6a2 2 0 00-2 2zM4 5v16' };
  const icon = n => `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${P[n] || P.inbox}"/></svg>`;
  function frame() {
    const st = GasShim.state(), c = ctx();
    $('#app').innerHTML = `
      <header class="top"><button class="ic" data-x="menu" aria-label="메뉴">${icon('menu')}</button><b>라브 전자결재</b><span class="demo">테스트</span><span class="grow"></span></header>
      <div class="shell">
        <aside class="side" id="side">
          <div class="brand"><span class="logo sm">LAV</span>라브 전자결재<span class="demo">테스트</span></div>
          <a class="dashbtn" href="#/logi/today">${icon('home')}<span>대시보드<small>테스트 사이트에서는 물류만 동작</small></span></a>
          <nav><a class="off">${icon('check')}내 결재선</a>
            <a class="off">${icon('link')}상품 매핑<small class="nb">이카운트·이지어드민 매칭</small></a>
            <a class="off">${icon('inbox')}입고 현황<small class="nb">발주 대비 입고·이카운트 입력</small></a>
            <a href="#/logi/today" data-v="logi" class="on">${icon('truck')}물류<small class="nb">출고·재고</small><em class="g">NEW</em></a></nav>
          <div class="tbox"><b>테스트 도구</b>
            <label>보는 사람 <select data-x="role">${st.users.map(u => `<option value="${u.email}" ${u.email === c.user.email ? 'selected' : ''}>${esc(u.name)} · ${esc(u.team)}</option>`).join('')}</select></label>
            <div class="tl"><a href="samples/자사몰_주문_가상.csv" download>예시 주문 파일</a><a href="samples/배송처리_쇼피_가상.csv" download>예시 배송처리 파일</a></div>
            <button class="btn wide" data-x="noti">${icon('bell')} FLOW 알림 기록 <em id="noti-n">${st.noti.length}</em></button>
            <button class="btn wide" data-x="guide">${icon('book')} 테스트 순서</button>
            <button class="btn wide" data-x="reset">처음 상태로</button></div>
          <div class="me"><b>${esc(c.user.name)}</b><span>라이브오랄스 · ${esc(c.user.team)}</span><span class="sub">가상 데이터 · 서버 연결 없음</span></div>
        </aside>
        <main class="main" id="main"></main>
      </div>
      <div class="scrim" data-x="scrim"></div>`;
  }
  function boot() {
    S.boot = { me: ctx().user, logi: Logi.bootInfo(ctx()) };
    frame();
    route();
  }
  function route() {
    const h = location.hash.replace(/^#\/?/, '').split('/');
    document.body.classList.remove('drawer');
    if (h[0] !== 'logi') return location.replace('#/logi/today');
    if (!S.boot.logi) { $('#main').innerHTML = '<div class="empty" style="padding:40px">물류 화면은 라오 직원만 볼 수 있어요</div>'; return; }
    window.LogiUI.render(h[1]);
  }

  const GUIDE = [
    ['오늘', '자사몰 배치에 보류 7건·주의 1건, 쇼피는 「배송처리」 단계, 올리브영은 「SCM 승인」 단계인지 확인'],
    ['자사몰 배치', '보류 사유(매칭 없음·매칭 여러 개·연결 없음·주소 없음·지역코드 없음·보류 메모)와 주의(같은 받는 분)가 맞는지, 보류가 남아 있으면 「SCM 점검표 승인」 버튼이 막히는지'],
    ['AI 검수', '매칭 없음·여러 개 3건에 Claude·Gemini 가상 답이 붙었는지, 「승인」 하면 상품 매핑 요청번호가 생기는지 (FLOW 알림 기록에서 확인)'],
    ['보류 처리', '보류 7건을 모두 「처리」 하면 승인 버튼이 열리는지, 현장 단계는 확인 메모 없이 못 넘기는지'],
    ['배송처리', '왼쪽 「예시 배송처리 파일」을 받아 「올리기 → 배송처리」로 올리면 쇼피 배치가 차감 5/2 → 2/2가 되고, 같은 파일을 또 올리면 막히는지'],
    ['올리기', '「예시 주문 파일」을 올려 이름·연락처·주소 열이 「보내지 않는 열」로 빠지고 점검 표시만 남는지'],
    ['재고', '로트가 유통기한 빠른 순인지, 지난 로트(L-G1)·임박 로트 경고, 발주 알림(칫솔·치약) 수량이 나오는지'],
    ['실사', '새 실사 → 실사표 인쇄에 시스템 수량이 안 보이는지 → 센 수량 입력·저장 → 차이 승인 시 재고가 조정되는지'],
    ['일일 대조', '승인했지만 배송처리 안 된 줄, 재고 이중 계산 결과가 보이는지'],
    ['권한', '왼쪽 「보는 사람」을 김열람(보기만)으로 바꾸면 버튼이 사라지는지, 이재명(최고관리자)은 품목 설정을 고칠 수 있는지'],
    ['모바일', '휴대폰 폭에서 표·버튼이 깨지지 않는지']];
  function showDlg(html) { const d = $('#dlg'); d.innerHTML = `<form method="dialog" class="dlg lgx">${html}<div class="row-btn"><button class="btn pri" value="">닫기</button></div></form>`; d.onclose = null; d.showModal(); }
  document.addEventListener('click', e => {
    const t = e.target.closest('[data-x]'); if (!t) return;
    const a = t.dataset.x;
    if (a === 'menu') document.body.classList.toggle('drawer');
    if (a === 'scrim') document.body.classList.remove('drawer');
    if (a === 'reset') { ask('처음 상태로 돌릴까요?', { input: false, text: '이 브라우저에 쌓인 테스트 기록을 지우고 예시 데이터로 다시 시작해요.', ok: '처음 상태로', bad: true }).then(v => { if (v === null) return; GasShim.reset(); location.hash = '#/logi/today'; location.reload(); }); } // 새로 불러오면 빈 상태라 예시 데이터를 다시 만듦
    if (a === 'noti') { const n = GasShim.state().noti; showDlg(`<h3>FLOW 알림 기록 ${n.length}건</h3><p class="sub">실제 운영에서는 FLOW 「본사 물류 검수방」 담당자에게 가는 알림이에요. 고객 정보 없이 배치·주문번호만 보냅니다.</p><div class="nlist">${n.map(x => `<div><b>${esc(x.title)}</b><small>${esc(x.via)} → ${esc(x.to)} · ${esc(new Date(x.at).toLocaleString('ko-KR'))}</small><pre>${esc(x.text)}</pre></div>`).join('') || '<p class="sub">아직 없음</p>'}</div>`); }
    if (a === 'guide') showDlg(`<h3>테스트 순서</h3><p class="sub">예시 데이터는 모두 가상이에요. 이상한 점은 화면 이름과 함께 메모해 주세요.</p><ol class="glist">${GUIDE.map(g => `<li><b>${esc(g[0])}</b> ${esc(g[1])}</li>`).join('')}</ol>`);
  });
  document.addEventListener('change', e => { if (e.target.matches('[data-x="role"]')) { localStorage.setItem(ROLE_KEY, e.target.value); boot(); toast(ctx().user.name + ' 화면으로 바꿨어요'); } });
  window.addEventListener('hashchange', route);
  window.onLogiNoti = () => { const el = $('#noti-n'); if (el) el.textContent = GasShim.state().noti.length; };

  if (!GasShim.state().users.length) seed();
  boot();
})();
