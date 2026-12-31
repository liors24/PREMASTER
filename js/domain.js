/* =========================================================
   domain.js — לוגיקה עסקית: תפקידי עמודות, סטטוסים, פרויקטים, BOM
   ========================================================= */
(function (global) {
  'use strict';
  const D = {};

  D.ROLES = [
    { key: 'project', label: 'פרויקט', re: /פרוי?קט|project|program|תוכנית/i },
    { key: 'status', label: 'סטטוס', re: /סטטוס|status|מצב/i },
    { key: 'orderDate', label: 'תאריך הזמנה', re: /תאריך\s*(ה)?הזמנה|order\s*date|po\s*date/i },
    { key: 'qtySupplied', label: 'כמות שסופקה', re: /(כמות.*(סופק|התקבל|נקלט|אספק))|((סופק|התקבל).*כמות)|received|delivered\s*qty|qty\s*rec/i },
    { key: 'qty', label: 'כמות', re: /כמות|qty|quantity/i },
    { key: 'part', label: 'מק"ט', re: /מק["'״]?ט|מקט|part|p\/n|\bpn\b|catalog|קטלוג|item\s*(code|no|num|number|#)|קוד\s*פריט|מספר\s*פריט/i },
    { key: 'line', label: 'שורת הזמנה', re: /^\s*(שורה|שורת\s*הזמנה|מס['׳]?\s*שורה|line(\s*(no|#|number))?|po\s*line|item\s*no)\s*$/i },
    { key: 'order', label: 'מס׳ הזמנה', re: /הזמנ|\bpo\b|p\.o|order/i },
    { key: 'supplierNo', label: 'מס׳ ספק', re: /((מס|מספר|קוד|ח\.?פ)[^א-ת]{0,3}ספק)|(ספק[^א-ת]{0,3}(מס|מספר|קוד|#))|((supplier|vendor)\s*(no|num|number|code|id|#))/i },
    { key: 'supplier', label: 'שם ספק', re: /ספק|supplier|vendor/i },
    { key: 'due', label: 'תאריך אספקה', re: /(תאריך|ת\.).*(אספק|נדרש|יעד|צפוי)|צפי|due|delivery|eta|need\s*date/i },
    { key: 'update', label: 'עדכון', re: /עדכו|update|status\s*note|הערות\s*סטטוס/i },
    { key: 'desc', label: 'תיאור', re: /תיאור|description|\bdesc\b|שם\s*פריט/i },
  ];
  /** תפקיד שלא זוהה מהכותרות יכול להיות מוגדר ידנית ב"עמודות" */
  D.ensureMapping = () => {
    const s = Store.db.settings;
    const cols = Store.columns('orders');
    if (!cols.length) return;
    const prev = Object.assign({}, s.mapping || {});
    // מיפוי לעמודות שכבר לא קיימות (נמחקו) — מתעלמים ממנו כדי שיזוהה מחדש
    for (const k of Object.keys(prev)) if (prev[k] && !cols.some((c) => c.id === prev[k])) delete prev[k];
    // תיקון: עמודת "ספק" שמופתה בעבר למספר ספק עוברת ל"מס׳ ספק", כדי שהדשבורד יציג שם ספק
    const sc = prev.supplier && cols.find((c) => c.id === prev.supplier);
    if (sc && (D.ROLES.find((r) => r.key === 'supplierNo').re.test(sc.name) || D.looksNumeric(sc))) {
      delete prev.supplier;
      if (!prev.supplierNo) prev.supplierNo = sc.id;
    }
    const m = D.autoMap(cols, D.ROLES, prev);
    // אם "ספק" נפל על עמודה מספרית ויש עמודת ספק אחרת עם טקסט — מעדיפים את השם
    if (m.supplier) {
      const c = cols.find((x) => x.id === m.supplier);
      if (c && D.looksNumeric(c)) {
        const alt = cols.find((x) => x.id !== c.id && /ספק|supplier|vendor/i.test(x.name) && !D.looksNumeric(x) && !Object.values(m).includes(x.id));
        if (!m.supplierNo) m.supplierNo = c.id;
        if (alt) m.supplier = alt.id; else delete m.supplier;
      }
    }
    if (JSON.stringify(m) !== JSON.stringify(s.mapping)) { s.mapping = m; s.updatedAt = Store.now(); Store.commit(); }
  };

  /* ---------- סיסמת לשוניות ---------- */
  D.TAB_PASSWORD = 'KADAM';
  D.TEAM_CODE = 'KADAM'; // קוד צוות קבוע להרשמת עורכים ממכשיר חדש

  /* ---------- תפקידים והרשאות ---------- */
  D.USER_ROLES = [
    { key: 'manager', label: 'מנהל רכש', desc: 'עורך הכול, מייבא קבצים, מנהל עמודות, הרשאות ומשתמשים' },
    { key: 'expediter', label: 'קדם', desc: 'עורך את כל העמודות — בעיקר סטטוס, עדכון ותאריכי אספקה' },
    { key: 'ops', label: 'מנהל תפעול', desc: 'עורך כמות נדרשת, כמות שהתקבלה ועדכון' },
    { key: 'buyer', label: 'קניין', desc: 'מוסיף הזמנות חדשות ועורך כמות נדרשת, כמות שהתקבלה ועדכון' },
  ];
  D.roleLabel = (k) => (D.USER_ROLES.find((r) => r.key === k) || {}).label || 'ללא תפקיד';
  D.CAPS = [
    ['add', 'הוספת הזמנות חדשות'],
    ['del', 'מחיקת שורות'],
    ['import', 'ייבוא קבצים'],
    ['bom', 'עריכת BOM'],
    ['receive', 'קבלת סחורה (פיצול משלוחים וסימון "התקבל")'],
    ['admin', 'ניהול עמודות, סטטוסים ופרויקטים'],
  ];
  const FIELD_COLS = ['@qty', '@qtySupplied', '@update'];
  D.DEFAULT_PERMS = {
    manager: { cols: 'all', add: true, del: true, import: true, bom: true, receive: true, admin: true },
    expediter: { cols: 'all', add: true, del: false, import: false, bom: false, receive: true, admin: false },
    ops: { cols: FIELD_COLS, add: false, del: false, import: false, bom: false, receive: true, admin: false },
    buyer: { cols: FIELD_COLS, add: true, own: true, del: false, import: false, bom: false, receive: false, admin: false },
  };
  D.perms = (role) => {
    if (role === 'manager') return D.DEFAULT_PERMS.manager; // למנהל רכש תמיד הכול
    const base = D.DEFAULT_PERMS[role] || D.DEFAULT_PERMS.ops;
    return Object.assign({}, base, ((Store.db.settings.perms || {})[role]) || {});
  };
  /** רשימת העמודות שתפקיד יכול לערוך (null = כולן) */
  D.editableCols = (role) => {
    const p = D.perms(role);
    if (p.cols === 'all') return null;
    const m = D.mapping();
    return new Set((p.cols || []).map((c) => (c[0] === '@' ? m[c.slice(1)] : c)).filter(Boolean));
  };
  D.me = () => Store.currentUser();
  D.can = (cap) => { const u = D.me(); return !!(u && u.role && D.perms(u.role)[cap]); };
  let editCache = { at: 0 };
  D.canEditCell = (col, row) => {
    const u = D.me(); if (!u || !u.role) return false;
    if (u.role === 'manager') return true;
    if (editCache.at !== Store.db.settings.updatedAt || editCache.role !== u.role) editCache = { at: Store.db.settings.updatedAt, role: u.role, set: D.editableCols(u.role), own: D.perms(u.role).own };
    if (!editCache.set) return true;
    if (editCache.own && row && row.createdBy === u.id) return true; // קניין עורך את ההזמנות שהוא הוסיף
    return editCache.set.has(col.id);
  };
  D.hasManager = () => Store.db.users.some((u) => !u.deleted && u.role === 'manager');
  D.BOM_ROLES = [
    { key: 'project', label: 'פרויקט', re: /פרוי?קט|project|program|תוכנית/i },
    { key: 'assembly', label: 'מכלול', re: /מכלול|assembly|\basm\b|assy/i },
    { key: 'part', label: 'מק"ט', re: /מק["'״]?ט|מקט|part|p\/n|\bpn\b|catalog/i },
    { key: 'desc', label: 'תיאור', re: /תיאור|description|desc/i },
    { key: 'qty', label: 'כמות נדרשת', re: /כמות|qty|quantity/i },
  ];

  D.CATS = {
    open: { label: 'פתוחה', icon: 'cloud' },
    supplied: { label: 'סופקה', icon: 'check' },
    delayed: { label: 'בעיכוב', icon: 'alert' },
    closed: { label: 'סגורה', icon: 'lock' },
    cancelled: { label: 'בוטלה', icon: 'x' },
  };
  D.CAT_ORDER = ['open', 'supplied', 'delayed', 'closed']; // הסדר שעבר בדיקת צבעים

  const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  /* ---------- פרויקטים מרכזיים: 175, FX, S9 ---------- */
  // ערך בעמודת הפרויקט שמכיל את אחד הקודים (למשל "PW175", "FX-2", "S9 Phase B") מנותב ללשונית שלו
  D.CORE_PROJECTS = [
    { name: '175', re: /(^|[^0-9])175([^0-9]|$)/ },
    { name: 'FX', re: /(^|[^a-z])fx([^a-z]|$)/i },
    { name: 'S9', re: /(^|[^a-z0-9])s[\s\-_]?9([^0-9]|$)/i },
  ];
  const pkMemo = new Map();
  const pkBase = (v) => {
    const raw = v == null ? '' : String(v); let r = pkMemo.get(raw); if (r !== undefined) return r;
    const s = norm(raw); const c = s && D.CORE_PROJECTS.find((x) => x.re.test(s)); r = c ? norm(c.name) : s;
    if (pkMemo.size > 5000) pkMemo.clear(); pkMemo.set(raw, r); return r;
  };
  // לשונית מרכזית ששמה שונה: גם השם החדש שלה מנותב אליה (בנוסף לקוד 175 / FX / S9)
  let aliases = new Map();
  D.refreshAliases = () => {
    aliases = new Map();
    for (const p of Store.db.projects) if (!p.deleted && p.coreKey) { const a = norm(p.name); if (a && a !== norm(p.coreKey)) aliases.set(a, norm(p.coreKey)); }
  };
  const pk = (v) => { const b = pkBase(v); return aliases.size && aliases.has(b) ? aliases.get(b) : b; };
  D.pk = pk;
  /** מפתח הניתוב של לשונית: קוד קבוע ללשונית מרכזית, אחרת השם שלה */
  const projKey = (p) => (p.coreKey ? norm(p.coreKey) : pk(p.name));
  D.projKey = projKey;
  D.isCore = (p) => !!p.coreKey;
  const normPart = (s) => String(s ?? '').trim().toUpperCase().replace(/[\s\-_.]/g, '');
  D.norm = norm; D.normPart = normPart;

  D.mapping = () => Store.db.settings.mapping || {};
  const numOf = (v) => { if (v === '' || v == null) return null; const n = parseFloat(String(v).replace(/[,\s]/g, '')); return Number.isFinite(n) ? n : null; };
  D.numOf = numOf;
  /** מצב האספקה של שורה: full / part / none / over (או null אם אין כמות נדרשת) */
  D.supplyState = (row) => {
    const m = D.mapping(); if (!m.qtySupplied) return null;
    const s = numOf(row.c[m.qtySupplied]) || 0, q = m.qty ? numOf(row.c[m.qty]) : null;
    if (s <= 0) return 'none';
    if (q == null || q <= 0) return null;
    return s === q ? 'full' : s < q ? 'part' : 'over';
  };
  /** תאריך אספקה מיוחד (4/1/27) — נצבע בסגול עדין */
  D.SPECIAL_DATES = ['2027-01-04'];
  /** כל צורת כתיבה של תאריך → YYYY-MM-DD (יום/חודש/שנה, כמו בישראל) */
  D.toISO = (v) => {
    const s = String(v ?? '').trim(); let m;
    if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s))) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    if ((m = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})$/.exec(s))) { let y = +m[3]; if (y < 100) y += 2000; return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
    if (/^\d{5}(\.\d+)?$/.test(s)) return new Date(Math.round((+s - 25569) * 864e5)).toISOString().slice(0, 10);
    return '';
  };
  const spMemo = new Map();
  D.isSpecialDate = (v) => {
    if (!v) return false; const k = String(v); let r = spMemo.get(k);
    if (r === undefined) { r = D.SPECIAL_DATES.includes(D.toISO(k)); if (spMemo.size > 3000) spMemo.clear(); spMemo.set(k, r); }
    return r;
  };
  /* ================= קבלת סחורה ================= */
  D.RCV = { ship: 'r_ship', recv: 'r_recv', po: 'r_po', line: 'r_line', pn: 'r_pn', desc: 'r_desc', sup: 'r_sup', proj: 'r_proj', ordqty: 'r_ordqty', qty: 'r_qty', eta: 'r_eta', doc: 'r_doc', rdate: 'r_rdate', rby: 'r_rby', loc: 'r_loc', note: 'r_note' };
  D.RSTATE = { got: { label: 'התקבל', cls: 'supplied' }, way: { label: 'בדרך', cls: 'open' }, late: { label: 'באיחור', cls: 'delayed' } };
  D.ensureReceiptsSchema = () => {
    const ds = Store.db.datasets.receipts; if (!ds) return;
    // משלימים עמודות בסיס שחסרות (למשל אחרי מחיקת טבלה) — בלי לגעת בעמודות שהמשתמש שינה
    const have = new Set(ds.columns.map((c) => c.id));
    const defs = Store.receiptDefaults ? Store.receiptDefaults() : [];
    let changed = false;
    for (const c of defs) if (!have.has(c.id)) { ds.columns.push(c); changed = true; }
    if (changed) Store.commit();
  };
  D.isReceived = (r) => r.c.r_recv === true || r.c.r_recv === 'true';
  D.receiptState = (r) => (D.isReceived(r) ? 'got' : r.c.r_eta && String(r.c.r_eta).slice(0, 10) < D.today() ? 'late' : 'way');
  D.receiptsFor = (p) => { const rows = Store.rows('receipts'); if (!p) return rows; const k = projKey(p); return rows.filter((r) => pk(r.c.r_proj) === k); };
  /** SHIP CODE: מספר ההזמנה + מספר מנה רץ (4500123-01, ‎-02 …). בלי מספר הזמנה: SH-תאריך-מספר */
  /* ---------- SHIP CODE: SUPPLIER-PO-PART-FROM-TO-LINE  (למשל SID-6416-8250-09-16-L3) ---------- */
  D.supplierCode = (name) => {
    const n = String(name || '').trim(); if (!n) return 'XXX';
    const row = (Store.db.datasets.suppliers ? Store.rows('suppliers') : []).find((r) => norm(r.c.s_name) === norm(n));
    if (row && String(row.c.s_code || '').trim()) return String(row.c.s_code).trim().toUpperCase();
    const latin = n.toUpperCase().replace(/[^A-Z]/g, '');
    if (latin.length >= 3) return latin.slice(0, 3);
    return n.replace(/[\s"'.,\-]/g, '').slice(0, 3).toUpperCase();
  };
  /** ארבע הספרות האחרונות: של רצף הספרות הראשון (0948321110/NIT → 1110), אחרת 4 התווים האחרונים */
  D.last4 = (v) => { const s0 = String(v ?? '').trim(); const m = /\d{4,}/.exec(s0); if (m) return m[0].slice(-4); const a = s0.replace(/[^0-9A-Za-z]/g, ''); return a.slice(-4) || '0000'; };
  D.unitStart = () => (Store.db.settings.unitStart === 0 ? 0 : 1);
  /** קוד שורה: L + שורת ההזמנה, ו-S + מספר הפיצול (L3, L3S1, ובלי שורה: LS1) */
  D.lineCode = (r) => { const line = String(r.c.r_line ?? '').trim(); const split = String(r.c.r_split ?? '').trim(); return 'L' + line + (split ? 'S' + split : ''); };
  /** מס' סידורי: טווח היחידות אצל הספק (001-010) */
  D.serialOf = (r) => {
    const c = r.c; const total = Math.max(D.numOf(c.r_ordqty) || 0, D.numOf(c.r_to) || 0);
    const w = Math.max(3, String(Math.max(total, 1)).length);
    const pad = (n) => (n === '' || n == null || isNaN(+n) ? ''.padStart(w, '0') : String(Math.max(0, Math.round(+n))).padStart(w, '0'));
    return `${pad(c.r_from)}-${pad(c.r_to)}`;
  };
  /** SHIP CODE: ספק - 4 ספרות מק"ט - 4 ספרות הזמנה - מס' סידורי - קוד שורה  (PAR-2810-4711-001-010-LS1) */
  D.shipCode = (r) => `${D.supplierCode(r.c.r_sup)}-${D.last4(r.c.r_pn)}-${D.last4(r.c.r_po)}-${D.serialOf(r)}-${D.lineCode(r)}`;
  /**
   * כל שורת הזמנה בגיליון מעקב האספקות מקבלת לפחות באץ' אחד (אוטומטי: כל הכמות, בתאריך האספקה).
   * באץ' אוטומטי מתעדכן לפי ההזמנה כל עוד לא שינו אותו ידנית. אחר כך: מספור יחידות רץ וקוד SHIP CODE לכל באץ'.
   */
  D.syncBatches = () => {
    const m = D.mapping(); if (!m.order && !m.part) return false;
    const ds = Store.db.datasets.receipts; const u = D.me();
    const byOrd = new Map();
    for (const r of ds.rows) if (!r.deleted && r.ord) { if (!byOrd.has(r.ord)) byOrd.set(r.ord, []); byOrd.get(r.ord).push(r); }
    const pick = (o, k) => (m[k] ? o.c[m[k]] ?? '' : '');
    const dueOf = (o) => { const v = String(pick(o, 'due') || ''); return /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : ''; };
    let changed = false; let ord = ds.rows.reduce((a, r) => Math.max(a, r.o || 0), 0);
    const live = new Set();
    for (const o of Store.rows('orders')) {
      live.add(o.id);
      const list = byOrd.get(o.id);
      const base = { r_po: pick(o, 'order'), r_line: pick(o, 'line'), r_pn: pick(o, 'part'), r_desc: pick(o, 'desc'), r_sup: pick(o, 'supplier'), r_proj: pick(o, 'project'), r_ordqty: D.numOf(pick(o, 'qty')) ?? '' };
      if (!list) {
        const q = D.numOf(pick(o, 'qty'));
        const row = { id: Store.uid(), o: ++ord, createdAt: Store.now(), createdBy: u ? u.id : '', ord: o.id, auto: 1, c: Object.assign({ r_split: '', r_bno: 1, r_qty: q ?? '', r_eta: dueOf(o), r_recv: '', r_doc: '', r_note: '' }, base) };
        // הזמנה שכבר סופקה במלואה במעקב האספקות — הבאץ' שלה נחשב "התקבל"
        const sup = D.numOf(pick(o, 'qtySupplied'));
        if (q && sup != null && sup >= q) Object.assign(row.c, { r_recv: true, r_rdate: dueOf(o) || D.today(), r_rby: 'לפי מעקב אספקות' });
        row.sync = { q: row.c.r_qty, eta: row.c.r_eta };
        Store.touch(row); ds.rows.push(row); byOrd.set(o.id, [row]); changed = true; continue;
      }
      for (const r of list) {
        let ch = false;
        for (const [k, v] of Object.entries(base)) if ((r.c[k] ?? '') !== v) { r.c[k] = v; ch = true; }
        if (r.auto && r.sync) {
          if ((r.c.r_qty ?? '') !== (r.sync.q ?? '') || (r.c.r_eta ?? '') !== (r.sync.eta ?? '')) r.auto = 0; // שונה ידנית
          else { const q = D.numOf(pick(o, 'qty')) ?? ''; const eta = dueOf(o); if (r.c.r_qty !== q || r.c.r_eta !== eta) { r.c.r_qty = q; r.c.r_eta = eta; r.sync = { q, eta }; ch = true; } }
        }
        if (ch) { Store.touch(r); changed = true; }
      }
    }
    // באץ' אוטומטי של הזמנה שכבר לא קיימת — יורד
    for (const r of ds.rows) if (!r.deleted && r.auto && r.ord && !live.has(r.ord) && !D.isReceived(r)) { r.deleted = true; Store.touch(r); changed = true; }
    // מספור יחידות רץ לכל שורת הזמנה (לפי פיצול ומספר באץ') + SHIP CODE
    const groups = new Map();
    for (const r of ds.rows) if (!r.deleted) { const k = r.ord || ('#' + r.c.r_po + '|' + r.c.r_line + '|' + r.c.r_pn); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
    const st = D.unitStart();
    for (const list of groups.values()) {
      list.sort((a, b) => (+a.c.r_split || 0) - (+b.c.r_split || 0) || (+a.c.r_bno || 0) - (+b.c.r_bno || 0) || (a.o || 0) - (b.o || 0));
      let next = st;
      list.forEach((r, i) => {
        const q = Math.max(0, Math.round(D.numOf(r.c.r_qty) || 0));
        const from = q ? next : '', to = q ? next + q - 1 : '';
        if (q) next += q;
        let ch = false;
        if (r.c.r_from !== from) { r.c.r_from = from; ch = true; }
        if (r.c.r_to !== to) { r.c.r_to = to; ch = true; }
        if (!r.c.r_bno) { r.c.r_bno = i + 1; ch = true; }
        const code = D.shipCode(r);
        if (r.c.r_ship !== code) { r.c.r_ship = code; ch = true; }
        if (ch) { Store.touch(r); changed = true; }
      });
    }
    if (changed) Store.commit();
    return changed;
  };
  /** פיצול שורת הזמנה לבאצ'ים: batches = [{qty, eta, doc}], split = שורות פיצול (L3.1, L3.2…) */
  D.createShipments = (order, batches, split) => {
    const ds = Store.db.datasets.receipts; const u = D.me();
    // הבאצ'ים הקודמים של השורה שעוד לא התקבלו מוחלפים בחלוקה החדשה
    for (const r of ds.rows) if (!r.deleted && r.ord === order.id && !D.isReceived(r)) { r.deleted = true; Store.touch(r); }
    const doneN = ds.rows.filter((r) => !r.deleted && r.ord === order.id).length;
    let o = ds.rows.reduce((a, r) => Math.max(a, r.o || 0), 0);
    const created = [];
    batches.forEach((b, i) => {
      const row = { id: Store.uid(), o: ++o, createdAt: Store.now(), createdBy: u ? u.id : '', ord: order.id, c: {
        r_split: split ? String(i + 1) : '', r_bno: doneN + i + 1, r_qty: b.qty === '' || b.qty == null ? '' : +b.qty, r_eta: b.eta || '', r_doc: b.doc || '', r_recv: '', r_note: b.note || '' } };
      Store.touch(row); ds.rows.push(row); created.push(row);
    });
    D.syncBatches();
    return created;
  };
  /** זיהוי משלוח לפי SHIP CODE (מלא, או חלק ממנו) */
  D.findShip = (q) => {
    const t = String(q || '').trim().toUpperCase().replace(/\s+/g, ''); if (!t) return [];
    const rows = Store.rows('receipts');
    const exact = rows.filter((r) => String(r.c.r_ship || '').toUpperCase() === t);
    return exact.length ? exact : rows.filter((r) => String(r.c.r_ship || '').toUpperCase().includes(t)).slice(0, 30);
  };
  /**
   * אחרי שינוי בקבלות: תאריך קבלה ו"נקלט ע"י" מתמלאים אוטומטית, והכמות שהתקבלה בהזמנה
   * מתעדכנת לסכום הבאצ'ים שהתקבלו (רק בהזמנות שיש בהן באץ' שהתקבל).
   */
  D.afterReceiptsChange = () => {
    const m = D.mapping(); const u = D.me(); let changed = false;
    const sums = new Map(); const anyGot = new Set();
    for (const r of Store.rows('receipts')) {
      const got = D.isReceived(r);
      if (got && !r.c.r_rdate) { r.c.r_rdate = D.today(); if (!r.c.r_rby && u) r.c.r_rby = u.first + ' ' + u.last; Store.touch(r); changed = true; }
      if (!got && r.c.r_rdate && r.c.r_rby && !r.manualDate) { r.c.r_rdate = ''; r.c.r_rby = ''; Store.touch(r); changed = true; }
      if (m.order && (!r.ord || !(Store.rowById('orders', r.ord) || {}).c || Store.rowById('orders', r.ord).deleted)) {
        const hit = Store.rows('orders').find((o) => String(o.c[m.order] ?? '') === String(r.c.r_po ?? '') && (!m.line || !r.c.r_line || String(o.c[m.line] ?? '') === String(r.c.r_line)) && (!m.part || !r.c.r_pn || String(o.c[m.part] ?? '') === String(r.c.r_pn)));
        if (hit && hit.id !== r.ord) { r.ord = hit.id; Store.touch(r); changed = true; }
      }
      if (r.ord) { sums.set(r.ord, (sums.get(r.ord) || 0) + (got ? (D.numOf(r.c.r_qty) || 0) : 0)); if (got) anyGot.add(r.ord); }
    }
    if (m.qtySupplied) for (const id of anyGot) {
      const o = Store.rowById('orders', id); if (!o || o.deleted) continue; const sum = sums.get(id);
      if (D.numOf(o.c[m.qtySupplied]) !== sum) { o.c[m.qtySupplied] = sum; Store.touch(o); changed = true; }
    }
    if (D.syncBatches()) changed = true;
    if (changed) Store.commit();
    return changed;
  };
  /* ---------- ספקים: נבנים אוטומטית מגיליון מעקב האספקות ---------- */
  D.ensureSuppliersSchema = () => {
    const ds = Store.db.datasets.suppliers; if (!ds) return;
    const have = new Set(ds.columns.map((c) => c.id)); let ch = false;
    for (const c of Store.supplierDefaults()) if (!have.has(c.id)) { ds.columns.push(c); ch = true; }
    if (ch) Store.commit();
  };
  D.syncSuppliers = () => {
    const m = D.mapping(); if (!m.supplier) return false;
    const ds = Store.db.datasets.suppliers; const have = new Map(Store.rows('suppliers').map((r) => [norm(r.c.s_name), r]));
    let ch = false; let o = ds.rows.reduce((a, r) => Math.max(a, r.o || 0), 0);
    for (const r of Store.rows('orders')) {
      const name = String(r.c[m.supplier] ?? '').trim(); if (!name) continue;
      const k = norm(name); let row = have.get(k);
      if (!row) { row = { id: Store.uid(), o: ++o, createdAt: Store.now(), c: { s_name: name, s_no: m.supplierNo ? r.c[m.supplierNo] ?? '' : '' } }; Store.touch(row); ds.rows.push(row); have.set(k, row); ch = true; }
      else if (m.supplierNo && !row.c.s_no && r.c[m.supplierNo]) { row.c.s_no = r.c[m.supplierNo]; Store.touch(row); ch = true; }
    }
    if (ch) Store.commit();
    return ch;
  };
  D.supplierStats = () => {
    const m = D.mapping(); const out = new Map();
    const get = (n) => { const k = norm(n); if (!out.has(k)) out.set(k, { pos: new Set(), lines: 0, open: 0, delayed: 0, done: 0, way: 0 }); return out.get(k); };
    if (m.supplier) for (const r of Store.rows('orders')) { const s0 = get(r.c[m.supplier]); s0.lines++; if (m.order) s0.pos.add(String(r.c[m.order])); const c = D.cat(r); if (c === 'delayed') s0.delayed++; else if (c === 'supplied' || c === 'closed') s0.done++; else if (c === 'open') s0.open++; }
    for (const r of Store.rows('receipts')) if (!D.isReceived(r)) get(r.c.r_sup).way++;
    return out;
  };
  /* ---------- 40 מנועים: נתונים מגיליון מעקב האספקות לפי המק"ט בעמודה הראשונה ---------- */
  D.partIndex = () => {
    const m = D.mapping(); const idx = new Map(); if (!m.part) return idx;
    for (const r of Store.rows('orders')) { const k = normPart(r.c[m.part]); if (!k) continue; if (!idx.has(k)) idx.set(k, []); idx.get(k).push(r); }
    return idx;
  };
  D.engineCalc = (row, idx, engines) => {
    const m = D.mapping(); const lines = idx.get(normPart(row.c.e_pn)) || [];
    const uniq = (k) => [...new Set(lines.map((o) => String(o.c[m[k]] ?? '').trim()).filter(Boolean))];
    const ordered = lines.reduce((a, o) => a + (D.numOf(o.c[m.qty]) || 0), 0);
    const supplied = lines.reduce((a, o) => a + (D.numOf(o.c[m.qtySupplied]) || 0), 0);
    const per = String(row.c.e_pn || '').trim() ? (D.numOf(row.c.e_per) ?? 1) : null;
    const required = per != null ? per * engines : null;
    const dues = lines.filter((o) => ['open', 'delayed'].includes(D.cat(o))).map((o) => String(o.c[m.due] || '')).filter((d) => /^\d{4}-\d{2}-\d{2}/.test(d)).sort();
    const allDues = lines.map((o) => String(o.c[m.due] || '')).filter((d) => /^\d{4}-\d{2}-\d{2}/.test(d)).sort();
    const diff = required != null ? ordered - required : null;
    const status = !String(row.c.e_pn || '').trim() ? '' : !lines.length ? 'לא הוזמן' : diff == null ? 'חסרה כמות למנוע' : diff < 0 ? `חסר ${Math.abs(diff)}` : diff > 0 ? `חורג ${diff}` : 'תקין';
    return { pos: m.order ? uniq('order').join(', ') : '', due: dues[0] || allDues[allDues.length - 1] || '', sup: m.supplier ? uniq('supplier').join(', ') : '',
      required, ordered, supplied, balance: lines.length ? ordered - supplied : null, diff, status, n: lines.length };
  };
  D.receiptStats = (rows) => {
    const s = { all: rows.length, got: 0, way: 0, late: 0, today: 0, week: 0, qtyGot: 0, qtyAll: 0, bySup: new Map(), byProj: new Map() };
    const today = D.today(); const wk = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
    for (const r of rows) {
      const st = D.receiptState(r); s[st]++;
      const q = D.numOf(r.c.r_qty) || 0; s.qtyAll += q; if (st === 'got') s.qtyGot += q;
      if (st === 'got' && String(r.c.r_rdate || '').slice(0, 10) === today) s.today++;
      const eta = String(r.c.r_eta || '').slice(0, 10); if (st !== 'got' && eta && eta >= today && eta <= wk) s.week++;
      const sup = String(r.c.r_sup || '').trim() || 'ללא ספק'; const a = s.bySup.get(sup) || { got: 0, way: 0, late: 0 }; a[st]++; s.bySup.set(sup, a);
      const pj = String(r.c.r_proj || '').trim() || 'ללא פרויקט'; const b = s.byProj.get(pj) || { got: 0, way: 0, late: 0 }; b[st]++; s.byProj.set(pj, b);
    }
    return s;
  };
  /** BOM מול קבלות: לכל שורת BOM כמה התקבל בפועל (לפי מק"ט בפרויקט), ולכל מכלול אחוז השלמה */
  D.bomReceived = (p) => {
    const bm = D.bomMapping(); const lines = p ? D.bomLines(p) : Store.rows('bom');
    const got = new Map();
    for (const r of D.receiptsFor(p)) { if (!D.isReceived(r)) continue; const k = pk(r.c.r_proj) + '|' + normPart(r.c.r_pn); got.set(k, (got.get(k) || 0) + (D.numOf(r.c.r_qty) || 0)); }
    const left = new Map(got); const perLine = new Map(); const asm = new Map();
    for (const b of lines) {
      const k = (p ? projKey(p) : D.bomProjOf(b)) + '|' + normPart(b.c[bm.part]);
      const req = D.numOf(b.c[bm.qty]) || 0; const have = left.get(k) || 0; const take = Math.min(req, have); left.set(k, have - take);
      perLine.set(b.id, { req, got: take });
      const an = String(b.c[bm.assembly] || '').trim() || 'ללא מכלול'; const a = asm.get(an) || { req: 0, got: 0, lines: 0, full: 0 };
      a.req += req; a.got += take; a.lines++; if (req && take >= req) a.full++; asm.set(an, a);
    }
    return { perLine, asm };
  };
  /** מי יכול לפתוח לשונית פרויקט: מנהל רכש וקדמים */
  D.canTabs = () => { const u = D.me(); return D.can('admin') || !!(u && u.role === 'expediter'); };
  /** עמודה שרוב הערכים בה מספריים (למשל קוד/מספר ספק) */
  D.looksNumeric = (col) => {
    const rows = Store.rows('orders'); let n = 0, num = 0;
    for (let i = 0; i < rows.length && n < 200; i++) { const v = rows[i].c[col.id]; if (v === '' || v == null) continue; n++; if (/^\s*[\d\-./]+\s*$/.test(String(v))) num++; }
    return n >= 3 && num / n > 0.8;
  };
  /** עמודות שאסור להקפיא (מספר ספק) */
  D.noFreeze = (col) => { const m = D.mapping(); return m.supplierNo === col.id || D.ROLES.find((r) => r.key === 'supplierNo').re.test(col.name || ''); };
  D.roleOf = (colId) => { const m = D.mapping(); const r = D.ROLES.find((x) => m[x.key] === colId); return r ? r.label : ''; };
  D.setMapping = (patch) => {
    const s = Store.db.settings;
    s.mapping = Object.assign({}, s.mapping, patch);
    s.updatedAt = Store.now();
    Store.commit();
  };
  D.autoMap = (columns, roles = D.ROLES, existing = {}) => {
    const out = Object.assign({}, existing);
    const used = new Set(Object.values(out).filter(Boolean));
    for (const col of columns) {
      if (used.has(col.id)) continue;
      for (const r of roles) {
        if (out[r.key]) continue;
        if (r.re.test(col.name)) { out[r.key] = col.id; used.add(col.id); break; }
      }
    }
    return out;
  };

  D.autoCat = (v) => {
    const s = norm(v);
    if (!s) return 'open';
    if (/בוטל|מבוטל|cancel/.test(s)) return 'cancelled';
    if (/חלק|partial/.test(s)) return 'open';
    if (/סופק|התקבל|נקלט|הגיע|deliver|receiv|supplied/.test(s)) return 'supplied';
    if (/סגור|closed|complete|הושלם/.test(s)) return 'closed';
    if (/עיכוב|מעוכב|באיחור|איחור|delay|late|חריג|תקוע|בעי|hold|חסום|דחוף/.test(s)) return 'delayed';
    return 'open';
  };
  // ערכי סטטוס חוזרים על עצמם — מחשבים פעם אחת לכל ערך (המטמון מתאפס כשמיפוי הסטטוסים משתנה)
  let catMemo = new Map(), catMapRef = null; const NO_MAP = {};
  D.catOfValue = (v) => {
    const map = Store.db.settings.statusMap || NO_MAP;
    if (map !== catMapRef) { catMapRef = map; catMemo = new Map(); }
    const raw = v == null ? '' : String(v); let r = catMemo.get(raw);
    if (r === undefined) { r = map[norm(raw)] || D.autoCat(raw); if (catMemo.size > 5000) catMemo.clear(); catMemo.set(raw, r); }
    return r;
  };
  let _today = '', _todayAt = 0;
  D.today = () => { const t = Date.now(); if (t - _todayAt > 60000) { _today = new Date().toISOString().slice(0, 10); _todayAt = t; } return _today; };
  D.isOverdue = (row) => {
    const m = D.mapping();
    if (!m.due) return false;
    const due = row.c[m.due];
    if (!due || !/^\d{4}-\d{2}-\d{2}/.test(String(due))) return false;
    return String(due) < D.today() && D.catOfValue(m.status ? row.c[m.status] : '') === 'open';
  };
  /** קטגוריה אפקטיבית: הזמנה פתוחה שתאריך האספקה שלה עבר נחשבת בעיכוב */
  D.cat = (row) => {
    const m = D.mapping();
    const c = D.catOfValue(m.status ? row.c[m.status] : '');
    if (c === 'open' && D.isOverdue(row)) return 'delayed';
    return c;
  };

  /* ---------- פרויקטים ---------- */
  D.inProject = (row, p) => {
    const m = D.mapping();
    return !!m.project && pk(row.c[m.project]) === projKey(p);
  };
  D.projectRows = (p) => Store.rows('orders').filter((r) => D.inProject(r, p));
  D.PROJECT_COLORS = ['#2F5BD3', '#1E8E5A', '#D2551C', '#7E57B0', '#0E7C86', '#B4417A', '#8A6D1F', '#4A5A6E'];
  D.addProject = (name) => {
    name = name.trim();
    if (!name) throw new Error('צריך לתת שם לפרויקט.');
    if (Store.projects().some((p) => projKey(p) === pk(name))) throw new Error('כבר קיימת לשונית לפרויקט הזה.');
    const list = Store.projects();
    const p = { id: Store.uid(), name, order: list.length, color: D.PROJECT_COLORS[list.length % D.PROJECT_COLORS.length], createdAt: Store.now(), updatedAt: Store.now() };
    Store.db.projects.push(p);
    Store.commit();
    return p;
  };
  /**
   * סנכרון לשוניות מול עמודת הפרויקט:
   * ערך חדש בעמודה → לשונית חדשה; שם שהוחלף בכל השורות → הלשונית משנה שם (ושומרת BOM וצבע);
   * פרויקט שכבר אין לו שורות → הלשונית יורדת (וחוזרת אוטומטית אם השם יופיע שוב).
   */
  let membership = new Map(); // rowId -> projectId (בזיכרון בלבד)
  /** לשוניות: שלוש מרכזיות קבועות + לשוניות שנפתחו ידנית. אין יותר יצירה אוטומטית מתוך עמודת הפרויקט */
  D.syncProjects = () => {
    const m = D.mapping();
    const rows = Store.rows('orders');
    const all = Store.db.projects;
    let changed = false; const created = [];
    D.CORE_PROJECTS.forEach((c, i) => {
      const key = norm(c.name);
      const match = (x) => x.coreKey === c.name || (!x.coreKey && x.name && pkBase(x.name) === key);
      let p = all.find((x) => !x.deleted && match(x)) || all.find((x) => x.coreKey === c.name);
      if (!p) { p = { id: 'core-' + c.name.toLowerCase(), name: `פרויקט ${i + 1}`, nm2: 1, coreKey: c.name, order: i - 100, color: D.PROJECT_COLORS[i % D.PROJECT_COLORS.length], createdAt: 1, updatedAt: Store.now(), core: true }; all.push(p); changed = true; }
      else if (p.deleted || p.coreKey !== c.name || p.order !== i - 100 || !p.name) { p.deleted = false; p.core = true; p.coreKey = c.name; p.order = i - 100; if (!p.name) p.name = c.name; Store.touch(p); changed = true; }
      // הלשוניות המרכזיות בלי שם קבוע: "פרויקט 1/2/3" עד שהמשתמש נותן שם (הניתוב נשאר לפי 175 / FX / S9)
      if (!p.nm2) { if (!p.name || p.name === c.name) p.name = `פרויקט ${i + 1}`; p.nm2 = 1; Store.touch(p); changed = true; }
    });
    // כפילויות (שני מכשירים במקביל, או שם שמנותב ללשונית מרכזית): משאירים אחת
    const seen = new Map();
    for (const p of all.filter((x) => !x.deleted).sort((a, b) => (b.core ? 1 : 0) - (a.core ? 1 : 0) || (a.createdAt || 0) - (b.createdAt || 0) || (a.id < b.id ? -1 : 1))) {
      const k = projKey(p);
      if (seen.has(k)) {
        const keep = seen.get(k);
        for (const b of Store.rows('bom')) if (b.p === p.id) { b.p = keep.id; Store.touch(b); }
        p.deleted = true; Store.touch(p); changed = true;
      } else seen.set(k, p);
    }
    // לשוניות שנוצרו אוטומטית בעבר יורדות; נשארות רק המרכזיות ומה שנפתח ידנית
    for (const p of all) if (!p.deleted && !p.core && p.auto) { p.deleted = true; Store.touch(p); changed = true; }
    D.refreshAliases();
    const byNorm = new Map(all.filter((x) => !x.deleted).map((x) => [projKey(x), x]));
    membership = new Map();
    if (m.project) for (const r of rows) { const p = byNorm.get(pk(r.c[m.project])); if (p) membership.set(r.id, p.id); }
    if (changed) Store.commit();
    return { changed, created };
  };
  /** שינוי שם של לשונית מעדכן גם את השורות שלה */
  D.renameProject = (p, name) => {
    // לשונית מרכזית: משנים רק את השם המוצג — הניתוב לפי 175 / FX / S9 נשאר
    if (p.coreKey) { p.name = name; Store.touch(p); D.refreshAliases(); Store.commit(); return 0; }
    const m = D.mapping();
    const rows = D.projectRows(p);
    if (m.project) for (const r of rows) { r.c[m.project] = name; Store.touch(r); membership.set(r.id, p.id); }
    const bpc = D.bomMapping().project;
    for (const b of D.bomLines(p)) { b.c[bpc] = name; Store.touch(b); }
    p.name = name; Store.touch(p);
    Store.commit();
    return rows.length;
  };
  D.projectColor = (name) => { const p = Store.projects().find((x) => projKey(x) === pk(name)); return p ? p.color : null; };

  /* ---------- סטטיסטיקה ---------- */
  D.stats = (rows, newDays = 7) => {
    const m = D.mapping();
    const s = { total: rows.length, open: 0, supplied: 0, closed: 0, delayed: 0, cancelled: 0, notDone: 0, newer: 0 };
    const since = Store.now() - newDays * 864e5;
    const sinceIso = new Date(since).toISOString().slice(0, 10);
    for (const r of rows) {
      const c = D.cat(r);
      s[c]++;
      if (c === 'open' || c === 'delayed') s.notDone++;
      if (m.orderDate && r.c[m.orderDate]) { if (String(r.c[m.orderDate]) >= sinceIso) s.newer++; }
      else if (!r.imp && (r.createdAt || 0) >= since) s.newer++;
    }
    return s;
  };

  /* ---------- BOM ---------- */
  D.bomMapping = () => Object.assign({ project: 'b_proj', assembly: 'b_asm', part: 'b_pn', desc: 'b_desc', qty: 'b_qty' }, Store.db.settings.bomMapping || {});
  D.bomProjOf = (r) => pk(r.c[D.bomMapping().project]);
  D.bomLines = (p) => { const k = projKey(p); return Store.rows('bom').filter((r) => { const v = D.bomProjOf(r); return v ? v === k : r.p === p.id; }); };
  /** שדרוג נתונים: עמודת פרויקט ב-BOM (בגרסה הקודמת ה-BOM נשמר לפי מזהה לשונית) */
  D.ensureBomSchema = () => {
    const ds = Store.db.datasets.bom; let changed = false;
    if (!ds.columns.some((c) => c.id === 'b_proj')) {
      ds.columns.push({ id: 'b_proj', name: 'פרויקט', width: 130, type: 'text', order: -1, updatedAt: Store.now() });
      changed = true;
    }
    const bm = Store.db.settings.bomMapping || {};
    if (!bm.project) { Store.db.settings.bomMapping = Object.assign({}, D.bomMapping(), bm, { project: 'b_proj' }); Store.db.settings.updatedAt = Store.now(); changed = true; }
    const pcol = D.bomMapping().project;
    for (const r of ds.rows) {
      if (r.deleted || r.c[pcol] || !r.p) continue;
      const p = Store.db.projects.find((x) => x.id === r.p);
      if (p) { r.c[pcol] = p.name; Store.touch(r); changed = true; }
    }
    if (changed) Store.commit();
  };
  /**
   * לכל שורת BOM: כמה סופק מתוך הנדרש, לפי ההזמנות בפרויקט עם אותו מק"ט.
   * כמות שסופקה מחולקת בין שורות BOM שחולקות מק"ט (לפי הסדר), כדי לא לספור פעמיים.
   */
  D.bomProgress = (p) => D.bomProgressFor(D.bomLines(p), D.projectRows(p));
  /** התקדמות לכל שורות ה-BOM, כל שורה מול ההזמנות של הפרויקט שלה */
  D.bomProgressAll = () => {
    const m = D.mapping();
    const byProj = new Map();
    for (const r of Store.rows('bom')) { const k = D.bomProjOf(r); if (!byProj.has(k)) byProj.set(k, []); byProj.get(k).push(r); }
    const allOrders = Store.rows('orders');
    const ordersBy = new Map();
    for (const o of allOrders) { const k = m.project ? pk(o.c[m.project]) : ''; if (!ordersBy.has(k)) ordersBy.set(k, []); ordersBy.get(k).push(o); }
    const groups = [];
    const lines = new Map();
    for (const [k, rows] of byProj) {
      const res = D.bomProgressFor(rows, k ? (ordersBy.get(k) || []) : allOrders);
      const name = k ? String(rows[0].c[D.bomMapping().project]).trim() : 'ללא פרויקט';
      groups.push(Object.assign(res, { key: k, name, project: Store.projects().find((p) => projKey(p) === k) || null }));
      for (const [id, info] of res.lines) lines.set(id, info);
    }
    const count = lines.size;
    const overall = count ? [...lines.values()].reduce((s, i) => s + i.frac, 0) / count : 0;
    const cnt = { done: 0, ordered: 0, late: 0, missing: 0 };
    for (const i of lines.values()) cnt[i.state]++;
    return { groups, lines, count, overall, cnt };
  };
  D.bomProgressFor = (linesIn, ordersIn) => {
    const m = D.mapping(); const bm = D.bomMapping();
    const lines = [...linesIn].sort((a, b) => (a.o || 0) - (b.o || 0));
    const orders = m.part ? ordersIn : [];
    const byPart = new Map();
    for (const o of orders) {
      const k = normPart(o.c[m.part]); if (!k) continue;
      if (!byPart.has(k)) byPart.set(k, []);
      byPart.get(k).push(o);
    }
    const pool = new Map();
    for (const [k, list] of byPart) {
      let sup = 0;
      for (const o of list) {
        const c = D.cat(o);
        if (c === 'cancelled') continue;
        const q = m.qty ? +o.c[m.qty] || 0 : 0;
        if (m.qtySupplied && o.c[m.qtySupplied] !== '' && o.c[m.qtySupplied] != null) sup += +o.c[m.qtySupplied] || 0;
        else if (c === 'supplied' || c === 'closed') sup += q || Infinity;
      }
      pool.set(k, sup);
    }
    const result = new Map();
    const asms = new Map();
    for (const line of lines) {
      const asm = String(line.c[bm.assembly] ?? '').trim() || 'ללא מכלול';
      const k = normPart(line.c[bm.part]);
      const req = Math.max(0, +line.c[bm.qty] || 1);
      const ords = (byPart.get(k) || []).filter((o) => D.cat(o) !== 'cancelled');
      let got = 0;
      if (k && pool.has(k)) { const avail = pool.get(k); got = Math.min(req, avail); pool.set(k, avail - got); }
      const frac = req ? Math.min(1, got / req) : 1;
      let state;
      if (!k) state = 'missing';
      else if (frac >= 1) state = 'done';
      else if (ords.some((o) => D.cat(o) === 'delayed')) state = 'late';
      else if (ords.length) state = 'ordered';
      else state = 'missing';
      const info = { line, asm, part: line.c[bm.part], req, got, frac, state, orders: ords };
      result.set(line.id, info);
      if (!asms.has(asm)) asms.set(asm, { name: asm, items: [] });
      asms.get(asm).items.push(info);
    }
    const list = [...asms.values()].map((a) => {
      const pct = a.items.reduce((s, i) => s + i.frac, 0) / a.items.length;
      const cnt = { done: 0, ordered: 0, late: 0, missing: 0 };
      a.items.forEach((i) => cnt[i.state]++);
      return Object.assign(a, { pct, cnt });
    });
    const overall = lines.length ? [...result.values()].reduce((s, i) => s + i.frac, 0) / lines.length : 0;
    return { lines: result, assemblies: list, overall, count: lines.length };
  };
  D.LINE_STATE = {
    done: { label: 'סופק', cls: 'supplied' },
    ordered: { label: 'הוזמן', cls: 'open' },
    late: { label: 'בעיכוב', cls: 'delayed' },
    missing: { label: 'לא הוזמן', cls: 'missing' },
  };

  global.Domain = D;
})(window);
