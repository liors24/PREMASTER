/* =========================================================
   xlsx-lite.js — קריאה וכתיבה של קובצי אקסל (xlsx) בלי ספריות חיצוניות
   קריאה: פירוק ZIP + DecompressionStream של הדפדפן
   כתיבה: ZIP ללא דחיסה עם CRC32
   קבצי ‎.xls ישנים נטענים דרך SheetJS מ-CDN לפי הצורך.
   ========================================================= */
(function (global) {
  'use strict';

  /* ---------------- ZIP read ---------------- */
  async function inflateRaw(bytes) {
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  async function unzip(buf) {
    const u8 = new Uint8Array(buf);
    const dv = new DataView(buf);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 70000); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('הקובץ אינו קובץ אקסל תקין (xlsx).');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const files = {};
    const dec = new TextDecoder();
    for (let n = 0; n < count; n++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      const off = dv.getUint32(p + 42, true);
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
      const lnlen = dv.getUint16(off + 26, true), lelen = dv.getUint16(off + 28, true);
      const start = off + 30 + lnlen + lelen;
      files[name.replace(/\\/g, '/').replace(/^\//, '')] = { method, data: u8.subarray(start, start + csize) };
      p += 46 + nlen + elen + clen;
    }
    return {
      has: (name) => !!files[name],
      async text(name) {
        let f = files[name];
        if (!f) { const k = Object.keys(files).find((x) => x.toLowerCase() === name.toLowerCase()); f = k && files[k]; }
        if (!f) return null;
        const raw = f.method === 8 ? await inflateRaw(f.data) : f.data;
        return dec.decode(raw);
      },
    };
  }

  /* ---------------- XLSX read ---------------- */
  const xml = (s) => new DOMParser().parseFromString(s, 'application/xml');
  const tags = (node, name) => Array.from(node.getElementsByTagNameNS('*', name));
  const DATE_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);

  function colIndex(ref) {
    let n = 0;
    for (const ch of ref) { const c = ch.charCodeAt(0); if (c < 65 || c > 90) break; n = n * 26 + (c - 64); }
    return n - 1;
  }
  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  function unesc(s) {
    if (s.indexOf('&') < 0) return s;
    return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : (ENT[e] ?? m));
  }
  function textOf(fragment) {
    // מחבר את כל ה-<t> (טקסט עשיר), בלי טקסט פונטי <rPh>
    fragment = fragment.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '');
    let out = ''; const re = /<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g; let m;
    while ((m = re.exec(fragment))) out += m[1];
    return unesc(out);
  }
  function serialToISO(v) {
    const ms = Math.round((v - 25569) * 86400000);
    const d = new Date(ms);
    if (isNaN(d)) return String(v);
    return d.toISOString().slice(0, 10);
  }

  const tick = () => new Promise((ok) => setTimeout(ok, 0));
  async function readXlsx(buf, onp = () => {}) {
    onp(0.02, 'פותח את הקובץ');
    const zip = await unzip(buf);
    // מציאת קובץ ה-workbook לפי _rels/.rels (יש קבצים שבהם השם שונה)
    let wbPath = 'xl/workbook.xml';
    const rootRels = await zip.text('_rels/.rels');
    if (rootRels) {
      const r = tags(xml(rootRels), 'Relationship').find((x) => /officeDocument$/.test(x.getAttribute('Type') || ''));
      if (r) wbPath = r.getAttribute('Target').replace(/^\//, '');
    }
    const wbText = await zip.text(wbPath);
    if (!wbText) throw new Error('NOT_XLSX');
    const baseDir = wbPath.includes('/') ? wbPath.slice(0, wbPath.lastIndexOf('/') + 1) : '';
    const wb = xml(wbText);
    const rels = xml((await zip.text(baseDir + '_rels/' + wbPath.split('/').pop() + '.rels')) || '<Relationships/>');
    const relMap = {}; const relByType = {};
    for (const r of tags(rels, 'Relationship')) {
      relMap[r.getAttribute('Id')] = r.getAttribute('Target');
      const t = (r.getAttribute('Type') || '').split('/').pop();
      relByType[t] = r.getAttribute('Target');
    }
    const resolve = (t) => (t.startsWith('/') ? t.slice(1) : baseDir + t);

    const shared = [];
    onp(0.08, 'מחלץ את הטקסטים');
    const ssText = await zip.text(relByType.sharedStrings ? resolve(relByType.sharedStrings) : baseDir + 'sharedStrings.xml');
    onp(0.15, 'מפענח טקסטים');
    if (ssText) {
      // פענוח מהיר בביטויים רגולריים — מהיר פי כמה מ-DOM בקבצים גדולים
      const siRe = /<(?:\w+:)?si(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?si>|<(?:\w+:)?si\s*\/>/g;
      let m;
      while ((m = siRe.exec(ssText))) {
        shared.push(m[1] ? textOf(m[1]) : '');
        if (shared.length % 5000 === 0) { onp(0.15 + 0.1 * (siRe.lastIndex / ssText.length), 'מפענח טקסטים', `${shared.length.toLocaleString('en-US')} ערכים`); await tick(); }
      }
    }

    // זיהוי תאי תאריך לפי סגנון
    const dateStyles = new Set(); const padStyles = new Map(); const textStyles = new Set();
    const stText = await zip.text(relByType.styles ? resolve(relByType.styles) : baseDir + 'styles.xml');
    if (stText) {
      const st = xml(stText);
      const custom = {};
      for (const f of tags(st, 'numFmt')) custom[f.getAttribute('numFmtId')] = f.getAttribute('formatCode') || '';
      const cellXfs = tags(st, 'cellXfs')[0];
      if (cellXfs) {
        Array.from(cellXfs.children).forEach((xf, i) => {
          const id = +xf.getAttribute('numFmtId');
          const code = (custom[id] || '').replace(/"[^"]*"|\[[^\]]*\]/g, '');
          if (DATE_IDS.has(id) || (custom[id] && /[dy]/i.test(code) && !/^[#0.,%]+$/.test(code))) dateStyles.add(i);
          else if (/^0{2,}$/.test(code.trim())) padStyles.set(i, code.trim().length); // מק"ט עם אפסים מובילים (00123)
          else if (id === 49) textStyles.add(i);
        });
      }
    }

    const sheets = [];
    const sheetEls = tags(wb, 'sheet');
    let sheetNo = 0;
    for (const s of sheetEls) {
      const span = 0.7 / sheetEls.length, base = 0.27 + span * sheetNo++;
      const rid = s.getAttribute('r:id') || s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      let target = relMap[rid] || '';
      if (target.startsWith('/')) target = target.slice(1);
      else target = baseDir + target;
      onp(base, `קורא גיליון "${s.getAttribute('name')}"`);
      const text = await zip.text(target);
      if (!text) continue;
      const rows = [];
      const rowRe = /<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g;
      const cellRe = /<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g;
      let rm, rowCount = 0, noCache = 0;
      while ((rm = rowRe.exec(text))) {
        const rAttr = /\br="(\d+)"/.exec(rm[1]);
        const ri = (rAttr ? +rAttr[1] : rowCount + 1) - 1;
        rowCount = ri + 1;
        const arr = [];
        if (rm[2]) {
          let cm, ci = 0;
          cellRe.lastIndex = 0;
          while ((cm = cellRe.exec(rm[2]))) {
            const at = cm[1];
            const ref = /\br="([A-Z]+)/.exec(at);
            if (ref) ci = colIndex(ref[1]);
            const t = (/\bt="(\w+)"/.exec(at) || [])[1];
            const st = (/\bs="(\d+)"/.exec(at) || [])[1];
            const inner = cm[2] || '';
            const vm = /<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/.exec(inner);
            let v = vm ? unesc(vm[1]) : '';
            if (t === 's') v = shared[+v] ?? '';
            else if (t === 'inlineStr') v = textOf(inner);
            else if (t === 'b') v = v === '1' ? 'TRUE' : 'FALSE';
            else if (t !== 'str' && t !== 'e' && v !== '') {
              const num = +v;
              if (st != null && dateStyles.has(+st) && num > 0 && num < 2958466) v = serialToISO(num);
              else if (st != null && padStyles.has(+st) && Number.isInteger(num)) v = String(num).padStart(padStyles.get(+st), '0');
              else if (st != null && textStyles.has(+st)) v = String(v);
              else if (!isNaN(num)) v = Math.round(num * 1e9) / 1e9;
            }
            if ((!vm || vm[1] === '') && /<(?:\w+:)?f[\s>/]/.test(inner) && t !== 'inlineStr') noCache++;
            arr[ci] = v;
            ci++;
          }
        }
        for (let k = 0; k < arr.length; k++) if (arr[k] === undefined) arr[k] = ''; // בלי "חורים" במקום תאים ריקים
        rows[ri] = arr;
        if (rowCount % 1500 === 0) { onp(base + span * (rowRe.lastIndex / text.length), `קורא גיליון "${s.getAttribute('name')}"`, `${rowCount.toLocaleString('en-US')} שורות`); await tick(); }
      }
      onp(base + span, `קורא גיליון "${s.getAttribute('name')}"`, `${rowCount.toLocaleString('en-US')} שורות`);
      for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
      // תאים ממוזגים: הערך מועתק לכל התאים שבמיזוג — כל שורה מקבלת את הפרטים שלה (כמו שרואים באקסל)
      const mRe = /<(?:\w+:)?mergeCell\b[^>]*\bref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g; let mm;
      while ((mm = mRe.exec(text))) {
        const c1 = colIndex(mm[1]), r1 = +mm[2] - 1, c2 = colIndex(mm[3]), r2 = +mm[4] - 1;
        if (r2 - r1 > 5000 || c2 - c1 > 200) continue;
        const v = (rows[r1] || [])[c1]; if (v === '' || v == null) continue;
        for (let r = r1; r <= r2; r++) { rows[r] ||= []; for (let c = c1; c <= c2; c++) { if (rows[r][c] === '' || rows[r][c] == null) rows[r][c] = v; } for (let k = 0; k < rows[r].length; k++) if (rows[r][k] === undefined) rows[r][k] = ''; }
      }
      sheets.push({ name: s.getAttribute('name'), rows, noCache });
    }
    return sheets;
  }

  /* ---------------- XLS (Excel 97-2003, BIFF8) read — בלי ספריות ובלי אינטרנט ---------------- */
  function cfbStream(buf, names) {
    const dv = new DataView(buf); const u8 = new Uint8Array(buf);
    if (dv.getUint32(0, true) !== 0xe011cfd0) throw new Error('NOT_CFB');
    const secSize = 1 << dv.getUint16(30, true), miniSize = 1 << dv.getUint16(32, true);
    const nFat = dv.getUint32(44, true), dirStart = dv.getUint32(48, true), cutoff = dv.getUint32(56, true);
    const miniFatStart = dv.getUint32(60, true), difatStart = dv.getUint32(68, true);
    const secOff = (s) => (s + 1) * secSize;
    const fatSecs = [];
    for (let i = 0; i < 109 && fatSecs.length < nFat; i++) { const s = dv.getUint32(76 + i * 4, true); if (s < 0xfffffffa) fatSecs.push(s); }
    let d = difatStart, guard = 0;
    while (d < 0xfffffffa && fatSecs.length < nFat && guard++ < 1e5) { const o = secOff(d); const per = secSize / 4 - 1; for (let i = 0; i < per && fatSecs.length < nFat; i++) { const s = dv.getUint32(o + i * 4, true); if (s < 0xfffffffa) fatSecs.push(s); } d = dv.getUint32(o + per * 4, true); }
    const fat = new Uint32Array(fatSecs.length * secSize / 4);
    fatSecs.forEach((s, i) => { const o = secOff(s); for (let k = 0; k < secSize / 4; k++) fat[i * secSize / 4 + k] = dv.getUint32(o + k * 4, true); });
    const chain = (start, table) => { const out = []; let s = start, g = 0; while (s < 0xfffffffa && g++ < 5e6) { out.push(s); s = table[s]; } return out; };
    const readChain = (start, size) => { const secs = chain(start, fat); const out = new Uint8Array(secs.length * secSize); secs.forEach((s, i) => out.set(u8.subarray(secOff(s), secOff(s) + secSize), i * secSize)); return size != null ? out.subarray(0, size) : out; };
    const dir = readChain(dirStart);
    const ddv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
    const entries = [];
    for (let o = 0; o + 128 <= dir.length; o += 128) {
      const nl = ddv.getUint16(o + 64, true); if (!nl) { entries.push(null); continue; }
      let name = ''; for (let k = 0; k < nl / 2 - 1; k++) name += String.fromCharCode(ddv.getUint16(o + k * 2, true));
      entries.push({ name, type: dir[o + 66], start: ddv.getUint32(o + 116, true), size: ddv.getUint32(o + 120, true) });
    }
    const root = entries[0];
    const e = entries.find((x) => x && x.type === 2 && names.includes(x.name));
    if (!e) return null;
    if (e.size >= cutoff) return readChain(e.start, e.size);
    // זרם קטן — מתוך ה-mini stream
    const mini = readChain(root.start, root.size);
    const mfRaw = readChain(miniFatStart); const mf = new Uint32Array(mfRaw.length / 4); const mdv = new DataView(mfRaw.buffer, mfRaw.byteOffset, mfRaw.byteLength);
    for (let i = 0; i < mf.length; i++) mf[i] = mdv.getUint32(i * 4, true);
    const secs = chain(e.start, mf); const out = new Uint8Array(secs.length * miniSize);
    secs.forEach((s, i) => out.set(mini.subarray(s * miniSize, (s + 1) * miniSize), i * miniSize));
    return out.subarray(0, e.size);
  }
  function readXls(buf) {
    const wb = cfbStream(buf, ['Workbook', 'Book']);
    if (!wb) throw new Error('NOT_XLS');
    const dv = new DataView(wb.buffer, wb.byteOffset, wb.byteLength);
    const recs = []; // [type, start, len]
    for (let p = 0; p + 4 <= wb.length;) { const t = dv.getUint16(p, true), l = dv.getUint16(p + 2, true); recs.push([t, p + 4, l]); p += 4 + l; }
    const dec16 = new TextDecoder('utf-16le'); const decL1 = new TextDecoder('latin1');
    const chars = (off, n, wide) => (wide ? dec16.decode(wb.subarray(off, off + n * 2)) : decL1.decode(wb.subarray(off, off + n)));
    const ushort = (o) => dv.getUint16(o, true);
    // מחרוזת BIFF8 בתוך רשומה אחת (LABEL, FORMAT, STRING)
    const xlStr = (o, cchBytes) => { const cch = cchBytes === 1 ? wb[o] : ushort(o); o += cchBytes; const fl = wb[o++]; if (fl & 8) o += 2; if (fl & 4) o += 4; return chars(o, cch, fl & 1); };
    const sheets = []; const sst = []; const fmts = {}; const xfFmt = []; let date1904 = false;
    // רשומות SST + CONTINUE: קורא שחוצה גבולות רשומות
    function readSST(i) {
      const segs = [[recs[i][1], recs[i][2]]];
      for (let j = i + 1; j < recs.length && recs[j][0] === 0x003c; j++) segs.push([recs[j][1], recs[j][2]]);
      let si = 0, off = segs[0][0] + 8, end = segs[0][0] + segs[0][1];
      const next = () => { si++; if (si >= segs.length) return false; off = segs[si][0]; end = off + segs[si][1]; return true; };
      const need = () => { while (off >= end) if (!next()) return false; return true; };
      const u8r = () => { need(); return wb[off++]; };
      const u16r = () => u8r() | (u8r() << 8);
      const u32r = () => (u16r() | (u16r() << 16)) >>> 0;
      const total = dv.getUint32(segs[0][0] + 4, true);
      for (let k = 0; k < total; k++) {
        if (!need()) break;
        const cch = u16r(); let fl = u8r(); let runs = 0, ext = 0;
        if (fl & 8) runs = u16r(); if (fl & 4) ext = u32r();
        let s = '', left = cch;
        while (left > 0) {
          if (off >= end) { if (!next()) break; fl = (fl & ~1) | (wb[off++] & 1); } // כל CONTINUE מתחיל בדגל רוחב
          const avail = fl & 1 ? Math.floor((end - off) / 2) : end - off; const n = Math.min(left, avail);
          s += chars(off, n, fl & 1); off += n * (fl & 1 ? 2 : 1); left -= n;
        }
        let skip = runs * 4 + ext; while (skip > 0) { if (off >= end && !next()) break; const n = Math.min(skip, end - off); off += n; skip -= n; }
        sst.push(s);
      }
    }
    const boundsheets = [];
    for (let i = 0; i < recs.length; i++) {
      const [t, o, l] = recs[i];
      if (t === 0x0085) { const pos = dv.getUint32(o, true); const kind = wb[o + 5]; boundsheets.push({ pos, kind, hidden: wb[o + 4], name: xlStr(o + 6, 1) }); }
      else if (t === 0x00fc) readSST(i);
      else if (t === 0x041e) fmts[ushort(o)] = xlStr(o + 2, 2);
      else if (t === 0x00e0) xfFmt.push(ushort(o + 2));
      else if (t === 0x0022) date1904 = ushort(o) === 1;
      else if (t === 0x000a) break; // סוף ה-globals
    }
    const isDateXf = (ix) => { const id = xfFmt[ix]; if (id == null) return false; if (DATE_IDS.has(id)) return true; const code = (fmts[id] || '').replace(/"[^"]*"|\[[^\]]*\]/g, ''); return !!fmts[id] && /[dy]/i.test(code) && !/^[#0.,%]+$/.test(code); };
    const padXf = (ix) => { const c = (fmts[xfFmt[ix]] || '').trim(); return /^0{2,}$/.test(c) ? c.length : 0; };
    const numVal = (v, ix) => { if (isDateXf(ix) && v > 0 && v < 2958466) return serialToISO(v + (date1904 ? 1462 : 0)); const pl = padXf(ix); if (pl && Number.isInteger(v)) return String(v).padStart(pl, '0'); return Math.round(v * 1e9) / 1e9; };
    const rk = (x) => { let v; if (x & 2) v = x >> 2; else { const b = new DataView(new ArrayBuffer(8)); b.setUint32(4, x & 0xfffffffc, true); v = b.getFloat64(0, true); } return x & 1 ? v / 100 : v; };
    const byPos = new Map(recs.map((r, i) => [r[1] - 4, i]));
    for (const bs of boundsheets) {
      if (bs.kind !== 0) continue; // רק גיליונות עבודה
      let i = byPos.get(bs.pos); if (i == null) continue;
      const rows = [];
      const set = (r, c, v) => { (rows[r] ||= [])[c] = v; };
      let pendingStr = null; const merges = [];
      for (i = i + 1; i < recs.length; i++) {
        const [t, o] = recs[i];
        if (t === 0x000a) break;
        if (t === 0x00fd) set(ushort(o), ushort(o + 2), sst[dv.getUint32(o + 6, true)] ?? '');
        else if (t === 0x0203) set(ushort(o), ushort(o + 2), numVal(dv.getFloat64(o + 6, true), ushort(o + 4)));
        else if (t === 0x027e) set(ushort(o), ushort(o + 2), numVal(rk(dv.getInt32(o + 6, true)), ushort(o + 4)));
        else if (t === 0x00bd) { const r = ushort(o), c1 = ushort(o + 2), l = recs[i][2]; const c2 = ushort(o + l - 2); for (let c = c1, q = o + 4; c <= c2; c++, q += 6) set(r, c, numVal(rk(dv.getInt32(q + 2, true)), ushort(q))); }
        else if (t === 0x0204 || t === 0x00d6) set(ushort(o), ushort(o + 2), xlStr(o + 6, 2));
        else if (t === 0x0205) { const v = wb[o + 6], err = wb[o + 7]; set(ushort(o), ushort(o + 2), err ? '' : v ? 'TRUE' : 'FALSE'); }
        else if (t === 0x0006) {
          const r = ushort(o), c = ushort(o + 2), ix = ushort(o + 4);
          if (ushort(o + 12) === 0xffff) { const k = wb[o + 6]; if (k === 0) pendingStr = [r, c]; else if (k === 1) set(r, c, wb[o + 8] ? 'TRUE' : 'FALSE'); else set(r, c, ''); }
          else set(r, c, numVal(dv.getFloat64(o + 6, true), ix));
        } else if (t === 0x0207 && pendingStr) { set(pendingStr[0], pendingStr[1], xlStr(o, 2)); pendingStr = null; }
        else if (t === 0x00e5) { const n = ushort(o); for (let k = 0; k < n; k++) { const q = o + 2 + k * 8; merges.push([ushort(q), ushort(q + 2), ushort(q + 4), ushort(q + 6)]); } }
      }
      for (const [r1, r2, c1, c2] of merges) { if (r2 - r1 > 5000 || c2 - c1 > 200) continue; const v = (rows[r1] || [])[c1]; if (v === '' || v == null) continue; for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) { rows[r] ||= []; if (rows[r][c] === '' || rows[r][c] == null) rows[r][c] = v; } }
      for (let r = 0; r < rows.length; r++) { const a = rows[r] || []; for (let k = 0; k < a.length; k++) if (a[k] === undefined) a[k] = ''; rows[r] = a; }
      sheets.push({ name: bs.name, rows });
    }
    return sheets;
  }

  function loadSheetJS() {
    if (global.XLSX) return Promise.resolve(global.XLSX);
    return new Promise((ok, fail) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
      s.onload = () => ok(global.XLSX);
      s.onerror = () => fail(new Error('לא ניתן לטעון את רכיב הקריאה לקובצי xls ישנים. שמור את הקובץ כ-xlsx ונסה שוב.'));
      document.head.appendChild(s);
    });
  }

  function parseCSV(text) {
    const rows = []; let row = []; let cur = ''; let q = false;
    const delim = (text.split('\n')[0].match(/\t/g) || []).length > (text.split('\n')[0].match(/,/g) || []).length ? '\t' : ',';
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
        else cur += ch;
      } else if (ch === '"' && cur === '') q = true;
      else if (ch === delim) { row.push(cur); cur = ''; }
      else if (ch === '\n') { row.push(cur.replace(/\r$/, '')); rows.push(row); row = []; cur = ''; }
      else cur += ch;
    }
    if (cur || row.length) { row.push(cur); rows.push(row); }
    return rows;
  }

  async function viaSheetJS(buf) {
    const X = await loadSheetJS();
    let wb;
    try { wb = X.read(buf, { type: 'array', cellDates: true }); }
    catch (e) {
      if (/password|encrypt/i.test(e.message)) throw new Error(ENCRYPTED);
      throw new Error('לא הצלחתי לקרוא את הקובץ: ' + e.message);
    }
    return wb.SheetNames.map((n) => ({
      name: n,
      rows: X.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: '' }).map((r) => r.map((v) => v instanceof Date ? v.toISOString().slice(0, 10) : v)),
    }));
  }
  const ENCRYPTED = 'הקובץ מוגן בסיסמה או בתווית רגישות (הצפנה של Office), ולכן הדפדפן לא יכול לקרוא אותו. פתח אותו באקסל, שמור עותק בלי הגנה (או הסר את תווית הרגישות) ונסה שוב.';

  function readBuffer(file, onp) {
    return new Promise((ok, fail) => {
      const fr = new FileReader();
      fr.onprogress = (e) => { if (e.lengthComputable) onp(e.loaded / e.total); };
      fr.onload = () => ok(fr.result);
      fr.onerror = () => fail(new Error('לא הצלחתי לקרוא את הקובץ מהמחשב.'));
      fr.readAsArrayBuffer(file);
    });
  }
  /** onp(שבר 0..1, שלב, פירוט) — לדיווח התקדמות */
  async function readFile(file, onp = () => {}) {
    const name = file.name.toLowerCase();
    const mb = (file.size / 1048576).toFixed(1) + 'MB';
    if (/\.(csv|tsv|txt)$/.test(name)) {
      const buf = await readBuffer(file, (f) => onp(f * 0.6, 'טוען את הקובץ', mb));
      let text = new TextDecoder('utf-8').decode(buf);
      if (text.includes('\uFFFD')) text = new TextDecoder('windows-1255').decode(buf); // CSV עברי ישן מאקסל
      text = text.replace(/^\uFEFF/, '');
      onp(0.7, 'מפענח שורות');
      await tick();
      return [{ name: file.name, rows: parseCSV(text) }];
    }
    const buf = await readBuffer(file, (f) => onp(f * 0.15, 'טוען את הקובץ', mb));
    const u8 = new Uint8Array(buf);
    if (!u8.length) throw new Error('הקובץ ריק.');
    const isZip = u8[0] === 0x50 && u8[1] === 0x4b;
    const isCFB = u8[0] === 0xd0 && u8[1] === 0xcf && u8[2] === 0x11 && u8[3] === 0xe0;
    if (isCFB) {
      // קובץ אקסל ישן (xls) — קריאה מקומית. קובץ xlsx בתוך מעטפת כזו = מוצפן/מוגן
      let wbStream = null; try { wbStream = cfbStream(buf, ['Workbook', 'Book']); } catch { /* */ }
      if (!wbStream) throw new Error(ENCRYPTED);
      onp(0.3, 'קורא קובץ אקסל ישן (xls)');
      try { const out = readXls(buf); if (out.some((sh) => sh.rows.some((r) => r && r.some((v) => v !== '' && v != null)))) { onp(1, 'הקובץ נקרא'); return out; } }
      catch (e) { console.warn('xls reader failed, trying SheetJS', e); }
    }
    if (isZip && typeof DecompressionStream !== 'undefined') {
      try {
        const out = await readXlsx(buf, (f, st, d) => onp(0.15 + f * 0.85, st, d));
        if (out.some((sh) => sh.rows.some((r) => r && r.some((v) => v !== '' && v != null)))) return out;
        console.warn('xlsx-lite found no data, trying SheetJS');
      } catch (e) { console.warn('xlsx-lite failed, trying SheetJS', e); }
    }
    onp(0.3, 'טוען רכיב קריאה לקבצים ישנים');
    const out = await viaSheetJS(buf);
    onp(1, 'הקובץ נקרא');
    return out;
  }

  /* ---------------- ZIP write ---------------- */
  const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  function zip(files) {
    const enc = new TextEncoder();
    const parts = []; const central = []; let offset = 0;
    for (const [name, content] of Object.entries(files)) {
      const nb = enc.encode(name); const data = enc.encode(content); const crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
      lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, nb.length, true);
      parts.push(new Uint8Array(lh.buffer), nb, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
      ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, nb.length, true);
      ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), nb);
      offset += 30 + nb.length + data.length;
    }
    const csize = central.reduce((s, a) => s + a.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, Object.keys(files).length, true); end.setUint16(10, Object.keys(files).length, true);
    end.setUint32(12, csize, true); end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
  function colRef(i) { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }

  /** sheets: [{name, header:[...], rows:[[...]], widths:[px]}] */
  /*
   * ייצוא לאקסל מעוצב: כותרת וגיליון מימין לשמאל, שורת כותרות כהה, שורות מרווחות בפסים,
   * גבולות עדינים, תאריכים ומספרים אמיתיים, צבעי מצב, רוחב עמודות לפי התוכן, מסנן והקפאה.
   * sheet = { name, title?, subtitle?, blocks?: [block], ...block }
   * block = { title?, header, rows, types?: ['text'|'number'|'date'|'pct'|'check'], widths?, style?: (ri, ci, v) => 'good'|'warn'|'bad'|'purple'|'info'|'bold' }
   */
  const XF = { def: 0, head: 1, txt: 2, txtZ: 3, int: 4, intZ: 5, dec: 6, decZ: 7, date: 8, dateZ: 9, pct: 10, pctZ: 11, title: 12, sub: 13,
    good: 14, warn: 15, bad: 16, purple: 17, info: 18, check: 19, checkZ: 20, block: 21, bold: 22,
    goodD: 23, warnD: 24, badD: 25, purpleD: 26, infoD: 27 };
  const STYLES = (() => {
    const fonts = [
      '<font><sz val="11"/><color rgb="FF1F2D3D"/><name val="Arial"/><family val="2"/></font>', // 0
      '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Arial"/><family val="2"/></font>', // 1 header
      '<font><b/><sz val="16"/><color rgb="FF13263B"/><name val="Arial"/><family val="2"/></font>', // 2 title
      '<font><i/><sz val="10"/><color rgb="FF6B7A8C"/><name val="Arial"/><family val="2"/></font>', // 3 subtitle
      '<font><b/><sz val="11"/><color rgb="FF156B43"/><name val="Arial"/><family val="2"/></font>', // 4 good
      '<font><b/><sz val="11"/><color rgb="FF8E4A10"/><name val="Arial"/><family val="2"/></font>', // 5 warn
      '<font><b/><sz val="11"/><color rgb="FFA3261E"/><name val="Arial"/><family val="2"/></font>', // 6 bad
      '<font><b/><sz val="11"/><color rgb="FF5B3790"/><name val="Arial"/><family val="2"/></font>', // 7 purple
      '<font><b/><sz val="11"/><color rgb="FF22449F"/><name val="Arial"/><family val="2"/></font>', // 8 info
      '<font><b/><sz val="13"/><color rgb="FF1C3550"/><name val="Arial"/><family val="2"/></font>', // 9 block title
      '<font><b/><sz val="11"/><color rgb="FF1F2D3D"/><name val="Arial"/><family val="2"/></font>', // 10 bold
    ];
    const solid = (c) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${c}"/><bgColor indexed="64"/></patternFill></fill>`;
    const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>',
      solid('1C3550'), solid('F3F6FB'), solid('E3F3EA'), solid('FFF0DD'), solid('FCE3E0'), solid('EEE6FA'), solid('E6EDFC')]; // 2..8
    const borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>',
      '<border><left style="thin"><color rgb="FFDCE3EC"/></left><right style="thin"><color rgb="FFDCE3EC"/></right><top style="thin"><color rgb="FFDCE3EC"/></top><bottom style="thin"><color rgb="FFDCE3EC"/></bottom><diagonal/></border>',
      '<border><left style="thin"><color rgb="FF1C3550"/></left><right style="thin"><color rgb="FF1C3550"/></right><top style="thin"><color rgb="FF1C3550"/></top><bottom style="medium"><color rgb="FF0E1E30"/></bottom><diagonal/></border>'];
    const al = (h, wrap) => `<alignment horizontal="${h}" vertical="center" readingOrder="2"${wrap ? ' wrapText="1"' : ''}/>`;
    const x = (font, fill, border, numFmt, align) => `<xf numFmtId="${numFmt}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1" applyAlignment="1">${align}</xf>`;
    const xfs = [
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
      x(1, 2, 2, 0, al('center', true)), // head
      x(0, 0, 1, 0, al('right')), x(0, 3, 1, 0, al('right')), // txt
      x(0, 0, 1, 1, al('center')), x(0, 3, 1, 1, al('center')), // int (בלי פסיקים — מספרי הזמנה/מק"ט)
      x(0, 0, 1, 4, al('center')), x(0, 3, 1, 4, al('center')), // dec
      x(0, 0, 1, 164, al('center')), x(0, 3, 1, 164, al('center')), // date
      x(0, 0, 1, 9, al('center')), x(0, 3, 1, 9, al('center')), // pct
      x(2, 0, 0, 0, al('right')), x(3, 0, 0, 0, al('right')), // title, sub
      x(4, 4, 1, 0, al('center')), x(5, 5, 1, 0, al('center')), x(6, 6, 1, 0, al('center')), x(7, 7, 1, 0, al('center')), x(8, 8, 1, 0, al('center')),
      x(4, 0, 1, 0, al('center')), x(4, 3, 1, 0, al('center')), // check
      x(9, 0, 0, 0, al('right')), // block title
      x(10, 0, 1, 0, al('right')), // bold
      x(4, 4, 1, 164, al('center')), x(5, 5, 1, 164, al('center')), x(6, 6, 1, 164, al('center')), x(7, 7, 1, 164, al('center')), x(8, 8, 1, 164, al('center')), // צבעי מצב לתאריכים
    ];
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts><fonts count="${fonts.length}">${fonts.join('')}</fonts><fills count="${fills.length}">${fills.join('')}</fills><borders count="${borders.length}">${borders.join('')}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  })();
  const dateSerial = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || '')); return m ? (Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(1899, 11, 30)) / 864e5 : null; };
  const textW = (v) => { const s = String(v ?? ''); let w = 0; for (const ch of s) w += /[֐-׿]/.test(ch) ? 1.15 : ch.charCodeAt(0) > 255 ? 1.8 : 1; return w; };

  function writeXlsx(sheets) {
    const files = {};
    files['[Content_Types].xml'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`;
    files['_rels/.rels'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
    const used = new Set();
    const sheetName = (n) => { let b = String(n || 'גיליון').replace(/[\\/?*[\]:]/g, ' ').slice(0, 28).trim() || 'גיליון'; let k = b, i = 2; while (used.has(k)) k = b.slice(0, 25) + ' ' + i++; used.add(k); return k; };
    const names = sheets.map((s) => sheetName(s.name));
    files['xl/workbook.xml'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`;
    files['xl/_rels/workbook.xml.rels'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rIdS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
    files['xl/styles.xml'] = STYLES;
    sheets.forEach((sh, si) => {
      const blocks = sh.blocks || [sh];
      const nCols = Math.max(1, ...blocks.map((b) => (b.header || []).length));
      const widths = new Array(nCols).fill(8);
      const rowsXml = []; const merges = []; let r = 0; let filterRef = null; let freezeAt = 0;
      const put = (cells, ht) => { r++; rowsXml.push(`<row r="${r}"${ht ? ` ht="${ht}" customHeight="1"` : ''}>${cells.join('')}</row>`); };
      const cell = (ci, v, xf, kind) => {
        const ref = colRef(ci) + (r + 1);
        if (v === '' || v == null) return `<c r="${ref}" s="${xf}"/>`;
        if (kind === 'n') return `<c r="${ref}" s="${xf}"><v>${v}</v></c>`;
        return `<c r="${ref}" s="${xf}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
      };
      if (sh.title) { put([cell(0, sh.title, XF.title)], 30); merges.push(`A${r}:${colRef(nCols - 1)}${r}`); }
      if (sh.subtitle) { put([cell(0, sh.subtitle, XF.sub)], 18); merges.push(`A${r}:${colRef(nCols - 1)}${r}`); }
      if (sh.title || sh.subtitle) put([], 8);
      blocks.forEach((b, bi) => {
        const types = b.types || [];
        if (bi > 0) put([], 12);
        if (b.title && sh.blocks) { put([cell(0, b.title, XF.block)], 24); }
        const hRow = r + 1;
        put((b.header || []).map((h, ci) => { widths[ci] = Math.max(widths[ci], Math.min(40, textW(h) + 4)); return cell(ci, h, XF.head); }), 30);
        if (bi === 0) { freezeAt = hRow; }
        (b.rows || []).forEach((row, ri) => {
          const z = ri % 2 === 1;
          put(row.map((v, ci) => {
            const t = types[ci] || (typeof v === 'number' ? 'number' : 'text');
            const st = b.style ? b.style(ri, ci, v) : null;
            if (v !== '' && v != null) widths[ci] = Math.max(widths[ci], Math.min(60, textW(t === 'date' ? '00/00/0000' : t === 'number' && typeof v === 'number' ? v.toLocaleString('en-US') : v) + 3));
            if (st && XF[st] != null) {
              if (t === 'date' && XF[st + 'D'] != null) { const d = dateSerial(v); if (d != null) return cell(ci, d, XF[st + 'D'], 'n'); }
              if (typeof v === 'number') return cell(ci, v, XF[st], 'n');
              return cell(ci, v, XF[st]);
            }
            if (t === 'check') return cell(ci, v === true || v === 'V' || v === 'true' ? '✔' : '', z ? XF.checkZ : XF.check);
            if (t === 'date') { const d = dateSerial(v); return d != null ? cell(ci, d, z ? XF.dateZ : XF.date, 'n') : cell(ci, v, z ? XF.txtZ : XF.txt); }
            if (t === 'pct' && typeof v === 'number') return cell(ci, v, z ? XF.pctZ : XF.pct, 'n');
            if (typeof v === 'number' && isFinite(v)) return cell(ci, v, Number.isInteger(v) ? (z ? XF.intZ : XF.int) : (z ? XF.decZ : XF.dec), 'n');
            return cell(ci, v, z ? XF.txtZ : XF.txt);
          }), 22);
        });
        if (bi === 0 && (b.rows || []).length) filterRef = `A${hRow}:${colRef(Math.max(0, (b.header || []).length - 1))}${r}`;
      });
      (sh.widths || []).forEach((w, i) => { if (w && i < nCols) widths[i] = Math.max(widths[i], Math.min(60, Math.round(w / 7))); });
      const single = !sh.blocks;
      const pane = single && freezeAt ? `<pane ySplit="${freezeAt}" topLeftCell="A${freezeAt + 1}" activePane="bottomLeft" state="frozen"/>` : '';
      const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.round(w + 2)}" customWidth="1"/>`).join('');
      files[`xl/worksheets/sheet${si + 1}.xml`] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView rightToLeft="1" showGridLines="0" workbookViewId="0" zoomScale="100">${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="20"/><cols>${cols}</cols><sheetData>${rowsXml.join('')}</sheetData>${single && filterRef ? `<autoFilter ref="${filterRef}"/>` : ''}${merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
    });
    return zip(files);
  }

  global.XlsxLite = { readFile, readXlsx, writeXlsx, parseCSV };
})(window);
