// 노트장 — 가족용 노트 앱
import { firebaseConfig, FAMILY } from './config.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const gid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const ICON = {
  all: '<svg viewBox="0 0 24 24"><path d="M6 4h9l3 3v13H6z"/><path d="M9 11h6M9 15h4"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/></svg>',
  nb: '<svg viewBox="0 0 24 24"><path d="M6 3h11a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6z"/><path d="M9 3v18"/></svg>',
  fam: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.3"/><path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5M14.5 14.3c.8-.4 1.6-.6 2.5-.6 2.2 0 3.8 1.5 4.3 4.3"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  dots: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  cal: '<svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4M8 14h2M14 14h2M8 17h2"/></svg>',
  chev: '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>',
  chevL: '<svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>',
  stack: '<svg viewBox="0 0 24 24"><path d="M5 5h3v15H5zM10 5h3v15h-3zM15.5 6.2l2.9-.8 3.6 13.6-2.9.8z"/></svg>'
};
const FAMNB = '__family';

const S = { own: new Map(), shared: new Map(), notes: new Map(), nbs: new Map(), view: 'timeline', openId: null, q: '', sort: 'updated', loaded: false, tlY: null, tlM: null, tlQ: '', reShift: 0 };
let store = null, uid = null, me = { name: '', email: '' };
const dirty = new Set(), timers = {}, writing = {}, again = {};

/* ================= 저장소 ================= */
// 같은 모양의 저장소 두 개: Firebase(실제)와 이 기기 전용(설정 전 미리보기)
function localStore() {
  const K = 'notejang.demo.';
  const mem = {};
  const read = p => { if (mem[p]) return mem[p]; try { return mem[p] = JSON.parse(localStorage.getItem(K + p) || '{}') } catch (e) { return mem[p] = {} } };
  const write = (p, o) => { mem[p] = o; try { localStorage.setItem(K + p, JSON.stringify(o)) } catch (e) { /* 미리보기: 기기 저장 공간이 차면 이번 화면에만 보관 */ } };
  const subs = {};
  const emit = p => (subs[p] || []).forEach(cb => cb(Object.values(read(p))));
  return {
    demo: true,
    async put(p, id, obj) { const o = read(p); o[id] = JSON.parse(JSON.stringify(obj)); write(p, o); setTimeout(() => emit(p)); },
    async del(p, id) { const o = read(p); delete o[id]; write(p, o); setTimeout(() => emit(p)); },
    async get(p, id) { return read(p)[id] || null },
    watch(p, cb) { (subs[p] = subs[p] || []).push(cb); setTimeout(() => cb(Object.values(read(p)), false)); }
  };
}
async function firebaseStore() {
  const V = '13.5.1';
  const [{ initializeApp }, fs, au] = await Promise.all([
    import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`),
    import(`https://www.gstatic.com/firebasejs/${V}/firebase-firestore.js`),
    import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`)
  ]);
  const app = initializeApp(firebaseConfig);
  let db;
  try { db = fs.initializeFirestore(app, { localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }) }) }
  catch (e) { db = fs.getFirestore(app) }
  const auth = au.getAuth(app);
  const ref = (p, id) => fs.doc(db, p + '/' + id);
  return {
    demo: false, auth, au,
    put: (p, id, obj) => fs.setDoc(ref(p, id), JSON.parse(JSON.stringify(obj))),
    del: (p, id) => fs.deleteDoc(ref(p, id)),
    async get(p, id) { const s = await fs.getDoc(ref(p, id)); return s.exists() ? s.data() : null },
    watch(p, cb, err) { return fs.onSnapshot(fs.collection(db, p), { includeMetadataChanges: false }, snap => cb(snap.docs.map(d => ({ ...d.data(), id: d.id })), snap.metadata.fromCache), err) }
  };
}
const P_NOTES = () => `users/${uid}/notes`, P_NBS = () => `users/${uid}/notebooks`, P_IMG = () => `users/${uid}/images`;
const colOf = n => n.shared ? 'shared_notes' : P_NOTES();
const imgColOf = n => n.shared ? 'shared_images' : P_IMG();

async function persist(k, obj) {
  if (!obj || !store) return true;
  const key = k + obj.id;
  if (writing[key]) { again[key] = obj; return true }
  writing[key] = 1; setStatus('saving'); let ok = true;
  try { await store.put(k === 'n' ? colOf(obj) : P_NBS(), obj.id, obj) } catch (e) { ok = false; console.warn(e) }
  writing[key] = 0;
  if (again[key]) { const o = again[key]; delete again[key]; return persist(k, o) }
  setStatus(ok ? 'saved' : 'error'); return ok;
}
async function removeNote(n) { try { await store.del(colOf(n), n.id) } catch (e) { setStatus('error') } }
function setStatus(s) {
  const el = $('status'); el.className = s === 'error' ? 'err' : '';
  el.textContent = s === 'saving' ? '저장 중…' : s === 'error' ? '저장 실패 – 다시 시도할게요' : '저장됨';
  if (s === 'error' && S.openId) { const id = S.openId; setTimeout(() => { const n = S.notes.get(id); if (n) persist('n', n) }, 4000) }
}

/* ================= 사진 ================= */
const imgCache = new Map();
async function shrink(blob) {
  const bmp = await createImageBitmap(blob);
  for (const [max, q] of [[1600, .82], [1280, .75], [1000, .7], [800, .65]]) {
    const r = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * r); c.height = Math.round(bmp.height * r);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/jpeg', q);
    if (url.length < 900000) return { data: url, w: c.width, h: c.height };
  }
  return null;
}
async function thumbOf(src) {
  const bmp = await createImageBitmap(src); const s = 160, r = Math.max(s / bmp.width, s / bmp.height);
  const c = document.createElement('canvas'); c.width = s; c.height = s;
  c.getContext('2d').drawImage(bmp, (s - bmp.width * r) / 2, 0, bmp.width * r, bmp.height * r);
  return c.toDataURL('image/jpeg', .7);
}
async function saveImage(col, blob) {
  const r = await shrink(blob); if (!r) return null;
  const id = gid(); await store.put(col, id, { ...r, created: Date.now() }); imgCache.set(col + '/' + id, r.data);
  let thumb = ''; try { thumb = await thumbOf(blob) } catch (e) { }
  return { id, ...r, thumb };
}
const thumbTag = (n, cls = 'th') => n.thumb && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(n.thumb) ? `<img class="${cls}" src="${n.thumb}" alt="">` : '';
async function loadImages(root, col) {
  for (const img of root.querySelectorAll('img[data-img]')) {
    const k = col + '/' + img.dataset.img;
    if (!imgCache.has(k)) { try { const d = await store.get(col, img.dataset.img); imgCache.set(k, d ? d.data : '') } catch (e) { imgCache.set(k, '') } }
    const u = imgCache.get(k); if (u && u.startsWith('data:image/')) img.src = u; else img.alt = '사진을 불러오지 못했어요';
  }
}
const imgIds = html => [...String(html || '').matchAll(/data-img="([^"]+)"/g)].map(m => m[1]);
async function copyImages(ids, from, to) { for (const id of ids) { const d = await store.get(from, id); if (d) { await store.put(to, id, d); imgCache.set(to + '/' + id, d.data) } } }
async function deleteImages(ids, col) { for (const id of ids) { try { await store.del(col, id) } catch (e) { } } }

/* ================= 정화(sanitize) ================= */
const PUR = window.DOMPurify;
if (PUR && PUR.addHook) PUR.addHook('afterSanitizeAttributes', n => {
  if (n.tagName === 'A') { const h = n.getAttribute('href') || ''; if (!/^https:\/\//i.test(h)) n.removeAttribute('href'); n.setAttribute('rel', 'noopener noreferrer'); n.setAttribute('target', '_blank') }
  if (n.tagName === 'IMG') { if (n.hasAttribute('data-img')) n.removeAttribute('src'); else n.remove() }
});
function clean(html) {
  if (!html) return '';
  if (PUR && PUR.sanitize) return PUR.sanitize(html, { FORBID_TAGS: ['style', 'form', 'input', 'button', 'select', 'textarea', 'iframe', 'object', 'embed', 'link', 'meta'], FORBID_ATTR: ['style', 'color', 'bgcolor', 'id', 'face', 'size', 'align'] });
  const t = new DOMParser().parseFromString(html, 'text/html').body.textContent || '';
  return t.split('\n').map(l => '<div>' + (esc(l) || '<br>') + '</div>').join('');
}
const plain = html => (new DOMParser().parseFromString(String(html || '').replace(/<\/(div|p|li|h\d|tr|td|blockquote|pre)>|<br\s*\/?>/gi, '$& '), 'text/html').body.textContent || '').replace(/\s+/g, ' ').trim();

/* ================= 도우미 ================= */
const today = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()) };
const fmt = t => { if (!t) return ''; const d = new Date(t), n = new Date(); if (d.toDateString() === n.toDateString()) return d.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' }); if (d.getFullYear() === n.getFullYear()) return d.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' }); return d.toLocaleDateString('ko-KR', { year: 'numeric', month: 'short', day: 'numeric' }) };
const fmtLong = t => t ? new Date(t).toLocaleString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
const fmtDay = d => `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 (${WD[d.getDay()]})`;
function ago(d) {
  const days = Math.round((today() - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  if (days === 0) return '오늘'; if (days === 1) return '어제'; if (days === -1) return '내일';
  if (days < 0) return -days < 31 ? `${-days}일 뒤` : -days < 365 ? `${Math.round(-days / 30)}달 뒤` : `${Math.floor(-days / 365)}년 뒤`;
  if (days < 31) return `${days}일 전`; if (days < 365) return `${Math.round(days / 30)}달 전`;
  const y = Math.floor(days / 365), m = Math.round((days - y * 365) / 30); return m ? `${y}년 ${m}달 전` : `${y}년 전`;
}
const nbName = id => id === FAMNB ? '가족 공유' : S.nbs.get(id)?.name || '';
const noteNb = n => n.shared ? FAMNB : n.notebook;
const cmp = (a, b) => String(a).localeCompare(String(b), 'ko', { numeric: true });
const nbsSorted = () => [...S.nbs.values()].sort((a, b) => cmp(a.name, b.name));
const stacksList = () => [...new Set([...S.nbs.values()].map(b => b.stack || '').filter(Boolean))].sort(cmp);
let openStacks = new Set(); try { openStacks = new Set(JSON.parse(localStorage.getItem('notejang.open') || '[]')) } catch (e) { }
const saveOpen = () => { try { localStorage.setItem('notejang.open', JSON.stringify([...openStacks])) } catch (e) { } };
function toast(m) { const t = $('toast'); t.textContent = m; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 3200) }
function banner(m) { for (const id of ['banner', 'banner2']) { const b = $(id); b.textContent = m || ''; b.hidden = !m } }

/* ================= 대화상자 ================= */
function ask({ title, msg = '', input = null, ok = '확인', danger = false }) {
  return new Promise(res => {
    $('dlgT').textContent = title; $('dlgM').textContent = msg; $('dlgM').hidden = !msg;
    const inp = $('dlgIn'); inp.hidden = input === null; inp.value = input || '';
    const okb = $('dlgOk'); okb.textContent = ok; okb.style.background = danger ? '#c8371a' : ''; okb.style.borderColor = danger ? '#c8371a' : '';
    $('dlg').hidden = false; setTimeout(() => (input !== null ? inp : okb).focus(), 30);
    const done = v => { $('dlg').hidden = true; okb.onclick = $('dlgNo').onclick = inp.onkeydown = null; res(v) };
    okb.onclick = () => done(input !== null ? inp.value.trim() : true);
    $('dlgNo').onclick = () => done(null);
    inp.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); okb.click() } if (e.key === 'Escape') done(null) };
  });
}

/* ================= 날짜 ================= */
const TRX = /((?:19|20)\d\d)\s*[.\-\/년]\s*(\d{1,2})\s*[.\-\/월]\s*(\d{1,2})/;
const WD = ['일', '월', '화', '수', '목', '금', '토'];
const dkey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parseKey = k => new Date(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10));
// 기록 날짜: ① 직접 고른 날짜 ② 제목 속 날짜 ③ 만든 날짜
function dateOf(n) {
  if (n.date && /^\d{4}-\d\d-\d\d$/.test(n.date)) return parseKey(n.date);
  const m = TRX.exec(n.title || ''); if (m) { const y = +m[1], mo = +m[2], d = +m[3]; if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return new Date(y, mo - 1, d) }
  const c = new Date(n.created || n.updated || Date.now()); return new Date(c.getFullYear(), c.getMonth(), c.getDate());
}

/* ================= 검색 ================= */
const words = q => q.trim().toLowerCase().split(/\s+/).map(w => w.replace(/^#/, '')).filter(Boolean);
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function hl(text, ws) { const s = esc(text); if (!ws.length) return s; return s.replace(new RegExp('(' + ws.map(w => reEsc(esc(w))).join('|') + ')', 'gi'), '<mark>$1</mark>') }
function snippet(text, ws, len) {
  text = text || ''; if (!ws.length) return text.slice(0, len);
  const lo = text.toLowerCase(); let i = -1; ws.forEach(w => { const k = lo.indexOf(w); if (k >= 0 && (i < 0 || k < i)) i = k });
  if (i < 0) return text.slice(0, len);
  const st = Math.max(0, i - 40); return (st ? '…' : '') + text.slice(st, st + len);
}
const matches = (n, ws) => { const h = ((n.title || '') + ' ' + (n.text || '') + ' ' + (n.ocr || '') + ' ' + (n.tags || []).join(' ')).toLowerCase(); return ws.every(w => h.includes(w)) };

/* ================= 목록 ================= */
function visible() {
  const v = S.view; let a = [...S.notes.values()];
  a = a.filter(n => v === 'trash' ? n.trashed : !n.trashed);
  if (v === 'pinned') a = a.filter(n => n.pinned);
  else if (v === 'family') a = a.filter(n => n.shared);
  else if (v.startsWith('nb:')) a = a.filter(n => !n.shared && n.notebook === v.slice(3));
  else if (v.startsWith('st:')) { const st = v.slice(3); a = a.filter(n => !n.shared && (S.nbs.get(n.notebook)?.stack || '') === st) }
  else if (v.startsWith('tag:')) a = a.filter(n => (n.tags || []).includes(v.slice(4)));
  const ws = words(S.q); if (ws.length) a = a.filter(n => matches(n, ws));
  const s = S.sort;
  a.sort((x, y) => { if (v !== 'trash' && !!y.pinned - !!x.pinned) return !!y.pinned - !!x.pinned; if (s === 'title') return cmp(x.title || '', y.title || ''); if (s === 'date') return dateOf(y) - dateOf(x); return (y[s] || 0) - (x[s] || 0) });
  return a;
}
function viewTitle() { const v = S.view; if (v === 'all') return '전체 노트'; if (v === 'pinned') return '고정한 노트'; if (v === 'trash') return '휴지통'; if (v === 'family') return '가족 공유'; if (v.startsWith('nb:')) return nbName(v.slice(3)) || '노트북'; if (v.startsWith('st:')) return v.slice(3); if (v.startsWith('tag:')) return '#' + v.slice(4); return '타임라인' }

function renderNav() {
  const live = [...S.notes.values()].filter(n => !n.trashed);
  const cnt = f => live.filter(f).length;
  const it = (view, icon, label, c) => `<button class="it${S.view === view ? ' on' : ''}" data-view="${esc(view)}">${icon}<span>${esc(label)}</span><small>${c || ''}</small></button>`;
  let h = it('timeline', ICON.cal, '타임라인', '') + it('all', ICON.all, '전체 노트', live.length) + it('pinned', ICON.pin, '고정한 노트', cnt(n => n.pinned)) + it('family', ICON.fam, '가족 공유', cnt(n => n.shared));
  h += `<div class="sec">내 노트북<button id="addNb" aria-label="노트북 추가">${ICON.plus}</button></div>`;
  const groups = {}, items = [];
  nbsSorted().forEach(b => { if (b.stack) { if (!groups[b.stack]) { groups[b.stack] = []; items.push({ key: b.stack, stack: b.stack }) } groups[b.stack].push(b) } else items.push({ key: b.name, nb: b }) });
  items.sort((x, y) => cmp(x.key, y.key));
  const nbRow = (b, sub) => `<div class="nbrow${sub ? ' sub' : ''}">${it('nb:' + b.id, ICON.nb, b.name, cnt(n => !n.shared && n.notebook === b.id))}<button class="more" data-nbmore="${esc(b.id)}" aria-label="${esc(b.name)} 관리">${ICON.dots}</button></div>`;
  h += items.length ? items.map(x => {
    if (x.nb) return nbRow(x.nb, false);
    const ids = new Set(groups[x.stack].map(b => b.id)), op = openStacks.has(x.stack);
    return `<div class="nbrow strow"><button class="tog${op ? ' op' : ''}" data-tog="${esc(x.stack)}" aria-label="${esc(x.stack)} ${op ? '접기' : '펼치기'}" aria-expanded="${op}">${ICON.chev}</button>${it('st:' + x.stack, ICON.stack, x.stack, cnt(n => !n.shared && ids.has(n.notebook)))}<button class="more" data-stmore="${esc(x.stack)}" aria-label="${esc(x.stack)} 스택 이름 바꾸기">${ICON.dots}</button></div>` + (op ? groups[x.stack].map(b => nbRow(b, true)).join('') : '');
  }).join('') : '<div class="empty-s">아직 노트북이 없어요</div>';
  const tags = {}; live.forEach(n => (n.tags || []).forEach(t => tags[t] = (tags[t] || 0) + 1));
  const tk = Object.keys(tags).sort((a, b) => tags[b] - tags[a] || cmp(a, b));
  h += `<div class="sec">태그</div>`;
  h += tk.length ? `<div class="tagcloud">${tk.map(t => `<button class="${S.view === 'tag:' + t ? 'on' : ''}" data-view="tag:${esc(t)}">#${esc(t)}</button>`).join('')}</div>` : '<div class="empty-s">노트에 태그를 달면 여기 모여요</div>';
  h += `<div style="height:10px"></div>` + it('trash', ICON.trash, '휴지통', [...S.notes.values()].filter(n => n.trashed).length);
  $('nav').innerHTML = h;
}
function renderList() {
  const a = visible();
  $('vtitle').textContent = viewTitle();
  $('vcount').textContent = a.length ? a.length + '개' : '';
  $('emptyTrash').hidden = !(S.view === 'trash' && a.length);
  const L = $('list');
  if (!S.loaded) { L.innerHTML = '<div class="lempty">불러오는 중…</div>'; return }
  if (!a.length) {
    if (S.q) L.innerHTML = `<div class="lempty"><strong>찾는 노트가 없어요</strong>다른 단어로 검색해 보세요</div>`;
    else if (S.view === 'trash') L.innerHTML = `<div class="lempty"><strong>휴지통이 비었어요</strong></div>`;
    else L.innerHTML = `<div class="lempty"><strong>노트가 없어요</strong><div class="acts"><button class="pill pri" data-act="new">오늘 기록</button></div></div>`;
    return;
  }
  const ws = words(S.q);
  L.innerHTML = a.map(n => {
    const nb = !S.view.startsWith('nb:') ? nbName(noteNb(n)) : '';
    const d = dateOf(n);
    return `<button class="card${n.id === S.openId ? ' on' : ''}" data-id="${esc(n.id)}">${thumbTag(n)}<b>${n.pinned && S.view !== 'trash' ? ICON.pin : ''}<span>${hl(n.title || '제목 없음', ws)}</span></b><p>${hl(snippet(n.text, ws, 140), ws) || '&nbsp;'}</p><span class="meta"><span>${esc(`${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`)}</span>${nb ? `<span>${esc(nb)}</span>` : ''}${n.shared && n.authorName ? `<span>${esc(n.authorName)}</span>` : ''}${(n.tags || []).slice(0, 3).map(t => `<em>#${esc(t)}</em>`).join('')}</span></button>`;
  }).join('');
}

/* ================= 타임라인 ================= */
function renderTimeline() {
  const B = $('tbody');
  if (!S.loaded) { B.innerHTML = '<div class="tempty" style="grid-column:1/-1">불러오는 중…</div>'; return }
  const items = [...S.notes.values()].filter(n => !n.trashed).map(n => ({ n, d: dateOf(n) }));
  if (!items.length) { B.innerHTML = `<div class="tempty" style="grid-column:1/-1"><strong>아직 기록이 없어요</strong>‘오늘 기록’을 눌러 첫 기록을 남기거나, 에버노트에 있던 노트를 한 번에 가져오세요.<div class="acts"><button class="pill pri" data-act="new">오늘 기록</button><button class="pill" data-act="import">에버노트 가져오기</button></div></div>`; return }
  const T = today();
  if (S.tlY === null) { S.tlY = T.getFullYear(); S.tlM = T.getMonth() }
  const Y = S.tlY, M = S.tlM, ws = words(S.tlQ);
  const inY = items.filter(x => x.d.getFullYear() === Y);
  const mc = Array(12).fill(0); inY.forEach(x => mc[x.d.getMonth()]++); const mx = Math.max(1, ...mc);
  const YV = M === -1 && !ws.length; // 1년 한눈에
  const list = ws.length ? items.filter(x => matches(x.n, ws)) : YV ? [] : inY.filter(x => x.d.getMonth() === M);
  const byDay = {}; list.forEach(x => { (byDay[dkey(x.d)] = byDay[dkey(x.d)] || []).push(x) });
  const days = Object.keys(byDay).sort(); if (ws.length) days.reverse(); // 달별은 1일부터, 검색은 최근부터
  // 달력
  const CM = Math.max(0, M), first = new Date(Y, CM, 1), nd = new Date(Y, CM + 1, 0).getDate(), todayK = dkey(T);
  const dc = {}; inY.filter(x => x.d.getMonth() === Math.max(0, M)).forEach(x => { const k = dkey(x.d); dc[k] = (dc[k] || 0) + 1 });
  let cal = WD.map(w => `<span class="wd">${w}</span>`).join('') + '<span class="c"></span>'.repeat(first.getDay());
  for (let d = 1; d <= nd; d++) { const k = dkey(new Date(Y, CM, d)), c = dc[k] || 0, td = k === todayK ? ' td' : ''; cal += c ? `<button class="${c >= 3 ? 'l3' : c === 2 ? 'l2' : ''}${td}" data-day="${k}" aria-label="${CM + 1}월 ${d}일 기록 ${c}개">${d}</button>` : `<span class="c${td}">${d}</span>` }
  // 다가오는 일정
  const up = items.filter(x => x.d > T).sort((a, b) => a.d - b.d).slice(0, 5);
  const upHtml = up.length ? `<div class="box2"><h3>다가오는 일정</h3>${up.map(x => `<button class="up" data-id="${esc(x.n.id)}"><b>${esc(ago(x.d))}</b><span>${esc(`${x.d.getMonth() + 1}/${x.d.getDate()} `)}${esc(x.n.title || '제목 없음')}</span></button>`).join('')}</div>` : '';
  const side = `<aside class="tside">
    ${upHtml}
    <div class="ynav"><button class="ibtn" data-y="-1" aria-label="이전 해">${ICON.chevL}</button><b>${Y}년</b><button class="ibtn" data-y="1" aria-label="다음 해">${ICON.chev}</button></div>
    <button class="yall${YV ? ' on' : ''}" data-m="-1">${Y}년 한눈에 보기 · 기록 ${inY.length}개</button>
    <div class="months">${mc.map((c, i) => `<button class="mb${c ? ' has' : ''}${i === M && !ws.length ? ' on' : ''}" data-m="${i}" aria-label="${i + 1}월 기록 ${c}개"><i style="height:${c ? Math.max(8, c / mx * 100) : 3}%"></i><span>${i + 1}</span></button>`).join('')}</div>
    ${YV ? '' : `<div class="ynav"><span class="mstat"><b>${M + 1}월</b>기록 ${mc[M]}개 · 기록한 날 ${Object.keys(dc).length}일</span><span><button class="today caltog" data-act="cal">${S.calOpen ? '달력 접기' : '달력 보기'}</button><button class="today" data-act="today">오늘로</button></span></div>
    <div class="cal">${cal}</div>`}
  </aside>`;
  let feed = '', lastM = '';
  if (ws.length) {
    feed += `<div class="mhead">‘${esc(S.tlQ.trim())}’ 찾은 기록 ${list.length}개</div>`;
    const past = days.filter(k => parseKey(k) <= T);
    if (past.length) { const d = parseKey(past[0]); feed += `<div class="recent">가장 최근: <b>${esc(fmtDay(d))}</b> · ${esc(ago(d))}${past.length > 1 ? ` · 모두 ${past.length}번` : ''}</div>` }
  } else if (Y === T.getFullYear() && M === T.getMonth()) {
    // n년 전 오늘
    const md = `${String(T.getMonth() + 1).padStart(2, '0')}-${String(T.getDate()).padStart(2, '0')}`;
    const otd = items.filter(x => x.d.getFullYear() < Y && dkey(x.d).slice(5) === md).sort((a, b) => b.d - a.d);
    if (otd.length) feed += `<div class="otd"><h3>이날의 기록</h3>${otd.slice(0, 5).map(x => `<button class="up" data-id="${esc(x.n.id)}"><b>${Y - x.d.getFullYear()}년 전</b><span>${esc(x.n.title || snippet(x.n.text, [], 40) || '제목 없음')}</span></button>`).join('')}</div>`;
  }
  if (!ws.length) {
    const caps = items.filter(x => x.n.capture && x.n.thumb);
    if (caps.length) {
      let h = 0; for (const ch of dkey(T)) h = (h * 31 + ch.charCodeAt(0)) | 0;
      const x = caps[(Math.abs(h) + S.reShift) % caps.length].n, ii = imgIds(x.html)[0];
      feed = `<div class="re"><h3>오늘 다시 보기${caps.length > 1 ? '<button data-act="reshift">다른 것 보기</button>' : ''}</h3><button class="tc" data-id="${esc(x.id)}">${ii ? `<img class="big" data-img="${esc(ii)}" data-col="${esc(imgColOf(x))}" alt="">` : ''}<b>${esc(x.title || '제목 없음')}</b><span class="meta">${esc(nbName(noteNb(x)))} · ${esc(ago(dateOf(x)))} 저장</span></button></div>` + feed;
    }
  }
  if (YV) {
    feed = `<div class="mhead">${Y}년 한눈에 보기</div>`;
    for (let m = 0; m < 12; m++) {
      const ms = inY.filter(x => x.d.getMonth() === m).sort((a, b) => a.d - b.d || (a.n.created || 0) - (b.n.created || 0));
      if (!ms.length) continue;
      feed += `<section class="ymon"><button class="ymh" data-m="${m}"><b>${m + 1}월</b><span>기록 ${ms.length}개 · 자세히 ›</span></button><div class="yml">${ms.map(({ n, d }) => `<button class="yrow" data-id="${esc(n.id)}"><span class="yd${d.getDay() === 0 ? ' sun' : ''}">${d.getMonth() + 1}.${d.getDate()}(${WD[d.getDay()]})</span>${yTitle(n)}${(n.tags || []).slice(0, 2).map(t => `<em>#${esc(t)}</em>`).join('')}</button>`).join('')}</div></section>`;
    }
    if (!inY.length) feed += `<div class="tempty">${Y}년에는 기록이 없어요</div>`;
  } else if (!days.length) feed += `<div class="tempty">${ws.length ? '찾는 내용이 든 기록이 없어요' : `${Y}년 ${M + 1}월에는 기록이 없어요`}</div>`;
  days.forEach(k => {
    const d = parseKey(k);
    const mk = k.slice(0, 7); if (ws.length && mk !== lastM) { feed += `<div class="mhead">${d.getFullYear()}년 ${d.getMonth() + 1}월</div>`; lastM = mk }
    const ns = byDay[k].sort((a, b) => (a.n.created || 0) - (b.n.created || 0));
    feed += `<section class="day" id="d-${k}"><div class="dh${d.getDay() === 0 ? ' sun' : ''}"><b>${d.getDate()}</b><span>${WD[d.getDay()]}요일</span>${ws.length || d > T ? `<span class="ago">${esc(ago(d))}</span>` : ''}</div><div class="dn">${ns.map(({ n }) => {
      const nb = nbName(noteNb(n)), im = imgIds(n.html).length;
      const ee = n.dateEnd && /^\d{4}-\d\d-\d\d$/.test(n.dateEnd) ? parseKey(n.dateEnd) : null;
      return `<button class="tc" data-id="${esc(n.id)}">${thumbTag(n)}<b>${hl(n.title || '제목 없음', ws)}</b><p>${hl(snippet(n.text, ws, 320), ws) || (im ? '' : '내용 없음')}</p><span class="meta">${ee ? `<em>~${ee.getMonth() + 1}.${ee.getDate()}까지</em>` : ''}${nb ? `<span>${esc(nb)}</span>` : ''}${n.shared && n.authorName ? `<span>${esc(n.authorName)}</span>` : ''}${im ? `<span>사진 ${im}장</span>` : ''}${(n.tags || []).slice(0, 4).map(t => `<em>#${esc(t)}</em>`).join('')}</span></button>`
    }).join('')}</div></section>`;
  });
  B.classList.toggle('q', !!ws.length); B.classList.toggle('calopen', !!S.calOpen); B.classList.toggle('yv', YV);
  B.innerHTML = side + `<div class="feed">${feed}</div>`;
  B.querySelectorAll('img.big[data-col]').forEach(img => loadImages({ querySelectorAll: () => [img] }, img.dataset.col));
}
// 제목이 날짜뿐이면 본문 앞부분을 보여줘요 (예: '4.3(월)' → 본문 첫 줄)
const DPRE = /^\s*(?:\d{2,4}\s*[.년]\s*)?\d{1,2}\s*[.,월원윌]\s*\d{1,2}\s*일?\s*(?:[(<]\s*[월화수목금토일]\s*[)>]?)?\s*(?:~\s*(?:\d{1,2}\s*[.월]\s*)?\d{1,2}\s*일?\s*(?:[(<]\s*[월화수목금토일]\s*[)>]?)?)?\s*[-:,]?\s*/;
function yLabel(n) {
  const rest = (n.title || '').replace(DPRE, '').trim();
  const body = (n.text || '').replace(DPRE, '').replace(/\s+/g, ' ').replace(/^[\s※*·\-<>]+/, '').trim();
  const t = rest.length >= 2 ? rest + (body && !body.startsWith(rest) ? ' — ' + body : '') : body;
  return (t || n.title || '제목 없음').slice(0, 90);
}
// 제목을 보여주고, 제목이 날짜뿐이면 본문 앞부분을 흐리게 보여줘요
function yTitle(n) {
  const rest = (n.title || '').replace(/^\s*\d{1,2}:\d{1,2}\s*\([월화수목금토일]\)/, '').replace(DPRE, '').replace(/^[\s<>()\-]+|[\s<>]+$/g, '').trim();
  if (rest.length >= 2) return `<span class="yt"><b>${esc(rest)}</b></span>`;
  const body = (n.text || '').replace(DPRE, '').replace(/\s+/g, ' ').replace(/^[\s※*·\-<>]+/, '').trim();
  return `<span class="yt dim">${esc(body.slice(0, 60) || n.title || '제목 없음')}</span>`;
}
function applyMode() {
  const tl = S.view === 'timeline';
  document.body.classList.toggle('tl', tl && !S.openId);
  document.body.classList.toggle('tlo', tl && !!S.openId);
  if (tl && !S.openId) renderTimeline();
}
function renderAll() { renderNav(); renderList(); applyMode() }

/* ================= 편집기 ================= */
const ed = $('ed'), title = $('title');
function renderNbSel(n) {
  const all = nbsSorted(), opt = b => `<option value="${esc(b.id)}">${esc(b.name)}</option>`;
  $('nbSel').innerHTML = `<option value="">노트북 없음</option><option value="${FAMNB}">가족 공유 (함께 보기)</option>` + all.filter(b => !b.stack).map(opt).join('') + stacksList().map(s => `<optgroup label="${esc(s)}">${all.filter(b => b.stack === s).map(opt).join('')}</optgroup>`).join('') + `<option value="__new">+ 새 노트북…</option>`;
  $('nbSel').value = n.shared ? FAMNB : (n.notebook && S.nbs.has(n.notebook) ? n.notebook : '');
}
function renderTags(n) {
  const box = $('tags'); box.querySelectorAll('.tag').forEach(e => e.remove());
  const frag = document.createDocumentFragment();
  (n.tags || []).forEach(t => { const s = document.createElement('span'); s.className = 'tag'; s.textContent = '#' + t; const b = document.createElement('button'); b.innerHTML = ICON.x; b.setAttribute('aria-label', t + ' 태그 빼기'); b.dataset.untag = t; s.appendChild(b); frag.appendChild(s) });
  box.insertBefore(frag, $('tagIn'));
  renderCats(n);
}
const CATS = [['가족', '가족'], ['친구·모임', '모임'], ['회사·일', '일·업무'], ['건강', '건강·병원'], ['여행', '여행·나들이'], ['취미·운동', '운동·취미'], ['집·생활', '집·생활'], ['돈·계약', '돈·계약']];
function renderCats(n) {
  const box = $('cats'); if (!box) return;
  const has = new Set(n.tags || []);
  box.innerHTML = '<span class="cl">분류</span>' + CATS.map(([l, t]) => `<button class="cat${has.has(t) ? ' on' : ''}" data-cat="${esc(t)}" aria-pressed="${has.has(t)}">${esc(l)}</button>`).join('');
  box.hidden = !!n.trashed;
}
function renderMeta(n) { $('meta').textContent = (n.shared && n.authorName ? n.authorName + ' 작성 · ' : '') + '고친 날 ' + fmtLong(n.updated) }
function renderEditor() {
  const n = S.notes.get(S.openId);
  $('blank').hidden = !!n; $('blank').style.display = n ? 'none' : '';
  $('editor').hidden = !n; $('editor').style.display = n ? 'contents' : 'none';
  if (!n) return;
  title.value = n.title || '';
  ed.innerHTML = clean(n.html); loadImages(ed, imgColOf(n));
  $('ndate').value = dkey(dateOf(n));
  const tr = !!n.trashed;
  ed.contentEditable = tr ? 'false' : 'true'; title.readOnly = tr; $('tagIn').hidden = tr; $('tbar').style.display = tr ? 'none' : ''; $('ndate').disabled = tr;
  $('trashbar').hidden = !tr; $('trash').hidden = tr; $('pin').hidden = tr;
  $('pin').classList.toggle('pinon', !!n.pinned); $('pin').setAttribute('aria-pressed', !!n.pinned);
  renderNbSel(n); renderTags(n); renderMeta(n);
}
function touch(n) { n.updated = Date.now(); queueSave(n.id) }
function queueSave(id) { dirty.add(id); setStatus('saving'); clearTimeout(timers[id]); timers[id] = setTimeout(() => flush(id), 700) }
function flush(id) { if (!dirty.has(id)) return; clearTimeout(timers[id]); dirty.delete(id); const n = S.notes.get(id); if (n) persist('n', n) }
function edHtml() { const c = ed.cloneNode(true); c.querySelectorAll('img[data-img]').forEach(i => { i.removeAttribute('src'); i.removeAttribute('alt') }); return c.innerHTML }
function onEdit() {
  const n = S.notes.get(S.openId); if (!n || n.trashed) return;
  n.html = edHtml(); n.text = (ed.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 20000);
  touch(n); renderMeta(n); renderListSoon();
}
let rl; function renderListSoon() { clearTimeout(rl); rl = setTimeout(renderList, 250) }
const isEmpty = n => n && !(n.title || '').trim() && !(n.text || '').trim() && !(n.tags || []).length && !/<(img|hr|li)/i.test(n.html || '');
const fresh = new Set();
function leaveNote() {
  const id = S.openId; if (!id) return; flush(id);
  const n = S.notes.get(id);
  if (n && fresh.has(id) && isEmpty(n)) { S.notes.delete(id); S.own.delete(id); S.shared.delete(id); removeNote(n) }
  fresh.delete(id);
}
function openNote(id) { if (S.openId && S.openId !== id) leaveNote(); S.openId = id; renderEditor(); setPane(id ? 'editor' : 'list'); renderAll() }
function setPane(p) { document.body.dataset.pane = p }
function closeNote() { leaveNote(); S.openId = null; renderEditor(); setPane('list'); renderAll() }

function newNote() {
  const v = S.view, t = Date.now();
  const n = { id: gid(), title: '', html: '', text: '', notebook: v.startsWith('nb:') ? v.slice(3) : '', tags: v.startsWith('tag:') ? [v.slice(4)] : [], pinned: v === 'pinned', trashed: false, shared: v === 'family', date: dkey(today()), created: t, updated: t };
  if (n.shared) { n.owner = uid; n.authorName = me.name }
  fresh.add(n.id); (n.shared ? S.shared : S.own).set(n.id, n); S.notes.set(n.id, n);
  if (v === 'trash') S.view = 'timeline';
  S.q = ''; $('q').value = '';
  document.body.classList.remove('drawer');
  openNote(n.id); persist('n', n);
  setTimeout(() => title.focus(), 40);
}

title.addEventListener('input', () => { const n = S.notes.get(S.openId); if (!n) return; n.title = title.value; touch(n); renderListSoon() });
title.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); ed.focus() } });
$('ndate').addEventListener('change', e => { const n = S.notes.get(S.openId); if (!n || !e.target.value) return; n.date = e.target.value; touch(n); renderAll() });
ed.addEventListener('input', onEdit);
ed.addEventListener('paste', async e => {
  const cd = e.clipboardData; if (!cd) return;
  const file = [...(cd.files || [])].find(f => f.type.startsWith('image/'));
  if (file) { e.preventDefault(); insertPhoto(file); return }
  const h = cd.getData('text/html'); if (h) { e.preventDefault(); document.execCommand('insertHTML', false, clean(h)) }
});
ed.addEventListener('click', e => {
  const li = e.target.closest && e.target.closest('ul.todo>li'); if (!li || ed.contentEditable !== 'true') return;
  const r = li.getBoundingClientRect(); const x = e.clientX - r.left;
  if (x < 30) { li.toggleAttribute('data-done'); if (li.hasAttribute('data-done')) li.setAttribute('data-done', '1'); onEdit() }
});
ed.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) setTimeout(() => { const li = selNode()?.closest?.('ul.todo>li'); if (li && !li.textContent.trim()) li.removeAttribute('data-done') }, 0) });
function selNode() { const s = getSelection(); if (!s.rangeCount) return null; let n = s.anchorNode; return n && n.nodeType === 3 ? n.parentElement : n }
let savedRange = null;
async function insertPhoto(file) {
  const n = S.notes.get(S.openId); if (!n) return;
  toast('사진을 줄여서 저장하는 중…');
  let r; try { r = await saveImage(imgColOf(n), file) } catch (e) { r = null }
  if (!r) { toast('이 사진은 넣지 못했어요'); return }
  ed.focus();
  if (savedRange && ed.contains(savedRange.startContainer)) { const s = getSelection(); s.removeAllRanges(); s.addRange(savedRange) }
  document.execCommand('insertHTML', false, `<img data-img="${esc(r.id)}" src="${r.data}" width="${r.w}" height="${r.h}"><div><br></div>`);
  if (!n.thumb && r.thumb) n.thumb = r.thumb;
  onEdit(); toast('사진을 넣었어요');
}
$('photoIn').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) insertPhoto(f) });
function cmd(c) {
  if (c === 'photo') { const s = getSelection(); savedRange = s.rangeCount && ed.contains(s.anchorNode) ? s.getRangeAt(0).cloneRange() : null; $('photoIn').click(); return }
  ed.focus();
  if (c === 'h2' || c === 'h3' || c === 'p') document.execCommand('formatBlock', false, c === 'p' ? 'div' : c);
  else if (c === 'quote') document.execCommand('formatBlock', false, 'blockquote');
  else if (c === 'todo') {
    const n = selNode(); const ul = n && n.closest && n.closest('ul');
    if (ul && ed.contains(ul)) { ul.classList.toggle('todo'); if (!ul.classList.contains('todo')) ul.querySelectorAll('li').forEach(l => l.removeAttribute('data-done')); if (!ul.className) ul.removeAttribute('class') }
    else { document.execCommand('insertUnorderedList'); const u = selNode()?.closest?.('ul'); if (u) u.classList.add('todo') }
  }
  else document.execCommand(c, false, null);
  onEdit();
}
$('tbar').addEventListener('mousedown', e => { if (e.target.closest('button')) e.preventDefault() });
$('tbar').addEventListener('click', e => { const b = e.target.closest('button[data-c]'); if (b) cmd(b.dataset.c) });

$('cats').addEventListener('click', e => {
  const b = e.target.closest('[data-cat]'); const n = S.notes.get(S.openId); if (!b || !n || n.trashed) return;
  const t = b.dataset.cat, tags = n.tags || [];
  n.tags = tags.includes(t) ? tags.filter(x => x !== t) : [...tags, t];
  touch(n); renderTags(n); renderAll();
});
$('tagIn').addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ',') && !e.isComposing) { e.preventDefault(); addTag($('tagIn').value) }
  else if (e.key === 'Backspace' && !$('tagIn').value) { const n = S.notes.get(S.openId); if (n && n.tags && n.tags.length) { n.tags = n.tags.slice(0, -1); touch(n); renderTags(n); renderAll() } }
});
$('tagIn').addEventListener('blur', () => { if ($('tagIn').value.trim()) addTag($('tagIn').value) });
function addTag(v) {
  const n = S.notes.get(S.openId); if (!n) return;
  const ts = v.split(',').map(s => s.trim().replace(/^#/, '')).filter(Boolean);
  n.tags = [...new Set([...(n.tags || []), ...ts])]; $('tagIn').value = ''; touch(n); renderTags(n); renderAll();
}
$('tags').addEventListener('click', e => { const b = e.target.closest('[data-untag]'); if (!b) return; const n = S.notes.get(S.openId); n.tags = (n.tags || []).filter(t => t !== b.dataset.untag); touch(n); renderTags(n); renderAll() });

async function setShared(n, toShared) {
  if (!!n.shared === toShared) return;
  flush(n.id);
  const oldCol = colOf(n), oldImg = imgColOf(n), ids = imgIds(n.html);
  const was = { ...n };
  n.shared = toShared; if (toShared) { n.owner = uid; n.authorName = me.name; n.notebook = '' }
  const newImg = imgColOf(n);
  try {
    await copyImages(ids, oldImg, newImg);
    await store.put(colOf(n), n.id, n);
    await store.del(oldCol, n.id);
    (toShared ? S.own : S.shared).delete(n.id); (toShared ? S.shared : S.own).set(n.id, n);
    if (!toShared || (n.owner === uid)) deleteImages(ids, oldImg);
    toast(toShared ? '가족 공유로 옮겼어요. 가족 모두 볼 수 있어요' : '내 노트로 옮겼어요');
  } catch (e) { Object.assign(n, was); toast('옮기지 못했어요. 다시 해 주세요') }
}
$('nbSel').addEventListener('change', async e => {
  const n = S.notes.get(S.openId); if (!n) return; let v = e.target.value;
  if (v === '__new') { const r = await manageNb(null); if (!r || r.del) { renderNbSel(n); return } v = (await createNb(r.name, r.stack)).id }
  if (v === FAMNB) { if (!n.shared) { if (!await ask({ title: '가족 공유로 옮길까요?', msg: '가족 목록에 있는 사람 모두가 이 노트를 보고 고칠 수 있게 돼요.', ok: '옮기기' })) { renderNbSel(n); return } await setShared(n, true) } }
  else { if (n.shared) await setShared(n, false); n.notebook = v; touch(n) }
  renderEditor(); renderAll();
});
$('pin').onclick = () => { const n = S.notes.get(S.openId); if (!n) return; n.pinned = !n.pinned; touch(n); renderEditor(); renderAll() };
$('trash').onclick = () => { const n = S.notes.get(S.openId); if (!n) return; n.trashed = true; n.pinned = false; touch(n); flush(n.id); fresh.delete(n.id); S.openId = null; renderEditor(); setPane('list'); renderAll(); toast('휴지통으로 옮겼어요') };
$('restore').onclick = () => { const n = S.notes.get(S.openId); if (!n) return; n.trashed = false; touch(n); flush(n.id); renderEditor(); renderAll(); toast('노트를 복원했어요') };
async function purge(n) { S.notes.delete(n.id); S.own.delete(n.id); S.shared.delete(n.id); await removeNote(n); deleteImages(imgIds(n.html), imgColOf(n)) }
$('purge').onclick = async () => { const n = S.notes.get(S.openId); if (!n) return; if (!await ask({ title: '영구 삭제할까요?', msg: '‘' + (n.title || '제목 없음') + '’ 노트를 지우면 되돌릴 수 없어요.', ok: '영구 삭제', danger: true })) return; await purge(n); S.openId = null; renderEditor(); setPane('list'); renderAll() };
$('emptyTrash').onclick = async () => { const t = [...S.notes.values()].filter(n => n.trashed); if (!await ask({ title: '휴지통을 비울까요?', msg: `노트 ${t.length}개가 영구 삭제되고 되돌릴 수 없어요.`, ok: '모두 삭제', danger: true })) return; for (const n of t) await purge(n); if (S.openId && !S.notes.get(S.openId)) { S.openId = null; renderEditor() } renderAll() };
$('back').onclick = closeNote;

/* ================= 노트북 ================= */
async function createNb(name, stack = '') {
  const ex = [...S.nbs.values()].find(b => b.name === name); if (ex) return ex;
  const b = { id: gid(), name, stack, created: Date.now() }; S.nbs.set(b.id, b); await persist('b', b); renderNav(); return b;
}
function manageNb(b) {
  return new Promise(res => {
    $('nbmT').textContent = b ? '노트북 관리' : '새 노트북';
    $('nbmName').value = b ? b.name : '';
    $('nbmStack').value = b ? (b.stack || '') : (S.view.startsWith('st:') ? S.view.slice(3) : '');
    $('stackList').innerHTML = stacksList().map(s => `<option value="${esc(s)}"></option>`).join('');
    $('nbmDel').hidden = !b; $('nbmOk').textContent = b ? '저장' : '만들기';
    $('nbm').hidden = false; setTimeout(() => $('nbmName').focus(), 30);
    const done = v => { $('nbm').hidden = true; $('nbmOk').onclick = $('nbmNo').onclick = $('nbmDel').onclick = null; res(v) };
    $('nbmOk').onclick = () => { const name = $('nbmName').value.trim(); if (!name) { $('nbmName').focus(); return } done({ name, stack: $('nbmStack').value.trim() }) };
    $('nbmNo').onclick = () => done(null);
    $('nbmDel').onclick = () => done({ del: true });
  });
}
for (const id of ['nbmName', 'nbmStack']) $(id).addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) $('nbmOk').click() });
$('nav').addEventListener('click', async e => {
  const tog = e.target.closest('[data-tog]');
  if (tog) { const s = tog.dataset.tog; openStacks.has(s) ? openStacks.delete(s) : openStacks.add(s); saveOpen(); renderNav(); return }
  const sm = e.target.closest('[data-stmore]');
  if (sm) {
    const old = sm.dataset.stmore;
    const name = await ask({ title: '스택 이름 바꾸기', msg: '이름을 지우면 스택만 풀리고 안의 노트북과 노트는 그대로 남아요.', input: old, ok: '확인' });
    if (name === null || name === old) return;
    for (const b of [...S.nbs.values()].filter(b => b.stack === old)) { b.stack = name; await persist('b', b) }
    if (openStacks.delete(old) && name) openStacks.add(name); saveOpen();
    if (S.view === 'st:' + old) S.view = name ? 'st:' + name : 'all';
    renderAll(); return;
  }
  const more = e.target.closest('[data-nbmore]');
  if (more) {
    const b = S.nbs.get(more.dataset.nbmore); if (!b) return;
    const r = await manageNb(b); if (!r) return;
    if (r.del) {
      const ns = [...S.notes.values()].filter(n => !n.shared && n.notebook === b.id);
      if (!await ask({ title: '‘' + b.name + '’ 노트북을 삭제할까요?', msg: `노트 ${ns.length}개는 지워지지 않고 ‘노트북 없음’으로 옮겨져요.`, ok: '삭제', danger: true })) return;
      for (const n of ns) { n.notebook = ''; n.updated = Date.now(); await persist('n', n) }
      S.nbs.delete(b.id); try { await store.del(P_NBS(), b.id) } catch (e) { } if (S.view === 'nb:' + b.id) S.view = 'all';
    } else { b.name = r.name; b.stack = r.stack; if (r.stack) { openStacks.add(r.stack); saveOpen() } await persist('b', b) }
    renderAll(); if (S.openId && S.notes.get(S.openId)) renderNbSel(S.notes.get(S.openId)); return;
  }
  if (e.target.closest('#addNb')) { const r = await manageNb(null); if (r && !r.del) { const b = await createNb(r.name, r.stack); if (r.stack) { openStacks.add(r.stack); saveOpen() } S.view = 'nb:' + b.id; renderAll() } return }
  const v = e.target.closest('[data-view]');
  if (v) { S.view = v.dataset.view; if (S.openId) { leaveNote(); S.openId = null; renderEditor() } document.body.classList.remove('drawer'); setPane('list'); renderAll() }
});

/* ================= 목록/타임라인 이벤트 ================= */
$('list').addEventListener('click', e => {
  const c = e.target.closest('.card'); if (c) { openNote(c.dataset.id); return }
  const a = e.target.closest('[data-act]'); if (a) { if (a.dataset.act === 'new') newNote(); else openImport() }
});
$('q').addEventListener('input', e => { S.q = e.target.value; renderList() });
$('sort').innerHTML = '<option value="date">기록 날짜순</option><option value="updated">최근 수정순</option><option value="created">최근 생성순</option><option value="title">제목순</option>';
$('sort').addEventListener('change', e => { S.sort = e.target.value; try { localStorage.setItem('notejang.sort', S.sort) } catch (_) { } renderList() });
$('brand').onclick = () => { // 로고를 누르면 처음 화면(이번 달 타임라인)으로
  if (S.openId) { leaveNote(); S.openId = null; renderEditor() }
  const t = new Date(); S.view = 'timeline'; S.tlY = t.getFullYear(); S.tlM = t.getMonth(); S.tlQ = ''; $('tq').value = '';
  document.body.classList.remove('drawer'); setPane('list'); renderAll(); $('tscroll').scrollTop = 0;
};
$('newNote').onclick = newNote; $('fab').onclick = newNote; $('tlNew').onclick = newNote;
$('openSide').onclick = $('openSide2').onclick = () => document.body.classList.add('drawer');
$('scrim').onclick = () => document.body.classList.remove('drawer');
addEventListener('keydown', e => { if (e.key === 'Escape') { document.body.classList.remove('drawer'); $('imp').hidden = true } });
$('tlp').addEventListener('click', e => {
  const c = e.target.closest('[data-id]'); if (c) { openNote(c.dataset.id); return }
  const y = e.target.closest('[data-y]'); if (y) { S.tlY += +y.dataset.y; S.tlQ = ''; $('tq').value = ''; renderTimeline(); return }
  const m = e.target.closest('[data-m]'); if (m) { S.tlM = +m.dataset.m; S.tlQ = ''; $('tq').value = ''; renderTimeline(); $('tscroll').scrollTop = 0; return }
  const d = e.target.closest('[data-day]'); if (d) { document.getElementById('d-' + d.dataset.day)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth', block: 'start' }); return }
  const a = e.target.closest('[data-act]'); if (a) { if (a.dataset.act === 'cal') { S.calOpen = !S.calOpen; renderTimeline(); return } if (a.dataset.act === 'reshift') { S.reShift++; renderTimeline(); return } if (a.dataset.act === 'today') { const t = new Date(); S.tlY = t.getFullYear(); S.tlM = t.getMonth(); S.tlQ = ''; $('tq').value = ''; renderTimeline() } else if (a.dataset.act === 'new') newNote(); else openImport() }
});
let tqT; $('tq').addEventListener('input', e => { S.tlQ = e.target.value; clearTimeout(tqT); tqT = setTimeout(() => { renderTimeline(); $('tscroll').scrollTop = 0 }, 200) });

/* ================= 글씨 크게 ================= */
function setBig(on) { document.documentElement.classList.toggle('big', on); $('bigState').textContent = on ? '켜짐' : '꺼짐'; try { localStorage.setItem('notejang.big', on ? '1' : '') } catch (e) { } }
$('btnBig').onclick = () => setBig(!document.documentElement.classList.contains('big'));
try { setBig(localStorage.getItem('notejang.big') === '1') } catch (e) { }

/* ================= 에버노트 가져오기 ================= */
// en-media의 hash(MD5)로 첨부 이미지를 찾기 위한 MD5
function md5(bytes) {
  const K = new Int32Array(64), Sx = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296);
  const len = bytes.length, nb = ((len + 8) >>> 6) + 1, W = new Int32Array(nb * 16);
  for (let i = 0; i < len; i++) W[i >> 2] |= bytes[i] << ((i % 4) * 8);
  W[len >> 2] |= 0x80 << ((len % 4) * 8); W[nb * 16 - 2] = len * 8; W[nb * 16 - 1] = Math.floor(len / 536870912);
  let a0 = 0x67452301, b0 = 0xefcdab89 | 0, c0 = 0x98badcfe | 0, d0 = 0x10325476;
  for (let o = 0; o < W.length; o += 16) {
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i } else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16 } else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16 } else { F = C ^ (B | ~D); g = (7 * i) % 16 }
      const s = Sx[(i >> 4) * 4 + (i % 4)]; F = (F + A + K[i] + W[o + g]) | 0; A = D; D = C; C = B; B = (B + ((F << s) | (F >>> (32 - s)))) | 0;
    }
    a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
  }
  return [a0, b0, c0, d0].map(v => { let h = ''; for (let i = 0; i < 4; i++) h += ((v >>> (i * 8)) & 255).toString(16).padStart(2, '0'); return h }).join('');
}
const b64bytes = s => { const bin = atob(s.replace(/\s+/g, '')); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u };
function enDate(s) { const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)/.exec(s || ''); return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null }
function enmlToHtml(raw, res) {
  raw = (raw || '').replace(/<(en-todo|en-media|en-crypt)\b([^>]*?)\/>/gi, '<$1$2></$1>');
  const doc = new DOMParser().parseFromString(raw, 'text/html');
  doc.querySelectorAll('en-todo').forEach(t => { while (t.firstChild) t.parentNode.insertBefore(t.firstChild, t.nextSibling) });
  const jobs = []; let skipped = 0;
  doc.querySelectorAll('en-media').forEach(m => {
    const r = res.get((m.getAttribute('hash') || '').toLowerCase());
    if (r && r.mime.startsWith('image/')) { const id = gid(); jobs.push({ id, r }); const img = doc.createElement('img'); img.setAttribute('data-img', id); m.replaceWith(img) }
    else { skipped++; const s = doc.createElement('span'); s.textContent = `[첨부 파일${r && r.name ? ': ' + r.name : ''}]`; m.replaceWith(s) }
  });
  doc.querySelectorAll('en-crypt').forEach(m => { const s = doc.createElement('span'); s.textContent = '[암호화된 텍스트]'; m.replaceWith(s) });
  doc.querySelectorAll('en-todo').forEach(t => {
    const done = String(t.getAttribute('checked')).toLowerCase() === 'true';
    const blk = t.parentElement; t.remove();
    if (!blk || /^(EN-NOTE|BODY)$/.test(blk.tagName)) return;
    if (blk.tagName === 'LI') { blk.parentElement && blk.parentElement.classList.add('todo'); if (done) blk.setAttribute('data-done', '1'); return }
    const li = doc.createElement('li'); if (done) li.setAttribute('data-done', '1');
    while (blk.firstChild) li.appendChild(blk.firstChild);
    const prev = blk.previousElementSibling;
    if (prev && prev.tagName === 'UL' && prev.classList.contains('todo')) { prev.appendChild(li); blk.remove() }
    else { const ul = doc.createElement('ul'); ul.className = 'todo'; ul.appendChild(li); blk.replaceWith(ul) }
  });
  const root = doc.querySelector('en-note') || doc.body;
  return { html: clean(root.innerHTML), jobs, skipped };
}
function openImport() { document.body.classList.remove('drawer'); $('impProg').hidden = true; $('imp').hidden = false }
$('btnImport').onclick = openImport;
$('impClose').onclick = () => $('imp').hidden = true;
$('file').addEventListener('change', e => { importFiles([...e.target.files]); e.target.value = '' });
const drop = $('drop');
['dragenter', 'dragover'].forEach(x => drop.addEventListener(x, e => { e.preventDefault(); drop.classList.add('over') }));
['dragleave', 'drop'].forEach(x => drop.addEventListener(x, e => { e.preventDefault(); drop.classList.remove('over') }));
drop.addEventListener('drop', e => importFiles([...e.dataTransfer.files]));
const JSZIP = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
async function expandZips(files, txt) {
  const out = [];
  for (const f of files) {
    if (!/\.zip$/i.test(f.name)) { out.push(f); continue }
    txt.textContent = f.name + ' 압축 푸는 중…';
    if (!window.JSZip) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = JSZIP; s.onload = ok; s.onerror = no; document.head.appendChild(s) });
    const z = await window.JSZip.loadAsync(f);
    const names = Object.keys(z.files).filter(n => /\.enex$/i.test(n) && !z.files[n].dir).sort();
    for (const n of names) out.push(new File([await z.files[n].async('blob')], n.split('/').pop(), { type: 'application/xml' }));
  }
  return out;
}
async function importFiles(files) {
  if (!files.length || !store) return;
  $('impProg').hidden = false; const txt = $('impTxt'), bar = $('impBar');
  try { files = await expandZips(files, txt) } catch (e) { txt.textContent = '압축 파일을 풀지 못했어요. 인터넷 연결을 확인해 주세요.'; return }
  const mode = document.querySelector('input[name=imode]:checked')?.value || 'file';
  const dedupe = $('dedupe').checked;
  const key = (t, c) => (t || '').trim() + '|' + Math.floor((c || 0) / 1000);
  const seen = new Set([...S.notes.values()].map(n => key(n.title, n.created)));
  let total = 0, done = 0, fail = 0, skip = 0, pics = 0, files0 = 0, firstView = null; const jobs = [];
  for (const f of files) {
    txt.textContent = f.name + ' 읽는 중…';
    let xml; try { xml = new DOMParser().parseFromString(await f.text(), 'application/xml') } catch (e) { fail++; continue }
    if (xml.querySelector('parsererror') || !xml.querySelector('en-export')) { toast(f.name + '은(는) ENEX 파일이 아니에요'); continue }
    const notes = [...xml.querySelectorAll('en-export > note')]; if (!notes.length) continue;
    let nbId = null;
    const organized = xml.documentElement.getAttribute('application') === 'notejang-organized';
    if (organized) { notes.forEach(x => jobs.push([x, null, true])); total += notes.length; continue }
    if (mode === 'file') { const nb = await createNb(f.name.replace(/\.enex$/i, '').trim() || '가져온 노트'); nbId = nb.id; firstView = firstView || 'nb:' + nb.id }
    notes.forEach(x => jobs.push([x, nbId])); total += notes.length;
  }
  for (const [x, fileNb, org] of jobs) {
    const g = s => x.querySelector(s)?.textContent || '';
    const cr = enDate(g('created'));
    done++; bar.style.width = (done / total * 100) + '%';
    if (dedupe) { const k = key(g('title'), cr); if (seen.has(k)) { skip++; continue } seen.add(k) }
    // 첨부 자료(hash → 데이터)
    const res = new Map();
    x.querySelectorAll(':scope > resource').forEach(r => {
      const data = r.querySelector('data')?.textContent || ''; if (!data) return;
      try { const bytes = b64bytes(data); res.set(md5(bytes), { mime: r.querySelector('mime')?.textContent || '', bytes, name: r.querySelector('resource-attributes > file-name')?.textContent || '' }) } catch (e) { }
    });
    const conv = enmlToHtml(g('content'), res); files0 += conv.skipped;
    let html = conv.html; const text = plain(html).slice(0, 20000);
    if (html.length > 700000) html = '<div>' + esc(text) + '</div>';
    const now = Date.now();
    let nbId = fileNb, odate = '', oend = '';
    if (org) {
      const nbn = g('notejang-notebook').trim(), stn = g('notejang-stack').trim();
      if (nbn) { const nb = await createNb(nbn, stn); if (stn && nb.stack !== stn) { nb.stack = stn; await persist('b', nb) } nbId = nb.id }
      else nbId = '';
      odate = /^\d{4}-\d\d-\d\d$/.test(g('notejang-date')) ? g('notejang-date') : '';
      oend = /^\d{4}-\d\d-\d\d$/.test(g('notejang-date-end')) ? g('notejang-date-end') : '';
      firstView = firstView || 'timeline';
    } else if (!nbId) { const d = dateOf({ title: g('title'), created: cr || enDate(g('updated')) || now }), y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'); const nb = await createNb(`${y}.${m}월`, `${y}년`); nbId = nb.id; firstView = firstView || 'timeline' }
    const n = { id: gid(), title: g('title').trim(), html, text, notebook: nbId, tags: [...new Set([...x.querySelectorAll('tag')].map(t => t.textContent.trim()).filter(Boolean))], pinned: false, trashed: false, shared: false, date: odate, dateEnd: oend, source: /^https:\/\//.test(g('notejang-source')) ? g('notejang-source') : '', created: cr || now, updated: enDate(g('updated')) || cr || now };
    txt.textContent = `노트 ${done} / ${total}개 옮기는 중…`;
    for (const j of conv.jobs) {
      try { const bl = new Blob([j.r.bytes], { type: j.r.mime }); const r = await shrink(bl); if (r) { await store.put(P_IMG(), j.id, { ...r, created: now }); pics++; if (!n.thumb) n.thumb = await thumbOf(bl) } } catch (e) { }
    }
    S.own.set(n.id, n); S.notes.set(n.id, n);
    const ok = await persist('n', n); if (!ok) { fail++; S.own.delete(n.id); S.notes.delete(n.id) }
    if (done % 20 === 0) renderAll();
  }
  txt.textContent = total ? `노트 ${total - fail - skip}개를 가져왔어요` + (pics ? ` · 사진 ${pics}장` : '') + (skip ? ` · 이미 있던 ${skip}개는 건너뜀` : '') + (fail ? ` · ${fail}개 실패` : '') + (files0 ? ` · PDF 등 첨부 ${files0}개는 표시만 남김` : '') : '가져올 노트를 찾지 못했어요';
  bar.style.width = '100%';
  if (firstView) { S.view = firstView; S.q = ''; $('q').value = ''; S.tlY = null }
  renderAll();
}

/* 한 번만 쓰는 암호화 파일 가져오기: 주소 끝 #imp=파일&k=열쇠 (열쇠는 서버에 안 남아요) */
async function hashImport() {
  const h = new URLSearchParams(location.hash.slice(1)); const f = h.get('imp'), k = h.get('k');
  if (h.get('photos') && k && !store.demo) return hashPhotos(h.get('photos').split(','), k);
  if (!f || !k || !/^[\w.-]+$/.test(f) || store.demo) return;
  history.replaceState(null, '', location.pathname);
  openImport(); $('impProg').hidden = false; $('impTxt').textContent = '기록 파일 받는 중…';
  try {
    await new Promise(r => setTimeout(r, 4000)); // 기존 노트 목록을 먼저 받아서 중복을 건너뛰어요
    const buf = new Uint8Array(await (await fetch('./' + f, { cache: 'no-store' })).arrayBuffer());
    const raw = Uint8Array.from(atob(k.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
    const zip = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, key, buf.slice(12));
    await importFiles([new File([zip], 'import.zip', { type: 'application/zip' })]);
  } catch (e) { $('impTxt').textContent = '기록 파일을 열지 못했어요: ' + (e.message || e) }
}

/* 캡처에서 읽어 넣었던 '[캡처 속 글자]' 묶음을 지워요 */
function stripOcr(html) {
  if (!/\[캡처 속 글자\]/.test(html || '')) return html;
  const doc = new DOMParser().parseFromString('<div id="r">' + html + '</div>', 'text/html'), r = doc.getElementById('r');
  for (const d of [...r.querySelectorAll('div')]) {
    if (!d.isConnected || d.textContent.trim() !== '[캡처 속 글자]') continue;
    let n = d.nextElementSibling; d.remove();
    while (n) { const nx = n.nextElementSibling, empty = !n.textContent.trim() && !n.querySelector('img'); n.remove(); if (empty) break; n = nx }
  }
  return r.innerHTML;
}
/* 이미 가져온 노트에 원래 사진을 다시 붙여요 (한 번만 쓰는 기능) */
async function hashPhotos(files, k) {
  if (!files.every(f => /^[\w.-]+$/.test(f))) return;
  history.replaceState(null, '', location.pathname);
  openImport(); $('impProg').hidden = false; const txt = $('impTxt'), bar = $('impBar');
  txt.textContent = '사진 붙일 준비 중…';
  try {
    for (let i = 0; i < 40 && !S.loaded; i++) await new Promise(r => setTimeout(r, 500));
    await new Promise(r => setTimeout(r, 2000));
    const raw = Uint8Array.from(atob(k.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
    const idx = new Map(); for (const n of S.own.values()) idx.set((n.title || '').trim() + '|' + Math.floor((n.created || 0) / 1000), n);
    let notes = 0, pics = 0, miss = 0, skip = 0, fi = 0;
    for (const f of files) {
      fi++; txt.textContent = `사진 묶음 ${fi}/${files.length} 받는 중…`;
      const buf = new Uint8Array(await (await fetch('./' + f, { cache: 'no-store' })).arrayBuffer());
      const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, key, buf.slice(12));
      const recs = JSON.parse(new TextDecoder().decode(plainBuf));
      let ri = 0;
      for (const r of recs) {
        ri++; bar.style.width = ((fi - 1 + ri / recs.length) / files.length * 100) + '%';
        const n = idx.get((r.t || '').trim() + '|' + Math.floor((enDate(r.c) || 0) / 1000));
        if (!n) { miss++; continue }
        if (/data-evphotos/.test(n.html || '')) { skip++; continue }
        txt.textContent = `사진 붙이는 중… 노트 ${notes + 1}개째 · 사진 ${pics}장`;
        let add = `<div data-evphotos="1"><br></div><div><b>에버노트 사진 ${r.imgs.length}장</b></div>`;
        for (const im of r.imgs) {
          if (!/^data:image\/jpeg;base64,/.test(im.d)) continue;
          const id = gid(); await store.put(P_IMG(), id, { data: im.d, w: im.w, h: im.h, created: Date.now() }); imgCache.set(P_IMG() + '/' + id, im.d); pics++;
          add += `<img data-img="${id}" width="${im.w}" height="${im.h}"><div><br></div>`;
        }
        n.html = clean(stripOcr(n.html || '') + add); n.text = plain(n.html).slice(0, 20000);
        if (!n.thumb && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(r.th || '')) n.thumb = r.th;
        const ok = await persist('n', n); if (ok) notes++;
        if (notes % 20 === 0) renderAll();
      }
    }
    let cleaned = 0; // 사진 짝이 없는 노트에 남은 글자 묶음도 지워요
    for (const n of S.own.values()) { if (!/\[캡처 속 글자\]/.test(n.html || '')) continue; n.html = clean(stripOcr(n.html)); n.text = plain(n.html).slice(0, 20000); if (await persist('n', n)) cleaned++ }
    bar.style.width = '100%';
    txt.textContent = `노트 ${notes}개에 사진 ${pics}장을 다시 붙였어요` + (skip ? ` · 이미 붙어 있던 ${skip}개는 건너뜀` : '') + (miss ? ` · 짝을 못 찾은 노트 ${miss}개` : '');
    renderAll();
  } catch (e) { txt.textContent = '사진을 붙이지 못했어요: ' + (e.message || e) }
}

/* ================= 백업 받기 (.enex) ================= */
const xesc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const enStamp = t => new Date(t || Date.now()).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
function htmlToEnml(html) {
  const doc = new DOMParser().parseFromString('<div id="r">' + clean(html) + '</div>', 'text/html'); const r = doc.getElementById('r');
  r.querySelectorAll('ul.todo').forEach(ul => { const frag = doc.createDocumentFragment();[...ul.children].forEach(li => { const d = doc.createElement('div'); const t = doc.createElement('en-todo'); t.setAttribute('checked', li.hasAttribute('data-done') ? 'true' : 'false'); d.appendChild(t); while (li.firstChild) d.appendChild(li.firstChild); frag.appendChild(d) }); ul.replaceWith(frag) });
  r.querySelectorAll('img').forEach(i => { const s = doc.createElement('span'); s.textContent = '[사진]'; i.replaceWith(s) });
  r.querySelectorAll('*').forEach(el => { [...el.attributes].forEach(a => { if (!/^(href|checked|colspan|rowspan)$/.test(a.name)) el.removeAttribute(a.name) }) });
  const ser = new XMLSerializer();
  return [...r.childNodes].map(n => ser.serializeToString(n)).join('').replace(/ xmlns="http:\/\/www\.w3\.org\/1999\/xhtml"/g, '');
}
$('btnExport').onclick = () => {
  document.body.classList.remove('drawer');
  const ns = [...S.notes.values()].filter(n => !n.trashed && !n.shared);
  if (!ns.length) { toast('내보낼 노트가 없어요'); return }
  let out = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE en-export SYSTEM "http://xml.evernote.com/pub/evernote-export4.dtd">\n<en-export export-date="${enStamp()}" application="Notejang" version="1.0">\n`;
  for (const n of ns) {
    const body = htmlToEnml(n.html).split(']]>').join(']]]]><![CDATA[>');
    const d = dateOf(n);
    out += `<note><title>${xesc(n.title || '제목 없음')}</title><content><![CDATA[<?xml version="1.0" encoding="UTF-8" standalone="no"?><!DOCTYPE en-note SYSTEM "http://xml.evernote.com/pub/enml2.dtd"><en-note>${body}</en-note>]]></content><created>${enStamp(n.created)}</created><updated>${enStamp(n.updated)}</updated>${(n.tags || []).map(t => `<tag>${xesc(t)}</tag>`).join('')}<note-attributes><subject-date>${enStamp(d.getTime())}</subject-date></note-attributes></note>\n`;
  }
  out += '</en-export>\n';
  const t = new Date(), fn = `노트장 백업 ${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}.enex`;
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([out], { type: 'application/xml' })); a.download = fn; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove() }, 2000);
  toast(`노트 ${ns.length}개를 백업 파일로 받았어요 (사진은 빠져요)`);
};

/* ================= 사진으로 저장 (캡처 + 글자 인식) ================= */
let capFiles = [], ocrWorker = null;
const TESS = 'https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.min.js';
function loadScript(src) { return new Promise((ok, no) => { if (window.Tesseract) return ok(); const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.appendChild(s) }) }
async function getWorker(onp) {
  if (ocrWorker) return ocrWorker;
  await loadScript(TESS);
  ocrWorker = await window.Tesseract.createWorker(['kor', 'eng'], 1, { logger: m => { if (onp && m.status) onp(m) } });
  return ocrWorker;
}
function tidyOcr(t) { return String(t || '').split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(l => l && /[가-힣A-Za-z0-9]/.test(l)).join('\n') }
const capCount = () => { $('capCount').textContent = capFiles.length ? `사진 ${capFiles.length}장을 골랐어요` : '고른 사진이 없어요' };
function openCapture(files = []) {
  document.body.classList.remove('drawer');
  capFiles = [...files].filter(f => f && (f.type || '').startsWith('image/'));
  $('capNbList').innerHTML = nbsSorted().filter(b => !/^\d{4}\.\d\d월$/.test(b.name)).map(b => `<option value="${esc(b.name)}"></option>`).join('');
  try { $('capNb').value = localStorage.getItem('notejang.capnb') || '' } catch (e) { }
  $('capProg').hidden = true; $('capOk').disabled = false; capCount(); $('cap').hidden = false;
}
$('capSide').onclick = $('tlCap').onclick = () => openCapture();
$('capNo').onclick = () => { $('cap').hidden = true };
$('capFile').addEventListener('change', e => { capFiles.push(...[...e.target.files].filter(f => f.type.startsWith('image/'))); e.target.value = ''; capCount() });
['dragenter', 'dragover'].forEach(x => $('capDrop').addEventListener(x, e => { e.preventDefault(); $('capDrop').classList.add('over') }));
['dragleave', 'drop'].forEach(x => $('capDrop').addEventListener(x, e => { e.preventDefault(); $('capDrop').classList.remove('over') }));
$('capDrop').addEventListener('drop', e => { capFiles.push(...[...e.dataTransfer.files].filter(f => f.type.startsWith('image/'))); capCount() });
$('capOk').onclick = async () => {
  if (!capFiles.length) { $('capFile').click(); return }
  if (!store) return;
  $('capOk').disabled = true; $('capProg').hidden = false;
  const txt = $('capTxt'), bar = $('capBar'), total = capFiles.length;
  const nbn = $('capNb').value.trim(); try { localStorage.setItem('notejang.capnb', nbn) } catch (e) { }
  const nb = nbn ? await createNb(nbn) : null;
  let w = null;
  if ($('capOcr').checked) {
    txt.textContent = '글자 인식 준비 중… (처음 한 번은 조금 걸려요)';
    try { w = await getWorker(m => { if (/loading|initializ/.test(m.status) && m.progress) bar.style.width = Math.round(m.progress * 100) + '%' }) }
    catch (e) { console.warn(e); toast('글자 인식을 불러오지 못해서 사진만 저장할게요') }
  }
  let ok = 0, fail = 0, lastId = null; const T = today();
  for (let i = 0; i < total; i++) {
    const f = capFiles[i];
    txt.textContent = `사진 ${i + 1} / ${total} 저장하는 중…`; bar.style.width = (i / total * 100) + '%';
    let r = null; try { r = await saveImage(P_IMG(), f) } catch (e) { }
    if (!r) { fail++; continue }
    let text = '';
    if (w) { txt.textContent = `사진 ${i + 1} / ${total} 글자 읽는 중…`; try { const { data } = await w.recognize(r.data); text = tidyOcr(data.text) } catch (e) { console.warn(e) } }
    const lines = text.split('\n'), first = (lines.find(l => l.replace(/\s/g, '').length >= 4) || '').slice(0, 40);
    const t = Date.now();
    const html = `<img data-img="${esc(r.id)}" width="${r.w}" height="${r.h}"><div><br></div>` + (text ? `<h3>사진 속 글자 (자동 인식)</h3>` + lines.map(l => `<div>${esc(l)}</div>`).join('') : '');
    const n = { id: gid(), title: first || `캡처 ${T.getMonth() + 1}월 ${T.getDate()}일`, html, text: text.replace(/\s+/g, ' ').slice(0, 20000), ocr: text.replace(/\s+/g, '').slice(0, 20000), notebook: nb ? nb.id : '', tags: [], pinned: false, trashed: false, shared: false, capture: true, thumb: r.thumb || '', date: dkey(T), created: t, updated: t };
    S.own.set(n.id, n); S.notes.set(n.id, n);
    if (await persist('n', n)) { ok++; lastId = n.id } else { fail++; S.own.delete(n.id); S.notes.delete(n.id) }
  }
  bar.style.width = '100%';
  txt.textContent = `사진 ${ok}장을 노트로 저장했어요` + (fail ? ` · ${fail}장은 저장하지 못했어요` : '');
  capFiles = []; capCount(); $('capOk').disabled = false;
  if (nb) { S.view = 'nb:' + nb.id } renderAll();
  setTimeout(() => { if (!$('cap').hidden && ok) $('cap').hidden = true }, 1600);
};
// 안드로이드 갤러리 '공유 → 노트장'으로 들어온 사진
async function takeShared() {
  const p = new URLSearchParams(location.search); if (!p.has('share')) return;
  history.replaceState(null, '', location.pathname);
  try {
    const c = await caches.open('notejang-share'); const keys = await c.keys(); const files = [];
    for (const k of keys) { const r = await c.match(k); const b = await r.blob(); files.push(new File([b], 'shared.jpg', { type: b.type || 'image/jpeg' })); await c.delete(k) }
    if (files.length) openCapture(files);
  } catch (e) { toast('공유한 사진을 받지 못했어요') }
}

/* ================= 시작 ================= */
function rebuild() {
  const m = new Map([...S.own, ...S.shared]);
  for (const id of [...dirty]) { const n = S.notes.get(id); if (n) m.set(id, n) }
  const prev = S.openId && S.notes.get(S.openId), cur = S.openId && m.get(S.openId);
  S.notes = m;
  if (S.openId && !cur && !fresh.has(S.openId)) { S.openId = null; renderEditor(); setPane('list') }
  else if (cur && prev && cur !== prev && (cur.updated || 0) > (prev.updated || 0) && document.activeElement !== ed && document.activeElement !== title) renderEditor();
  if (S.openId && fresh.has(S.openId) && !cur && prev) S.notes.set(S.openId, prev);
  renderAll();
}
function watchAll() {
  let got = 0; const lt = setTimeout(() => { if (!S.loaded) { S.loaded = true; banner('기록을 불러오는 데 오래 걸려요. 인터넷 연결을 확인해 주세요.'); renderAll() } }, 10000);
  const ready = () => { if (++got >= 2) { S.loaded = true; clearTimeout(lt) } };
  const err = e => { console.warn(e); clearTimeout(lt); S.loaded = true; banner(/permission/i.test(e && e.code || e && e.message || '') ? '이 계정은 기록을 볼 권한이 없어요. 보안 규칙의 가족 목록을 확인해 주세요.' : '기록을 불러오지 못했어요. 새로고침해 주세요.'); renderAll() };
  let a = 0, b = 0;
  store.watch(P_NOTES(), docs => { S.own = new Map(docs.map(d => [d.id, d])); if (!a++) ready(); rebuild() }, err);
  store.watch('shared_notes', docs => { S.shared = new Map(docs.map(d => [d.id, { ...d, shared: true }])); if (!b++) ready(); rebuild() }, err);
  store.watch(P_NBS(), docs => { S.nbs = new Map(docs.filter(d => d.name).map(d => [d.id, d])); renderAll(); if (S.openId && S.notes.get(S.openId)) renderNbSel(S.notes.get(S.openId)) }, err);
}
function begin() {
  $('login').hidden = true;
  $('who').textContent = store.demo ? '미리보기 모드' : `로그아웃 (${me.email})`;
  if (store.demo) banner('미리보기 모드예요. 설정(config.js)을 마치기 전까지는 이 기기에만 저장돼요.');
  try { S.sort = localStorage.getItem('notejang.sort') || 'date' } catch (e) { } $('sort').value = S.sort;
  renderAll(); renderEditor(); watchAll(); takeShared(); hashImport();
}
const configured = firebaseConfig && firebaseConfig.apiKey && !/^여기에|YOUR/i.test(firebaseConfig.apiKey);
const allowed = email => !FAMILY || !FAMILY.length || FAMILY.map(e => e.trim().toLowerCase()).includes(String(email || '').toLowerCase());
async function boot() {
  renderAll();
  if (!configured) { store = localStore(); uid = 'demo'; me = { name: '나', email: '' }; begin(); return }
  try { store = await firebaseStore() } catch (e) { $('loginMsg').textContent = '앱을 불러오지 못했어요. 인터넷 연결을 확인하고 새로고침해 주세요.'; return }
  const { auth, au } = store;
  const provider = new au.GoogleAuthProvider(); provider.setCustomParameters({ prompt: 'select_account' });
  const kmsg = e => ({ 'auth/invalid-credential': '이메일이나 비밀번호가 맞지 않아요.', 'auth/wrong-password': '비밀번호가 맞지 않아요.', 'auth/user-not-found': '등록되지 않은 이메일이에요.', 'auth/invalid-email': '이메일 형식을 확인해 주세요.', 'auth/too-many-requests': '여러 번 틀려서 잠시 막혔어요. 조금 뒤에 다시 해 주세요.', 'auth/network-request-failed': '인터넷 연결을 확인해 주세요.' }[e.code] || ('로그인하지 못했어요: ' + (e.code || e.message)));
  $('pwForm').addEventListener('submit', async e => {
    e.preventDefault(); $('loginMsg').textContent = ''; $('pwLogin').disabled = true;
    try { await au.signInWithEmailAndPassword(auth, $('lEmail').value.trim(), $('lPw').value) }
    catch (err) { $('loginMsg').textContent = kmsg(err) }
    $('pwLogin').disabled = false; $('lPw').value = '';
  });
  $('gLogin').onclick = async () => {
    $('loginMsg').textContent = '';
    try { await au.signInWithPopup(auth, provider) }
    catch (e) {
      if (/popup-blocked|operation-not-supported|web-storage/.test(e.code || '')) { try { await au.signInWithRedirect(auth, provider) } catch (e2) { $('loginMsg').textContent = kmsg(e2) } }
      else if (!/popup-closed|cancelled/.test(e.code || '')) $('loginMsg').textContent = kmsg(e);
    }
  };
  au.getRedirectResult(auth).catch(() => { });
  $('btnOut').onclick = async () => { if (await ask({ title: '로그아웃할까요?', ok: '로그아웃' })) { await au.signOut(auth); location.reload() } };
  au.onAuthStateChanged(auth, async user => {
    if (!user) { $('login').hidden = false; return }
    if (!allowed(user.email)) { $('loginMsg').textContent = `${user.email} 계정은 가족 목록에 없어요. 다른 계정으로 로그인해 주세요.`; await au.signOut(auth); $('login').hidden = false; return }
    uid = user.uid; me = { name: user.displayName || user.email.split('@')[0], email: user.email };
    begin();
  });
}
addEventListener('pagehide', () => { for (const id of [...dirty]) flush(id) });
document.addEventListener('visibilitychange', () => { if (document.hidden) for (const id of [...dirty]) flush(id) });
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => { });
boot();
