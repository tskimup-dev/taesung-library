/**
 * 태성 도서관 – Google Apps Script 백엔드
 * 1) 아래 INITIAL_PIN 을 원하는 관리자 PIN(4자리 이상)으로 바꾸고 저장
 * 2) 위쪽 함수 선택에서 setup 을 고르고 [실행] → 권한 허용
 * 3) [배포] → 새 배포 → 웹 앱 (실행: 나 / 액세스: 모든 사용자)
 */
const INITIAL_PIN = '0000';

const TZ = 'Asia/Seoul', LOAN_DAYS = 30, APPROVED = ['승인', '주문완료', '입고완료'];
const SHEETS = {
  books:    ['id','no','title','author','pub','note','isbn','at','cat'],
  loans:    ['id','bookId','bookNo','bookTitle','name','code','loanAt','due','returnAt','returnBy','returnByName'],
  requests: ['id','title','author','pub','link','price','qty','name','code','at','period','status','paid','bookId','bookIds','at_승인','at_주문완료','at_입고완료','at_반려','at_신청','history'],
  resetlog: ['id','at','kind','name','email','loans','reqs'],
  staff:    ['id','name','email','at'],
  boards:   ['id','code','name','seed','at','cat','cells','ev'],
  submits:  ['id','code','name','at','title','lines','filled','prize','board','paid','paidAt','paidBy','ev','hist','rej','rejAt','rejBy','rejWhy']
};
const LABELS = {
  books:    ['ID','도서번호','도서명','저자','출판사','비고','ISBN','등록일시','분야'],
  loans:    ['ID','도서ID','도서번호','도서명','대출자','본인코드','대출일시','반납예정일','반납일시','반납구분','반납처리 관리자'],
  requests: ['ID','도서명','저자','출판사','교보문고 링크','정가(1권)','권수','신청자','본인코드','신청일시','신청기간','상태','실제 구입가','장서ID','장서ID 목록','구매확정일시','주문완료일시','입고완료일시','반려일시','검토중 복귀일시','처리 이력'],
  resetlog: ['ID','일시','구분','초기화한 사람','이메일','삭제한 대출','삭제한 신청'],
  staff:    ['ID','이름','이메일','등록일시'],
  boards:   ['ID','본인코드','이름','배치값','재조합일시','분야','칸(도서번호)','이벤트'],
  submits:  ['ID','본인코드','이름','제출일시','이벤트 이름','빙고 줄','채운 칸','상품(원)','빙고판','지급','지급일시','지급 처리','이벤트','이전 제출 이력','반려','반려일시','반려 처리','반려 사유']
};
const TAB = { books:'장서', loans:'대출', requests:'신청', resetlog:'초기화기록', staff:'임직원', boards:'빙고판', submits:'빙고제출', config:'설정' };
/* 빙고 이벤트: 반기 단위 (예: 2027H1 = 2027 상반기). 예전 기록(이벤트 칸이 빈 것)은 2027H1로 봐요. */
const LEG_EV = '2027H1';
const evOk = id => /^\d{4}H[12]$/.test(String(id || ''));
// 모든 사람 빙고판에 같은 자리로 고정되는 책 [칸(0~24), 도서번호, 분야]
const FIX_DEF = [[0, 14, '과학사'], [9, 4, '경제'], [12, 60, '우주 과학'], [21, 54, '인류사']];
function evConf(id) {
  const y = +String(id).slice(0, 4), h = String(id).slice(-1);
  const d = { title: y + ' ' + (h === '1' ? '상반기' : '하반기') + ' 독서 빙고', start: y + (h === '1' ? '-01-01' : '-07-01'), end: y + (h === '1' ? '-06-30' : '-12-31'), fixed: FIX_DEF };
  let m = {}; try { m = JSON.parse(cfgGet().bingoEvents || '{}'); } catch (e) {}
  if (m[id]) return Object.assign(d, m[id]);
  if (id === LEG_EV) { try { const b = JSON.parse(cfgGet().bingo || '{}'); if (b.start) return Object.assign(d, b); } catch (e) {} }
  return d;
}
const evOf = r => r.ev || LEG_EV;
/* 빙고 분야 (도서번호 기준). 새로 등록한 책은 분야 없음 → 무작위 섞기에만 들어가요. */
const CATS = {"소설": [1, 11, 12, 13, 16, 17, 34, 38, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 52, 53, 56, 61, 63, 64, 66, 68, 73, 74, 76, 77, 80, 81, 83, 84, 85, 86, 92, 95, 96, 97, 98, 100, 101, 105, 109, 111, 112, 116, 117, 118, 122, 125, 126, 127, 128, 129, 130, 132, 133, 134, 135, 136, 137, 138, 139, 140], "에세이": [30, 36, 39, 70, 79, 91, 93, 102, 108], "인문": [10, 18, 23, 24, 25, 29, 31, 51, 58, 59, 62, 110, 131], "역사": [3, 54, 55, 57, 94, 99], "경제": [2, 4, 6, 7, 15, 27, 75, 82, 114, 120], "과학기술": [5, 14, 26, 32, 35, 37, 60, 65, 71, 78, 106, 107, 115, 119], "자기계발": [8, 9, 19, 20, 21, 22, 28, 33, 67, 69, 72, 87, 88, 89, 90, 103, 104, 113, 121, 123, 124]};
const CAT_OF = (() => { const m = {}; Object.keys(CATS).forEach(k => CATS[k].forEach(n => m[n] = k)); return m; })();
// 분야: 장서 시트의 '분야' 열이 있으면 그것, 없으면 기존 140권 목록
const bookCat = b => (b.cat && CATS[b.cat] ? b.cat : CAT_OF[b.no] || '');
const needCat = v => { if (!CATS[v]) throw new Error('분야를 목록에서 골라 주세요.'); return v; };
const TIME = new Set(['rejAt','paidAt','at','loanAt','returnAt','at_승인','at_주문완료','at_입고완료','at_반려','at_신청']);
const NUM = new Set(['lines','filled','prize','no','bookNo','price','qty','paid','loans','reqs']);

/* ---------- 시트 도우미 ---------- */
function sh(name) {
  const ss = SpreadsheetApp.getActive();
  let s = ss.getSheetByName(TAB[name]);
  if (!s) {
    s = ss.insertSheet(TAB[name]);
    s.getRange('A:Z').setNumberFormat('@');
    if (name === 'config') s.getRange(1, 1, 1, 2).setValues([['항목', '값']]);
    else s.getRange(1, 1, 1, LABELS[name].length).setValues([LABELS[name]]);
    s.getRange(1, 1, 1, 26).setFontWeight('bold');
    s.setFrozenRows(1);
  }
  return s;
}
const fmtT = ms => ms ? Utilities.formatDate(new Date(+ms), TZ, 'yyyy-MM-dd HH:mm:ss') : '';
function parseT(v) {
  if (v === '' || v == null) return null;
  if (v instanceof Date) return v.getTime();
  const s = String(v).trim(); if (!s) return null;
  return new Date((s.length <= 10 ? s + ' 00:00:00' : s).replace(' ', 'T') + '+09:00').getTime();
}
function rows(name) {
  const s = sh(name), n = s.getLastRow(), cols = SHEETS[name];
  if (n < 2) return [];
  return s.getRange(2, 1, n - 1, cols.length).getValues().map((r, i) => {
    const o = { _row: i + 2 };
    cols.forEach((c, j) => {
      let v = r[j];
      if (TIME.has(c)) v = parseT(v);
      else if (NUM.has(c)) v = (v === '' || v == null) ? null : Number(String(v).replace(/,/g, ''));
      else if (c === 'bookIds') v = v ? String(v).split(',') : [];
      else if (v instanceof Date) v = Utilities.formatDate(v, TZ, c === 'period' ? 'yyyy-MM' : 'yyyy-MM-dd');
      else v = String(v);
      o[c] = v;
    });
    return o;
  }).filter(o => o.id);
}
const toRow = (name, o) => SHEETS[name].map(c => {
  const v = o[c];
  if (v == null || v === '') return '';
  if (TIME.has(c)) return fmtT(v);
  if (c === 'bookIds') return (v || []).join(',');
  return String(v);
});
const insert = (name, o) => sh(name).appendRow(toRow(name, o));
function update(name, id, patch) {
  const o = rows(name).find(x => x.id === id);
  if (!o) throw new Error('해당 항목을 찾지 못했어요. 새로고침해 주세요.');
  Object.assign(o, patch);
  sh(name).getRange(o._row, 1, 1, SHEETS[name].length).setValues([toRow(name, o)]);
  return o;
}
function remove(name, id) { const o = rows(name).find(x => x.id === id); if (o) sh(name).deleteRow(o._row); }
function cfgGet() {
  const s = sh('config'), n = s.getLastRow(), o = {};
  if (n >= 2) s.getRange(2, 1, n - 1, 2).getValues().forEach(([k, v]) => { if (k) o[k] = String(v); });
  return { maxLoans: +o.maxLoans || 5, annualLimit: o.annualLimit !== undefined && o.annualLimit !== '' ? +o.annualLimit : 100000, reqOpen: o.reqOpen || 'auto', bingo: o.bingo || '', bingoEvents: o.bingoEvents || '' };
}
function cfgSet(patch) {
  const s = sh('config'), n = s.getLastRow(), vals = n >= 2 ? s.getRange(2, 1, n - 1, 1).getValues().map(r => r[0]) : [];
  Object.keys(patch).forEach(k => {
    const i = vals.indexOf(k);
    if (i >= 0) s.getRange(i + 2, 2).setValue(String(patch[k]));
    else { s.appendRow([k, String(patch[k])]); vals.push(k); }
  });
}
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const today = () => Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
const plusDays = n => Utilities.formatDate(new Date(Date.now() + n * 864e5), TZ, 'yyyy-MM-dd');
const yearOf = ms => +Utilities.formatDate(new Date(ms), TZ, 'yyyy');
const hex = bytes => bytes.map(b => ('0' + (b & 255).toString(16)).slice(-2)).join('');
const sha = s => hex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8));

/* ---------- 규칙 ---------- */
function periodOf(y, m) {
  const f = new Date(Date.UTC(y, m, 1)); y = f.getUTCFullYear(); m = f.getUTCMonth();
  const d = 1 + (8 - f.getUTCDay()) % 7, iso = x => x.toISOString().slice(0, 10);
  return { key: y + '-' + ('0' + (m + 1)).slice(-2), start: iso(new Date(Date.UTC(y, m, d))), end: iso(new Date(Date.UTC(y, m, d + 6))) };
}
function periodNow() {
  const t = today(), [y, m] = t.split('-').map(Number), cur = periodOf(y, m - 1), o = cfgGet().reqOpen;
  return { open: o === 'open' || (o === 'auto' && t >= cur.start && t <= cur.end), cur };
}
const amt = r => (+r.price || 0) * (+r.qty || 1);
function approvedSum(code, y, reqs) { return (reqs || rows('requests')).filter(r => r.code === code && yearOf(r.at) === y && APPROVED.indexOf(r.status) >= 0).reduce((s, r) => s + amt(r), 0); }
function nextNo() { return rows('books').reduce((m, b) => Math.max(m, +b.no || 0), 0) + 1; }
const DOMAIN = '@rndhelp.co.kr';
const LBL = { '신청': '검토 중', '승인': '구매확정', '주문완료': '주문완료', '입고완료': '입고완료', '반려': '반려', '신청취소': '신청취소' };
const hist = (r, text, by) => (r.history ? r.history + '\n' : '') + fmtT(Date.now()).slice(0, 16) + ' ' + text + (by ? ' (' + by + ')' : '');
function companyEmail(v) {
  const id = String(v || '').trim().toLowerCase().replace(/@.*$/, '').replace(/[^a-z0-9._-]/g, '');
  if (!id) throw new Error('회사 이메일 아이디를 입력하세요.');
  return id + DOMAIN;
}
/** 로그인한 사람 확인: 임직원 명단이 있으면 이름과 이메일이 일치해야 함 */
function who(q) {
  const name = need(q.me_name || q.name, '먼저 로그인하세요.'), email = companyEmail(q.me_email || '');
  const staff = rows('staff');
  if (staff.length && !staff.some(s => s.name.trim() === name && s.email.toLowerCase() === email)) throw new Error('로그인 명단과 이름·이메일이 일치하지 않아요. 관리자에게 문의하세요.');
  return { name, email, code: sha('ts|' + name + '|' + email).slice(0, 16) };
}
function need(v, msg) { if (v === undefined || v === null || String(v).trim() === '') throw new Error(msg); return String(v).trim(); }

/* ---------- 관리자 PIN (스크립트 속성에 해시로 저장) ---------- */
const props = () => PropertiesService.getScriptProperties();
function setPinValue(pin) { const salt = uid(); props().setProperties({ pinSalt: salt, pinHash: sha(salt + ':' + pin) }); }
function checkPin(pin) {
  const p = props().getProperties();
  if (!p.pinHash) throw new Error('관리자 PIN이 없어요. 스크립트 편집기에서 setup 을 실행하세요.');
  if (!pin || sha(p.pinSalt + ':' + pin) !== p.pinHash) throw new Error('PIN이 맞지 않아요.');
}

/* ---------- 요청 처리 ---------- */
const ADMIN = ['staffList','staffSave','staffDelete','adminLogin','adminReturn','saveBook','deleteBook','undoReceive','reqStatus','reqPrice','reqPaid','registerFromReq','saveCfg','saveBingo','bingoPaid','bingoReject','bingoSettle','importLoans','changePin','resetData'];
const API = {
  load: () => ({}),
  bingoSubmit(q) {
    const { name, code } = who(q);
    if (!evOk(q.ev)) throw new Error('이벤트를 확인하지 못했어요. 새로고침해 주세요.');
    const ev = q.ev, b = evConf(ev);
    const today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
    if (b.end) { const gr = +b.grace > 0 ? +b.grace : 30, last = Utilities.formatDate(new Date(parseT(b.end) + gr * 864e5), TZ, 'yyyy-MM-dd'); if (today > last) throw new Error('제출 기간이 지났어요. (종료일로부터 ' + gr + '일까지)');
      if (b.end && today < b.end) throw new Error('이벤트 마지막 날(' + b.end + ')부터 제출할 수 있어요.'); }
    let board; try { board = JSON.parse(q.board || ''); } catch (e) { throw new Error('빙고판을 읽지 못했어요.'); }
    if (!Array.isArray(board) || board.length !== 25) throw new Error('빙고판을 읽지 못했어요.');
    const rec = { name, at: Date.now(), title: String(q.title || b.title || '').slice(0, 40), lines: Math.max(0, Math.min(12, +q.lines || 0)), filled: Math.max(0, Math.min(25, +q.filled || 0)), prize: Math.max(0, +q.prize || 0), board: JSON.stringify(board).slice(0, 5000) };
    const cur = rows('submits').find(x => x.code === code && evOf(x) === ev);
    if (cur && !cur.rej) throw new Error('이미 제출했어요. 제출은 한 번만 할 수 있어요. (관리자가 반려한 경우에만 다시 제출할 수 있어요.)');
    if (cur && cur.paid === '지급') throw new Error('이미 상품을 받아서 다시 제출할 수 없어요.');
    if (cur) { let hs = []; try { hs = JSON.parse(cur.hist || '[]'); } catch (e) {} hs.push(Object.assign({ at: fmtT(cur.at), lines: cur.lines, filled: cur.filled, prize: cur.prize }, cur.rej ? { rej: cur.rejWhy || '반려' } : {})); update('submits', cur.id, Object.assign(rec, { ev, rej: '', rejAt: '', rejBy: '', rejWhy: '', hist: JSON.stringify(hs.slice(-30)) })); } else insert('submits', Object.assign({ id: uid(), code, paid: '', ev }, rec));
    return { msg: '빙고판을 관리자에게 제출했어요. (' + rec.lines + '빙고)' };
  },
  importLoans(q) {
    let list; try { list = JSON.parse(q.rows || '[]'); } catch (e) { throw new Error('가져올 내용을 읽지 못했어요.'); }
    if (!Array.isArray(list) || !list.length) throw new Error('가져올 기록이 없어요.');
    const day = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? String(s) : '';
    const books = rows('books'), byNo = {}; books.forEach(b => byNo[String(b.no)] = b);
    const staff = rows('staff'), byName = {}; staff.forEach(s => byName[s.name.trim()] = s);
    const loans = rows('loans'), keys = new Set(loans.map(l => l.bookNo + '|' + l.name + '|' + Utilities.formatDate(new Date(l.loanAt), TZ, 'yyyy-MM-dd')));
    const active = new Set(loans.filter(l => !l.returnAt).map(l => l.bookId));
    const out = [], noBook = [], conflict = [], unmatched = new Set(); let dup = 0, bad = 0;
    list.slice().sort((a, b) => String(a.loan).localeCompare(String(b.loan))).forEach(r => {
      const name = String(r.name || '').trim(), loan = day(r.loan), ret = day(r.ret), b = byNo[String(r.no)];
      if (!name || !loan) { bad++; return; }
      if (!b) { noBook.push(r.no + '번'); return; }
      const k = b.no + '|' + name + '|' + loan; if (keys.has(k)) { dup++; return; }
      if (!ret && active.has(b.id)) { conflict.push(b.no + '번 ' + name); return; }
      const s = byName[name]; if (!s && staff.length) unmatched.add(name);
      const email = s ? s.email.toLowerCase() : '';
      keys.add(k); if (!ret) active.add(b.id);
      out.push({ id: uid(), bookId: b.id, bookNo: b.no, bookTitle: b.title, name, code: sha('ts|' + name + '|' + email).slice(0, 16), loanAt: parseT(loan), due: day(r.due) || Utilities.formatDate(new Date(parseT(loan) + LOAN_DAYS * 864e5), TZ, 'yyyy-MM-dd'), returnAt: ret ? parseT(ret) : '', returnBy: ret ? '기록 이관' : '' });
    });
    const sum = { total: list.length, add: out.length, ret: out.filter(o => o.returnAt).length, act: out.filter(o => !o.returnAt).length, dup, bad, noBook, conflict, unmatched: [...unmatched] };
    if (q.dry) return { msg: '', extra: { imp: sum } };
    if (out.length) { const s = sh('loans'); s.getRange(s.getLastRow() + 1, 1, out.length, SHEETS.loans.length).setValues(out.map(o => toRow('loans', o))); }
    return { msg: '대출 기록 ' + out.length + '건을 가져왔어요.', extra: { imp: sum } };
  },
  bingoSettle(q) {
    if (!evOk(q.ev)) throw new Error('이벤트를 확인하지 못했어요.');
    let m = {}; try { m = JSON.parse(cfgGet().bingoEvents || '{}'); } catch (e) {}
    m[q.ev] = Object.assign({}, m[q.ev], { settled: !!q.on, settledAt: q.on ? fmtT(Date.now()) : '', settledBy: q.on ? who(q).name : '' });
    cfgSet({ bingoEvents: JSON.stringify(m) });
    return { msg: q.on ? '정산 완료로 표시했어요.' : '정산 완료를 취소했어요.' };
  },
  bingoPaid(q) {
    const s = rows('submits').find(x => x.id === q.id); if (!s) throw new Error('없는 제출이에요.');
    const by = who(q).name;
    if (q.paid && s.rej) throw new Error('반려된 제출은 지급할 수 없어요. 반려를 먼저 취소해 주세요.');
    update('submits', s.id, q.paid ? { paid: '지급', paidAt: Date.now(), paidBy: by } : { paid: '', paidAt: '', paidBy: '' });
    return { msg: q.paid ? s.name + '님 상품 지급 완료로 표시했어요.' : s.name + '님 지급 표시를 취소했어요.' };
  },
  bingoReject(q) {
    const s = rows('submits').find(x => x.id === q.id); if (!s) throw new Error('없는 제출이에요.');
    const by = who(q).name;
    if (!q.on) { update('submits', s.id, { rej: '', rejAt: '', rejBy: '', rejWhy: '' }); return { msg: s.name + '님 제출 반려를 취소했어요.' }; }
    if (s.paid === '지급') throw new Error('이미 상품을 지급한 제출이에요. 지급 완료를 먼저 취소해 주세요.');
    const why = String(q.why || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
    if (!why) throw new Error('반려 사유를 적어 주세요.');
    update('submits', s.id, { rej: '반려', rejAt: Date.now(), rejBy: by, rejWhy: why });
    return { msg: s.name + '님 제출을 반려했어요. 직원 화면에 사유가 보여요.' };
  },
  bingoShuffle(q) {
    const { name, code } = who(q);
    if (!evOk(q.ev)) throw new Error('이벤트를 확인하지 못했어요. 새로고침해 주세요.');
    const ev = q.ev, b = evConf(ev);
    const today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
    if (b.end && today > b.end) throw new Error('이벤트가 끝나서 빙고판을 섞을 수 없어요.');
    const cur = rows('boards').find(x => x.code === code && evOf(x) === ev);
    if (cur && cur.at && Utilities.formatDate(new Date(cur.at), TZ, 'yyyy-MM-dd') === today) throw new Error('빙고판은 하루에 한 번만 다시 섞을 수 있어요. 내일 다시 해 주세요.');
    const cat = CATS[q.cat] ? q.cat : '';
    const mix = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t; } return a; };
    const F = (Array.isArray(b.fixed) ? b.fixed : FIX_DEF).filter(x => x[0] >= 0 && x[0] < 25 && x[1]), fn = F.map(x => String(x[1])), free = 25 - F.length;
    const BK = rows('books').filter(x => x.no != null && fn.indexOf(String(x.no)) < 0), nos = BK.map(x => x.no), CM = {}; BK.forEach(x => CM[x.no] = bookCat(x));
    const mine = mix(nos.filter(n => cat && CM[n] === cat)), rest = mix(nos.filter(n => !(cat && CM[n] === cat)));
    if (nos.length < free) throw new Error('장서가 부족해서 빙고판을 만들 수 없어요.');
    const pick = mix(mine.slice(0, free).concat(rest.slice(0, free - Math.min(free, mine.length))));
    const cells = []; for (let i = 0; i < 25; i++) { const f = F.find(x => +x[0] === i); cells.push(f ? f[1] : pick.shift()); }
    const patch = { name, seed: uid(), at: Date.now(), cat: cat || '무작위', cells: cells.join(','), ev };
    if (cur) update('boards', cur.id, patch); else insert('boards', Object.assign({ id: uid(), code }, patch));
    const fill = cat && mine.length < free ? ' ' + cat + ' 분야가 ' + mine.length + '권뿐이라 나머지 ' + (free - mine.length) + '칸은 무작위로 채웠어요.' : '';
    return { msg: (cat ? cat + ' 분야로' : '무작위로') + ' 빙고판을 새로 만들었어요.' + fill };
  },

  borrow(q) {
    const { name, code } = who(q);
    const b = rows('books').find(x => x.id === q.bookId); if (!b) throw new Error('없는 도서예요.');
    const loans = rows('loans'), act = loans.filter(l => !l.returnAt);
    if (act.some(l => l.bookId === b.id)) throw new Error('이미 대출 중인 도서예요.');
    if (act.filter(l => l.code === code).length >= cfgGet().maxLoans) throw new Error('1인 최대 ' + cfgGet().maxLoans + '권까지 대출할 수 있어요.');
    insert('loans', { id: uid(), bookId: b.id, bookNo: b.no, bookTitle: b.title, name, code, loanAt: Date.now(), due: plusDays(LOAN_DAYS) });
    return { msg: '「' + b.title + '」 대출 완료 · ' + plusDays(LOAN_DAYS) + '까지' };
  },
  giveBack(q) {
    const l = rows('loans').find(x => x.id === q.loanId);
    if (!l || l.returnAt) throw new Error('이미 반납된 도서예요.');
    if (l.code !== who(q).code) throw new Error('본인이 빌린 도서만 반납할 수 있어요.');
    update('loans', l.id, { returnAt: Date.now(), returnBy: q.reloan ? '본인(재대출)' : '본인' });
    if (q.reloan) { insert('loans', { id: uid(), bookId: l.bookId, bookNo: l.bookNo, bookTitle: l.bookTitle, name: l.name, code: l.code, loanAt: Date.now(), due: plusDays(LOAN_DAYS) }); return { msg: '재대출했어요 · ' + plusDays(LOAN_DAYS) + '까지' }; }
    return { msg: '반납했어요. 소회의실에 비치해 주세요.' };
  },
  request(q) {
    const { name, code } = who(q), title = need(q.title, '도서 제목을 입력하세요.');
    const p = periodNow(); if (!p.open) throw new Error('지금은 신청기간이 아니에요.');
    const price = Math.round(+q.price || 0), qty = Math.max(1, Math.round(+q.qty || 1));
    if (price <= 0) throw new Error('정가를 입력하세요.');
    if (q.link && !/^https:\/\//i.test(q.link)) throw new Error('교보문고 링크는 https:// 로 시작해야 해요.');
    const lim = cfgGet().annualLimit, ok = approvedSum(code, yearOf(Date.now()));
    if (ok + price * qty > lim) throw new Error('구매확정된 금액 ' + ok.toLocaleString() + '원에 더하면 연간 한도 ' + lim.toLocaleString() + '원을 넘어요.');
    insert('requests', { id: uid(), title, author: q.author || '', pub: q.pub || '', link: q.link || '', price, qty, name, code, at: Date.now(), period: p.cur.key, status: '신청', history: hist({}, '신청 접수 · 정가 ' + price.toLocaleString() + '원 × ' + qty + '권', name) });
    return { msg: '도서 신청이 접수됐어요.' };
  },
  cancelReq(q) {
    const r = rows('requests').find(x => x.id === q.id);
    if (!r || r.code !== who(q).code || r.status !== '신청') throw new Error('검토 중인 본인 신청만 취소할 수 있어요.');
    update('requests', r.id, { status: '신청취소', history: hist(r, '신청자 신청 취소', r.name) }); return { msg: '신청을 취소했어요. 기록은 신청취소로 남아요.' };
  },
  login(q) { const w = who(q); return { msg: w.name + '님, 로그인했어요.', extra: { code: w.code } }; },
  staffList: () => ({ extra: { staff: rows('staff').map(s => ({ id: s.id, name: s.name, email: s.email, at: s.at })) } }),
  staffSave(q) {
    const list = rows('staff'), add = (q.list || []).map(x => ({ name: String(x.name || '').trim(), email: companyEmail(x.email) })).filter(x => x.name);
    let n = 0, up = 0;
    add.forEach(x => { const ex = list.find(s => s.email.toLowerCase() === x.email); if (ex) { if (ex.name !== x.name) { update('staff', ex.id, { name: x.name }); up++; } } else { const o = { id: uid(), name: x.name, email: x.email, at: Date.now() }; insert('staff', o); list.push(o); n++; } });
    return { msg: '로그인 명단에 ' + n + '명 추가' + (up ? ', ' + up + '명 이름 수정' : '') + '했어요.', extra: { staff: rows('staff').map(s => ({ id: s.id, name: s.name, email: s.email, at: s.at })) } };
  },
  staffDelete(q) { remove('staff', q.id); return { msg: '삭제했어요.', extra: { staff: rows('staff').map(s => ({ id: s.id, name: s.name, email: s.email, at: s.at })) } }; },
  adminLogin: () => ({ msg: '관리자 화면을 열었어요.' }),
  adminReturn(q) {
    const l = rows('loans').find(x => x.id === q.loanId); if (!l || l.returnAt) throw new Error('이미 반납된 도서예요.');
    update('loans', l.id, { returnAt: Date.now(), returnBy: '관리자', returnByName: need(q.byName, '관리자 이름으로 로그인하세요.') });
    return { msg: '반납 처리했어요.' };
  },
  saveBook(q) {
    const b = q.book || {}, title = need(b.title, '도서명을 입력하세요.');
    const cat = needCat(b.cat);
    if (b.id) { update('books', b.id, { title, author: b.author || '', pub: b.pub || '', note: b.note || '', cat }); return { msg: '수정했어요.' }; }
    const no = nextNo(); insert('books', { id: 'b' + uid(), no, title, author: b.author || '', pub: b.pub || '', note: b.note || '', at: Date.now(), cat });
    return { msg: '「' + title + '」 등록 완료 (' + no + '번)' };
  },
  deleteBook(q) {
    if (rows('loans').some(l => l.bookId === q.id && !l.returnAt)) throw new Error('대출 중인 도서는 삭제할 수 없어요.');
    remove('books', q.id);
    const linked = rows('requests').find(r => (r.bookIds || []).indexOf(q.id) >= 0 || r.bookId === q.id);
    if (linked) {
      const left = (linked.bookIds || []).filter(id => id !== q.id);
      if (left.length) update('requests', linked.id, { bookIds: left, bookId: left[0], history: hist(linked, '등록 장서 1권 삭제', q.by) });
      else { update('requests', linked.id, { status: '주문완료', bookId: '', bookIds: [], history: hist(linked, '등록 장서 삭제 → 주문완료로 복귀', q.by) }); return { msg: '삭제했어요. 연결된 신청 「' + linked.title + '」은 주문완료 상태로 되돌렸어요.' }; }
    }
    return { msg: '삭제했어요.' };
  },
  undoReceive(q) {
    const r = rows('requests').find(x => x.id === q.id);
    if (!r || r.status !== '입고완료') throw new Error('입고완료된 신청만 입고를 취소할 수 있어요.');
    const ids = (r.bookIds && r.bookIds.length ? r.bookIds : [r.bookId]).filter(Boolean), loans = rows('loans');
    if (ids.some(id => loans.some(l => l.bookId === id && !l.returnAt))) throw new Error('이 신청으로 등록된 도서가 대출 중이라 입고를 취소할 수 없어요.');
    ids.forEach(id => remove('books', id));
    update('requests', r.id, { status: '주문완료', bookId: '', bookIds: [], history: hist(r, '입고 취소 → 주문완료', q.by) });
    return { msg: '입고를 취소했어요. 장서에서 빼고 주문완료 상태로 되돌렸어요.' };
  },
  reqStatus(q) {
    const reqs = rows('requests'), r = reqs.find(x => x.id === q.id); if (!r) throw new Error('신청을 찾지 못했어요.');
    const st = q.status, patch = { status: st }; patch['at_' + st] = Date.now();
    if (st === '승인' && r.status === '신청') { const lim = cfgGet().annualLimit, ok = approvedSum(r.code, yearOf(r.at), reqs); if (ok + amt(r) > lim) throw new Error(r.name + '님은 구매확정 누계 ' + ok.toLocaleString() + '원에 더하면 한도를 넘어요.'); }
    if (st === '입고완료') { const cat = needCat(q.cat), ids = []; let no = nextNo(); for (let i = 0; i < (+r.qty || 1); i++) { const id = 'b' + uid(); insert('books', { id, no: no++, title: r.title, author: r.author, pub: r.pub, note: '신청:' + r.name, at: Date.now(), cat }); ids.push(id); } patch.bookId = ids[0]; patch.bookIds = ids; patch._nos = no; }
    delete patch._nos; patch.history = hist(r, LBL[r.status] + ' → ' + LBL[st], q.by); update('requests', r.id, patch); return { msg: '처리했어요.' };
  },
  reqPrice(q) { const r = rows('requests').find(x => x.id === q.id); if (!r) throw new Error('신청을 찾지 못했어요.'); const v = Math.round(+q.price || 0); update('requests', r.id, { price: v, history: hist(r, '정가 ' + (+r.price || 0).toLocaleString() + '원 → ' + v.toLocaleString() + '원', q.by) }); return { msg: '정가를 고쳤어요.' }; },
  reqPaid(q) { const r = rows('requests').find(x => x.id === q.id); if (!r) throw new Error('신청을 찾지 못했어요.'); const v = q.paid === null || q.paid === '' ? null : Math.round(+q.paid); update('requests', r.id, { paid: v, history: hist(r, '실제 구입가 ' + (v == null ? '삭제' : v.toLocaleString() + '원'), q.by) }); return { msg: '구입가를 기록했어요.' }; },
  registerFromReq(q) {
    const r = rows('requests').find(x => x.id === q.id); if (!r || r.bookId) throw new Error('이미 등록된 신청이에요.');
    const title = need(q.title, '도서명을 입력하세요.'), cat = needCat(q.cat), ids = [], nos = []; let no = nextNo();
    for (let i = 0; i < (+r.qty || 1); i++) { const id = 'b' + uid(); insert('books', { id, no, title, author: q.author || '', pub: q.pub || '', note: q.note || '', at: Date.now(), cat }); ids.push(id); nos.push(no++); }
    update('requests', r.id, { status: '입고완료', at_입고완료: Date.now(), bookId: ids[0], bookIds: ids, history: hist(r, LBL[r.status] + ' → 입고완료 (장서 ' + nos.join(', ') + '번)', q.by) });
    return { msg: '「' + title + '」 장서 등록 완료 (' + nos.join(', ') + '번)' };
  },
  saveBingo(q) {
    let b; try { b = JSON.parse(q.bingo || ''); } catch (e) { throw new Error('빙고 설정을 읽지 못했어요.'); }
    const cells = (b.cells || []).map(x => [Math.floor(+x[0]), String(x[1] || '').slice(0, 20)]);
    if (cells.length !== 25 || new Set(cells.map(x => x[0])).size !== 25 || cells.some(x => !(x[0] > 0))) throw new Error('빙고 칸은 서로 다른 도서번호 25개여야 해요.');
    const d = /^\d{4}-\d{2}-\d{2}$/;
    if (!d.test(b.start) || !d.test(b.end) || b.start > b.end) throw new Error('이벤트 기간을 확인하세요.');
    if (!evOk(q.ev)) throw new Error('이벤트를 확인하지 못했어요.');
    const fixed = (Array.isArray(b.fixed) ? b.fixed : []).map(x => [Math.floor(+x[0]), Math.floor(+x[1]), String(x[2] || '').slice(0, 20)]);
    if (fixed.some(x => !(x[0] >= 0 && x[0] < 25) || !(x[1] > 0)) || new Set(fixed.map(x => x[0])).size !== fixed.length || new Set(fixed.map(x => x[1])).size !== fixed.length) throw new Error('고정 칸은 서로 다른 칸번호(1~25)와 도서번호여야 해요.');
    let m = {}; try { m = JSON.parse(cfgGet().bingoEvents || '{}'); } catch (e) {}
    m[q.ev] = Object.assign({}, m[q.ev], { title: String(b.title || '독서 빙고').slice(0, 40), start: b.start, end: b.end, prize: String(b.prize || '').slice(0, 60), grace: Math.max(0, Math.min(90, Math.floor(+b.grace || 30))), cells, fixed });
    cfgSet({ bingoEvents: JSON.stringify(m) });
    return { msg: '독서 빙고 설정을 저장했어요.' };
  },
  saveCfg(q) { cfgSet({ maxLoans: Math.max(1, +q.maxLoans || 5), annualLimit: Math.max(0, +q.annualLimit || 0), reqOpen: ['auto','open','closed'].indexOf(q.reqOpen) >= 0 ? q.reqOpen : 'auto' }); return { msg: '운영 규칙을 저장했어요.' }; },
  resetPinPage(q) {
    const name = need(q.name, '초기화하는 사람 이름을 입력하세요.'), email = companyEmail(q.email), p = need(q.newPin, '새 PIN을 입력하세요.');
    if (p.length < 4) throw new Error('PIN은 4자리 이상이어야 해요.');
    setPinValue(p);
    insert('resetlog', { id: uid(), at: Date.now(), kind: 'PIN 초기화', name, email });
    return { msg: '관리자 PIN을 새로 정했어요.' };
  },
  changePin(q) { const p = need(q.newPin, '새 PIN을 입력하세요.'); if (p.length < 4) throw new Error('PIN은 4자리 이상이어야 해요.'); setPinValue(p); return { msg: 'PIN을 변경했어요.' }; },
  resetData(q) {
    const name = need(q.name, '초기화하는 사람 이름을 입력하세요.'), email = companyEmail(q.email);
    const counts = {};
    ['loans', 'requests', 'boards', 'submits'].forEach(n => { const s = sh(n), last = s.getLastRow(); counts[n] = Math.max(0, last - 1); if (last > 1) s.deleteRows(2, last - 1); });
    insert('resetlog', { id: uid(), at: Date.now(), kind: '기록 전체 삭제', name, email, loans: counts.loans, reqs: counts.requests });
    return { msg: '초기화했어요. 대출 기록 ' + counts.loans + '건, 신청 내역 ' + counts.requests + '건, 빙고판 ' + counts.boards + '건, 빙고 제출 ' + counts.submits + '건을 삭제했어요.' };
  }
};

function fixHeaders() {
  ['boards', 'submits', 'books'].forEach(k => { const bs = SpreadsheetApp.getActive().getSheetByName(TAB[k]); if (bs && bs.getRange(1, SHEETS[k].length).getValue() !== LABELS[k][SHEETS[k].length - 1]) bs.getRange(1, 1, 1, LABELS[k].length).setValues([LABELS[k]]).setFontWeight('bold'); });
  const s = sh('resetlog'); if (s.getRange(1, 5).getValue() === '생년월일') s.getRange(1, 5).setValue('이메일');
  const q = sh('requests'), c = SHEETS.requests.length; if (q.getRange(1, c).getValue() !== '처리 이력') q.getRange(1, c).setValue('처리 이력').setFontWeight('bold');
}
function loadAll() {
  fixHeaders();
  const strip = a => a.map(o => { const c = Object.assign({}, o); delete c._row; return c; });
  return { books: strip(rows('books')).map(x => Object.assign(x, { cat: bookCat(x) })), cats: Object.keys(CATS), loans: strip(rows('loans')), requests: strip(rows('requests')), resetlog: strip(rows('resetlog')), boards: strip(rows('boards')), submits: strip(rows('submits')), cfg: Object.assign(cfgGet(), { hasPin: !!props().getProperty('pinHash'), hasStaff: rows('staff').length > 0 }), now: Date.now() };
}
const json = o => ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
function doGet() { return json({ ok: true, data: loadAll() }); }
function doPost(e) {
  let q; try { q = JSON.parse(e.postData.contents); } catch (x) { return json({ ok: false, error: '잘못된 요청이에요.' }); }
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const fn = API[q.action]; if (!fn) throw new Error('알 수 없는 요청이에요.');
    if (ADMIN.indexOf(q.action) >= 0) { who(q); checkPin(q.pin); }
    const r = fn(q) || {};
    SpreadsheetApp.flush();
    return json({ ok: true, msg: r.msg || '', extra: r.extra || null, data: loadAll() });
  } catch (err) { return json({ ok: false, error: String(err && err.message || err) }); }
  finally { lock.releaseLock(); }
}

/* ---------- 편집기에서 직접 실행하는 함수 ---------- */
/** 처음 한 번 실행: 시트 만들기 + 보유 도서 140권 넣기 + 관리자 PIN 설정 */
function setup() {
  Object.keys(TAB).forEach(sh);
  if (rows('books').length === 0) {
    const s = sh('books');
    const data = BOOKS.map(b => ['b' + ('00' + b[0]).slice(-3), String(b[0]), b[1], b[2], b[3], b[4], '', b[5] + ' 09:00:00']);
    s.getRange(2, 1, data.length, data[0].length).setValues(data);
  }
  if (!props().getProperty('pinHash')) setPinValue(INITIAL_PIN);
  cfgSet(Object.assign({ maxLoans: 5, annualLimit: 100000, reqOpen: 'auto' }, {}));
  const ss = SpreadsheetApp.getActive(), def = ss.getSheetByName('시트1') || ss.getSheetByName('Sheet1');
  if (def && ss.getSheets().length > 1) ss.deleteSheet(def);
  Logger.log('준비 완료: 장서 ' + rows('books').length + '권');
}
/** PIN을 잊었을 때: 위의 INITIAL_PIN 을 새 PIN으로 바꾼 뒤 이 함수를 실행 */
function resetPin() {
  setPinValue(INITIAL_PIN);
  insert('resetlog', { id: uid(), at: Date.now(), kind: 'PIN 초기화', name: '스크립트 소유자', email: Session.getEffectiveUser().getEmail() || '' });
  Logger.log('관리자 PIN을 INITIAL_PIN 값으로 바꿨어요.');
}

/* 보유도서목록 (도서번호, 도서명, 저자, 출판사, 비고, 등록일) */
const BOOKS = [
  [1, "이꽃님 장편소설 - 여름을 한 입 베어 물었더니", "이꽃님", "문학동네", "", "2025-07-01"],
  [2, "프로메테우스의 금속", "기욤 피트롱", "갈라파고스", "", "2025-07-01"],
  [3, "5개 원소로 읽는 결정적 세계사 - 세상 가장 작은 단위로 단숨에 읽는 6000년의 시간", "쑨야페이", "더퀘스트", "", "2025-07-01"],
  [4, "세이노의 가르침", "세이노(SayNo)", "데이원", "", "2025-07-01"],
  [5, "챗 GPT 기회인가 위기인가", "서민준 외", "동아엠엔비", "", "2025-07-01"],
  [6, "이웃집 백만장자", "토머스 J. 스탠리 외", "리드리드출판", "", "2025-07-01"],
  [7, "넛지", "리처드 탈러 외", "리더스북", "", "2025-07-01"],
  [8, "강원국의 글쓰기 - 남과 다른 글은 어떻게 쓰는가", "강원국", "메디치", "", "2025-07-01"],
  [9, "대통령의 글쓰기", "강원국", "메디치", "", "2025-07-01"],
  [10, "쇼펜하우어의 인생 수업", "아르투어 쇼펜하우어", "메이트북스", "", "2025-07-01"],
  [11, "김영하 장편소설 - 퀴즈쇼", "김영하", "문학동네", "", "2025-07-01"],
  [12, "에르난 디아스 장편소설 - 트러스트", "에르난 디아스", "문학동네", "", "2025-07-01"],
  [13, "김영하 장편소설 - 작별인사", "김영하", "복복서가", "", "2025-07-01"],
  [14, "판타레이 - 혁명과 낭만의 유체 과학사", "민태기", "사이언스 북스", "", "2025-07-01"],
  [15, "인구 대역전 - 인플레이션이 온다", "찰스 굿하트 외", "생각의힘", "", "2025-07-01"],
  [16, "사서함 110호의 우편물", "이도우", "수박설탕", "", "2025-07-01"],
  [17, "날씨가 좋으면 찾아가겠어요", "이도우", "시공사", "", "2025-07-01"],
  [18, "마흔에 읽는 쇼펜하우어", "강용수", "유노북스", "", "2025-07-01"],
  [19, "법학 입문 - 민사법1", "김해마루", "율현", "", "2025-07-01"],
  [20, "법학 입문 - 민사법2", "김해마루", "율현", "", "2025-07-01"],
  [21, "법학 입문 - 공법", "김해마루", "율현", "", "2025-07-01"],
  [22, "법학 입문 - 형사법1", "김해마루", "율현", "", "2025-07-01"],
  [23, "90년 생이 온다", "임홍택", "whale books", "", "2025-07-01"],
  [24, "명견만리 - 향후 인류에게 가장 중요한 것들을 말하다", "KBS 명견만리 제작팀", "인플루엔설", "", "2025-07-01"],
  [25, "명견만리 - 우리가 만들어갈 미래의 가치를 말하다", "KBS 명견만리 제작팀", "인플루엔설", "", "2025-07-01"],
  [26, "AI 혁명의 미래 - 반도체를 넘어 인공지능으로", "정인성 외", "이레미디어", "", "2025-07-01"],
  [27, "환율과 금리로 보는 앞으로 3년 경제전쟁의 미래", "오건영", "지식노마드", "", "2025-07-01"],
  [28, "거인의 노트 - 인생에서 무엇을 보고 어떻게 기록할 것인가", "김익한", "다산북스", "", "2025-07-01"],
  [29, "남에게 보여주려고 인생을 낭비하지 마라", "쇼펜하우어", "페이지2북스", "", "2025-07-01"],
  [30, "기분이 태도가 되지 않으려면", "나겨울", "떠오름", "", "2025-07-01"],
  [31, "이미 시작된 전쟁 - 북한은 왜 전쟁을 일으킬 수밖에 없는가", "이철", "페이지2북스", "", "2025-07-01"],
  [32, "메타버스 디지털 지구, 뜨는 것들의 세상", "김상균", "플랜비디자인", "", "2025-07-01"],
  [33, "가장 쉬운 독학 페이퍼로지 보고서 첫걸음", "페이퍼로지(김도균)", "동양북스", "", "2025-07-01"],
  [34, "김금희 장편소설 - 첫 여름, 완주", "김금희", "무제(MUZE)", "", "2025-07-01"],
  [35, "천문학자는 별을 보지 않는다", "심채경", "문학동네", "", "2025-07-01"],
  [36, "나는 메트로폴리탄 미술관의 경비원입니다", "패트릭 브링리", "웅진지식하우스", "", "2025-07-01"],
  [37, "반도체 제국의 미래 - 흔들리는 반도체 패권, 최후 승자는 누가 될 것인가!", "정인성", "이레미디어", "", "2025-07-01"],
  [38, "이꽃님 장편소설 - 죽이고 싶은 아이1", "이꽃님", "우리학교", "분실▶구매", "2025-07-10"],
  [39, "어디서 무엇이 되어 다시 만나랴 - 김환기 에세이", "김환기", "환기미술관", "", "2025-07-08"],
  [40, "이꽃님 장편소설 - 죽이고 싶은 아이2", "이꽃님", "우리학교", "", "2025-07-10"],
  [41, "동네변호사 조들호 1", "해츨링", "사람in", "", "2025-07-11"],
  [42, "동네변호사 조들호 2", "해츨링", "사람in", "", "2025-07-11"],
  [43, "동네변호사 조들호 3", "해츨링", "사람in", "", "2025-07-11"],
  [44, "동네변호사 조들호 4", "해츨링", "사람in", "", "2025-07-11"],
  [45, "동네변호사 조들호 5", "해츨링", "사람in", "", "2025-07-11"],
  [46, "동네변호사 조들호 6", "해츨링", "사람in", "", "2025-07-11"],
  [47, "동네변호사 조들호 가이드북", "해츨링", "사람in", "", "2025-07-11"],
  [48, "내가 본 미래 완전판", "타츠키 료", "도토리", "", "2025-07-15"],
  [49, "혼모노", "성해나", "창비", "", "2025-07-15"],
  [50, "쇼코의 미소 - 최은영 소설", "최은영", "문학동네", "", "2025-07-16"],
  [51, "청춘의 독서 - 세상을 바꾼 위험하고 위대한 생각들", "유시민", "웅진지식하우스", "", "2025-07-16"],
  [52, "여름은 고작 계절 - 김서해 장편소설", "김서해", "위즈덤하우스", "", "2025-07-17"],
  [53, "두고 온 여름 - 성해나 소설", "성해나", "창비", "", "2025-07-17"],
  [54, "총균쇠 - 인간 사회의 운명을 바꾼 힘", "재레드 다이아몬드", "김영사", "", "2025-07-17"],
  [55, "우리 중 그 누구도 돌아오지 못할 것이다", "샤를로트 델보", "가망서사", "", "2025-07-18"],
  [56, "트로피컬 나이트 - 조예은 소설집", "조예은", "한겨레출판사", "", "2025-07-21"],
  [57, "거꾸로 읽는 세계사", "유시민", "돌베개", "", "2025-07-21"],
  [58, "지적 대화를 위한 넓고 얕은 지식 - 철학/과학/예술/종교/신비 편", "채사장", "돌핀북", "", "2025-07-28"],
  [59, "지적 대화를 위한 넓고 얕은 지식 - 역사/경제/정치/사회/윤리 편", "채사장", "돌핀북", "", "2025-07-28"],
  [60, "코스모스", "칼 세이건", "사이언스북스", "", "2025-07-28"],
  [61, "싯다르타", "헤르만 헤세", "더스토리", "", "2025-08-12"],
  [62, "스피노자 윤리학수업", "진태원", "그린비", "", "2025-08-12"],
  [63, "눈 맞추는 소설 - 개와 고양이 새 그리고", "김금희 외", "창비교육", "", "2025-08-13"],
  [64, "종의 기원-tvN 책 읽어주는 나의서재 방송도서", "정유정", "은행나무", "", "2025-08-13"],
  [65, "여행가의 동물수첩", "박성호", "몽스북", "", "2025-08-13"],
  [66, "가공범", "히가시노 게이고", "북다", "", "2025-08-14"],
  [67, "강원국의 책쓰기 수업", "강원국", "한국능률협회미디어", "", "2025-08-18"],
  [68, "프로젝트 헤일메리", "앤디 위어", "알에이치코리아", "", "2025-08-18"],
  [69, "엑셀 매크로 & VBA 바이블 - 실무에 최적화된 엑셀 사용서", "최준선", "한빛미디어", "", "2025-08-19"],
  [70, "가장 아끼는 너에게 주고 싶은 말(블루밍 에디션)", "도연화", "부크럼", "", "2025-08-19"],
  [71, "호르몬 체인지", "최정화", "은행나무", "", "2025-08-19"],
  [72, "엑셀 바이블 - 실무애 최적화된 엑셀 이용서", "최준선", "한빛미디어", "", "2025-08-27"],
  [73, "시트콤 소설 - 언러키 스타트업", "정지음", "믿음사", "", "2025-09-09"],
  [74, "오피스 괴담", "범유진 외", "안전가옥", "", "2025-09-09"],
  [75, "세상 친절한 금리수업 - 경제와 금융이 손에 잡히는", "조경엽 , 노영우", "미래의창", "", "2025-09-09"],
  [76, "나는 소망한다 내게 금지된 것을", "양귀자", "쓰다", "", "2025-09-09"],
  [77, "모순 - 양귀자 장편소설", "양귀자", "쓰다", "", "2025-09-10"],
  [78, "먼저 온 미래-AI 이후의 세계를 경험한 사람들", "장강명", "동아시아", "", "2025-09-10"],
  [79, "최소한의 품격", "김기석", "현암사", "", "2025-09-11"],
  [80, "2025 소설보다 여름", "김지연 외", "문학과지성사", "", "2025-09-11"],
  [81, "2025 소설보다 봄", "강보라 외", "문학과지성사", "", "2025-09-11"],
  [82, "세상 친절한 환율수업 - 부의 권력과 투자의 흐름을 이해하는", "노영우 , 조경엽", "미래의창", "", "2025-09-12"],
  [83, "우리가 겨울을 지나온 방식", "문미순", "나무옆의자", "", "2025-09-12"],
  [84, "뒤통수", "한가(家)롭게", "트레이드스쿨", "기증", "2025-09-30"],
  [85, "선넘은 여자들", "김희정 외 5명", "생각의창", "기증", "2025-09-30"],
  [86, "러브앤프러", "다카하이 아유무", "에이지이십일", "기증", "2025-09-30"],
  [87, "내 마음을 나도 모를때", "양재진,양재웅", "북이십일", "기증", "2025-09-30"],
  [88, "어느날 갑자기 공황이 찾아왔다", "클라우스 베른하르트", "흐름출판", "기증", "2025-09-30"],
  [89, "유리멘탈을 위한 심리책", "미즈시마 히로코", "갤리온", "기증", "2025-09-30"],
  [90, "아웃라이어", "말콤 그래드웰", "김영사", "기증", "2025-09-30"],
  [91, "달리기를 말할때 내가 하고 싶은 이야기", "무라카미 하루키", "책깃", "", "2025-10-19"],
  [92, "웬만해선 죽을 수 없는 최고령 사교 클럽", "클레어풀리", "문학사상", "", "2025-10-19"],
  [93, "무소유", "김세중", "스타북스", "", "2025-10-20"],
  [94, "조선이 만난 아인슈타인-100년 전 우리 조상들의 과학 탐사기", "민태기", "위즈덤하우스", "", "2025-10-20"],
  [95, "율의 시선", "김민서", "창비", "", "2025-10-21"],
  [96, "절창", "구병모", "문학동네", "", "2025-10-21"],
  [97, "아무도 오지 않는 곳에서", "천선란", "허블", "", "2025-10-22"],
  [98, "양면의 조개껍데기", "김초엽", "래빗홀", "", "2025-10-22"],
  [99, "꿰뚫는 한국사", "홍장원,김재원,오창석,배상훈", "날리지", "", "2025-11-17"],
  [100, "베러티", "콜린 후버", "미래지향", "", "2025-11-17"],
  [101, "스토너", "존 윌리엄스", "알에이치코리아", "", "2025-11-18"],
  [102, "신입사원 빵떡씨의 극비 일기", "빵떡씨", "플로베르", "기증", "2025-11-21"],
  [103, "서툰어른 처방전", "박대선", "강한별", "기증", "2025-11-21"],
  [104, "삶이 괴롭냐고 심리학이 물었다", "게일 브레너", "포레스트북스", "기증", "2025-11-21"],
  [105, "나미야 잡화점의 기적", "히가시노 게이고", "현대문학", "기증", "2025-11-25"],
  [106, "AI와 전문직의 미래", "김예성", "커뮤니케이션북스", "", "2025-12-15"],
  [107, "10대 놀라운 뇌 불안한 뇌 아픈 뇌", "김붕년", "㈜대성", "", "2025-12-15"],
  [108, "행복한 출근길", "법률", "김영사", "기증", "2025-12-29"],
  [109, "안녕이라 그랬어", "김애란", "문학동네", "", "2026-01-12"],
  [110, "괴테는 모든 것을 말했다", "스즈키 유이", "리프", "", "2026-01-12"],
  [111, "제노사이드", "다카노 가즈아키", "황금가지", "", "2026-02-13"],
  [112, "추리소설가의 살인사건", "히가시노 게이고", "소미미디어", "", "2026-02-23"],
  [113, "정답은 있다", "이정효", "다산북스", "", "2026-03-16"],
  [114, "돈의 속성", "김승호", "스노우폭스북스", "", "2026-03-16"],
  [115, "기술공화국 선언", "알렉스카프", "지식노마드", "", "2026-03-16"],
  [116, "7년의 밤", "정유정", "은행나무", "", "2026-03-16"],
  [117, "4월의 유혹", "엘리자베스 폰 아르", "휴머니스트 세계문학", "", "2026-04-16"],
  [118, "제17회 젊은작가상 수상작품집(2026)", "김채원 , 길란 , 남의현 , 서장원 , 위수정 , 이미상 , 함윤이", "문학동네", "", "2026-04-16"],
  [119, "이토록 굉장한 세계", "에드 용", "어크로스", "", "2026-05-18"],
  [120, "주식투자 무작정 따라하기(2026)", "윤재수", "길벗", "", "2026-05-18"],
  [121, "딥펜으로 쉽게 배우는 한글 캘리그라피", "박효지", "단한권의책", "기증", "2026-06-02"],
  [122, "자몽살구클럽", "한로로", "어센틱", "", "2026-06-17"],
  [123, "아이의 친구관계", "김붕년", "카시오페아", "", "2026-06-17"],
  [124, "팀장스쿨", "박소연", "더스퀘어", "기증", "2026-06-25"],
  [125, "홍학의 자리", "정해연", "엘릭시르", "", "2026-07-15"],
  [126, "당신을 기다리고 있어", "김보영", "래빗홀", "", "2026-07-15"],
  [127, "주와 연", "청예", "래빗홀", "", "2026-07-16"],
  [128, "연매장", "팡팡", "문학동네", "", "2026-07-16"],
  [129, "우리는 가장 밝은 밤에 헤어졌다", "표도르 도스토옙스키", "월마", "", "2026-08-12"],
  [130, "빵충 사육 준수 사항", "김혜영", "안전가옥", "", "2026-08-12"],
  [131, "지구가 평평하다고 믿는 사람과 즐겁고 생산적인 대화를 나누는 법", "리 메킨타이어", "위즈덤하우스", "", "2026-08-13"],
  [132, "태양 아래 올리브", "김초엽", "자이언트북스", "", "2026-08-14"],
  [133, "모 이야기1", "최연주", "엣눈북스", "", "2026-08-18"],
  [134, "이어달리기", "조우리", "한겨레출판사", "", "2026-08-18"],
  [135, "내가 죽였다", "정해연", "오펜하우스", "", "2026-09-15"],
  [136, "내가 죽이지 않았다", "정해연", "오펜하우스", "", "2026-09-16"],
  [137, "한국사 이상현상 연구원", "최인서", "다이브", "", "2026-10-20"],
  [138, "압구정 현대를 사지 못해서", "윤보인", "민음사", "", "2026-10-21"],
  [139, "모 이야기2", "최연주", "엣눈북스", "", "2026-10-21"],
  [140, "후리", "카멜다우드", "민음사", "", "2026-11-19"]
];
