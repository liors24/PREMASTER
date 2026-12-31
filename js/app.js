/* =========================================================
   app.js — המעטפת: חיבור, כניסה, לשוניות, תצוגות, ייבוא וייצוא
   ========================================================= */
(function () {
  'use strict';
  const D = Domain;
  const { esc, icon } = UI;
  const $ = (s, el = document) => el.querySelector(s);
  const app = document.getElementById('app');
  const DENSITY = { compact: 30, normal: 36, comfy: 46 };
  const NUMF = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
  const fmtN = (n) => NUMF.format(Number(n || 0));
  const pct = (x) => Math.round(x * 100) + '%';

  const S = {
    route: { tab: 'home', sub: 'home' },
    grid: null,
    catFilter: null,
    newDays: 7,
    density: localStorage.getItem('pt.density') || 'normal',
    expanded: null,
    newTabs: new Set(),
    wrap: localStorage.getItem('pt.wrap') !== '0',
    zoom: +(localStorage.getItem('pt.zoom') || 1),
    moreOpen: !!sessionStorage.getItem('pt.more'),
    view: Object.assign({ font: 'Rubik', size: 14, align: 'center' }, (() => { try { return JSON.parse(localStorage.getItem('pt.view')) || {}; } catch { return {}; } })()),
    pw: null, // סיסמת המשתמש בזיכרון בלבד (לא נשמרת) — להפעלת כניסה מכל מכשיר
  };
  const rowHeight = () => DENSITY[S.density] || 36;

  /* ================= מצב כהה ================= */
  const Theme = {
    current() { return document.documentElement.dataset.theme || 'light'; },
    apply(t) {
      document.documentElement.dataset.theme = t;
      document.querySelector('meta[name=theme-color]')?.setAttribute('content', t === 'dark' ? '#1A2945' : '#EEF3FA');
      document.querySelectorAll('.theme-btn').forEach((b) => (b.innerHTML = icon(t === 'dark' ? 'sun' : 'moon', 18)));
    },
    toggle(btn) {
      const next = this.current() === 'dark' ? 'light' : 'dark';
      localStorage.setItem('pt.theme', next);
      const r = btn ? btn.getBoundingClientRect() : { left: innerWidth / 2, top: 0, width: 0, height: 0 };
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      // מעבר בגל עגול מהכפתור (בדפדפנים שתומכים)
      if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        document.documentElement.style.setProperty('--vt-x', x + 'px');
        document.documentElement.style.setProperty('--vt-y', y + 'px');
        document.startViewTransition(() => this.apply(next));
      } else this.apply(next);
      if (!isGridView()) setTimeout(() => renderMain(false), 10);
    },
  };
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => { if (!localStorage.getItem('pt.theme')) Theme.apply(e.matches ? 'dark' : 'light'); });

  /* ================= התראה יומית על הזמנות בעיכוב ================= */
  const Notifier = {
    timer: null,
    async permit() {
      if (!('Notification' in window)) { UI.toast('הדפדפן הזה לא תומך בהתראות.', 'error'); return false; }
      if (Notification.permission === 'default') { try { await Notification.requestPermission(); } catch { } }
      return Notification.permission === 'granted';
    },
    inWindow(n, d = new Date()) {
      if (!n || !(n.days || []).includes(d.getDay())) return false;
      const hm = d.toTimeString().slice(0, 5);
      return hm >= (n.from || '00:00') && hm <= (n.to || '23:59');
    },
    async start() {
      clearInterval(this.timer);
      const u = Store.currentUser();
      await Store.kvSet('notify', u ? { userId: u.id, notify: u.notify || null } : null); // גם ל-Service Worker
      PWA.periodic();
      if (!u || !u.notify || !u.notify.on) return;
      this.timer = setInterval(() => this.check(), 60000);
      setTimeout(() => this.check(), 5000);
    },
    async check(force) {
      const u = Store.currentUser(); if (!u) return;
      const n = u.notify;
      if (!force && (!n || !n.on)) return;
      if (!('Notification' in window) || Notification.permission !== 'granted') { if (force) UI.toast('ההתראות לא מאושרות בדפדפן הזה.', 'error', 6000); return; }
      if (!force && !this.inWindow(n)) return;
      const today = D.today();
      if (!force && (await Store.kvGet('notifiedOn')) === today) return;
      const rows = Store.rows('orders').filter((r) => D.cat(r) === 'delayed');
      if (!rows.length && !force) return;
      if (!force) await Store.kvSet('notifiedOn', today);
      const m = D.mapping(); const by = new Map();
      for (const r of rows) { const k = String((m.project && r.c[m.project]) || 'ללא פרויקט'); by.set(k, (by.get(k) || 0) + 1); }
      const title = rows.length ? `${fmtN(rows.length)} הזמנות בעיכוב` : 'אין כרגע הזמנות בעיכוב';
      const body = rows.length ? [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `${k}: ${v}`).join(' · ') + '\nלחיצה פותחת את הרשימה' : 'זו התראת בדיקה — ההתראות פועלות.';
      const opts = { body, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: 'delayed-daily', dir: 'rtl', lang: 'he', data: { url: location.pathname + '#delayed' } };
      try {
        const reg = PWA.reg || (navigator.serviceWorker && await navigator.serviceWorker.getRegistration());
        if (reg) await reg.showNotification(title, opts);
        else { const nt = new Notification(title, opts); nt.onclick = () => { window.focus(); openDelayed(); nt.close(); }; }
      } catch (e) { console.warn(e); const nt = new Notification(title, opts); nt.onclick = () => { window.focus(); openDelayed(); }; }
    },
  };
  function openDelayed() {
    if (!Store.currentUser() || !$('#main')) return;
    S.route = { tab: 'main', sub: 'orders' }; renderTabs(); renderMain();
    S.catFilter = 'delayed'; S.grid && (S.grid.refresh(), renderChips(), renderQuick());
  }

  /* ================= אפליקציה למחשב (PWA) ================= */
  const PWA = {
    deferred: null, reg: null,
    init() {
      if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
        navigator.serviceWorker.register('sw.js?v=' + (window.APP_VERSION || '1')).then((r) => { this.reg = r; this.periodic(); }).catch((e) => console.warn('sw', e));
        navigator.serviceWorker.addEventListener('message', (e) => { if (e.data === 'open-delayed') openDelayed(); });
      }
      window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); this.deferred = e; this.sync(); });
      setInterval(() => this.checkUpdate(), 15 * 60 * 1000);
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.checkUpdate(); });
      setTimeout(() => this.checkUpdate(), 8000);
      window.addEventListener('appinstalled', () => { this.deferred = null; this.sync(); UI.toast('האפליקציה הותקנה במחשב.', 'ok'); });
    },
    installed() { return matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; },
    /** בדיקה אם עלתה גרסה חדשה לאתר — חשוב במיוחד לאפליקציה מותקנת שנשארת פתוחה כל היום */
    async checkUpdate() {
      try {
        const html = await fetch('index.html?_=' + Date.now(), { cache: 'no-store' }).then((r) => r.text());
        const m = /APP_VERSION="(\d+)"/.exec(html);
        if (!m || !window.APP_VERSION || m[1] === window.APP_VERSION || this.shown === m[1]) return;
        if (+m[1] < +window.APP_VERSION) return;
        this.shown = m[1];
        if (this.reg) this.reg.update().catch(() => {});
        const bar = document.createElement('div');
        bar.className = 'update-bar'; bar.setAttribute('role', 'status');
        bar.innerHTML = `${icon('refresh', 16)}<span>יש גרסה חדשה של המערכת</span><button class="btn btn-primary sm" type="button">עדכון עכשיו</button><button class="icon-btn sm" type="button" aria-label="אחר כך">${icon('x', 14)}</button>`;
        bar.querySelector('.btn').onclick = () => { Store.flush && Store.flush(); location.reload(); };
        bar.querySelector('.icon-btn').onclick = () => bar.remove();
        document.body.appendChild(bar);
        requestAnimationFrame(() => bar.classList.add('in'));
      } catch { }
    },
    canInstall() { return !!this.deferred && !this.installed(); },
    sync() { const b = $('#installBtn'); if (b) b.hidden = !this.canInstall(); },
    async install() {
      if (this.installed()) return UI.toast('האפליקציה כבר מותקנת במחשב הזה.', 'info');
      if (this.deferred) { this.deferred.prompt(); await this.deferred.userChoice.catch(() => null); this.deferred = null; this.sync(); return; }
      const ua = navigator.userAgent;
      const how = /iPhone|iPad/.test(ua) ? 'בספארי: כפתור השיתוף ← "הוספה למסך הבית".'
        : /Safari/.test(ua) && !/Chrome|Edg/.test(ua) ? 'בספארי במק: תפריט "קובץ" ← "הוספה ל-Dock".'
        : /Edg/.test(ua) ? 'ב-Edge: תפריט ⋯ ← "אפליקציות" ← "התקנת האתר הזה כאפליקציה".'
        : 'ב-Chrome: סמל ההתקנה בצד שורת הכתובת, או תפריט ⋮ ← "שמירה ושיתוף" ← "התקנת הדף כאפליקציה".';
      UI.modal({ title: 'התקנה כאפליקציה במחשב', body: `<p>${how}</p><p class="muted">אחרי ההתקנה המערכת נפתחת בחלון משלה, עם סמל בשולחן העבודה ובשורת המשימות — כמו וואטסאפ ווב. כדי לקבל את התזכורת היומית גם בלי לפתוח אותה, אפשר להגדיר שהיא תיפתח עם הפעלת המחשב.</p>`, actions: [{ label: 'הבנתי', primary: true }] });
    },
    async periodic() {
      try {
        const reg = this.reg || (navigator.serviceWorker && await navigator.serviceWorker.getRegistration());
        if (!reg || !('periodicSync' in reg)) return;
        const st = await navigator.permissions.query({ name: 'periodic-background-sync' });
        if (st.state !== 'granted') return;
        const u = Store.currentUser();
        if (u && u.notify && u.notify.on) await reg.periodicSync.register('delayed-check', { minInterval: 60 * 60 * 1000 });
        else await reg.periodicSync.unregister('delayed-check');
      } catch { }
    },
  };
  PWA.init();

  /* ================= הפעלה ================= */
  async function start() {
    readConnectLink();
    app.innerHTML = `<div class="boot"><div class="boot-mark">${fanSvg(64)}</div><p>טוען את מערכת המעקב…</p></div>`;
    const r = await Store.init();
    if (r.needsFolder) return renderFolderGate(r);
    if (r.needsSetup) await Store.connect({ mode: 'local' }); // עובדים מקומית; גיטהאב אפשר לחבר אחר כך
    if (!Store.currentUser()) return renderAuth();
    renderShell();
  }
  /** קובץ HTML מקומי: בחירת התיקייה שבה נשמרים הנתונים (או אישור גישה מחדש בכל פתיחה) */
  function renderFolderGate(r) {
    const unsupported = r.needsFolder === 'unsupported';
    const grant = r.needsFolder === 'grant';
    app.innerHTML = `<div class="gate">
      <section class="gate-art" aria-hidden="true">${fanSvg(340, true)}
        <div class="gate-caption"><b>מעקב הזמנות רכש</b><span>הנתונים נשמרים רק בתיקייה במחשב שלך</span></div></section>
      <section class="gate-form"><div class="card form-card">
        <h1>${unsupported ? 'צריך לפתוח בדפדפן אחר' : grant ? 'המשך עבודה' : 'בחירת תיקיית הנתונים'}</h1>
        <p class="muted">${unsupported
          ? 'הקובץ הזה שומר את הנתונים ישירות לתיקייה במחשב, וזה עובד רק ב-<b>Microsoft Edge</b> או ב-<b>Google Chrome</b>. לחץ על הקובץ בקליק ימני ← "פתיחה באמצעות" ← Edge או Chrome.'
          : grant
            ? `כדי לשמור, הדפדפן מבקש אישור לגשת לתיקייה <b>${esc(r.folderName || '')}</b>. לחץ על הכפתור ואשר "עריכת קבצים".`
            : 'בחר את התיקייה שבה נמצא הקובץ הזה — למשל התיקייה המשותפת של העבודה ב-OneDrive / SharePoint. כל הנתונים נשמרים בה אוטומטית (בתיקייה <bdi dir="ltr">pt-data</bdi>), וכל מי שעובד מאותה תיקייה רואה את השינויים של כולם. בחלון שייפתח בחר את התיקייה ולחץ "בחירת תיקייה", ואז אשר "עריכת קבצים".'}</p>
        ${unsupported ? '' : `<button class="btn btn-primary" id="fldGo" type="button" style="width:100%;justify-content:center">${icon(grant ? 'check' : 'box', 18)}<span>${grant ? 'אישור והמשך' : 'בחירת תיקייה'}</span></button>
        ${grant ? '<button class="btn btn-ghost" id="fldNew" type="button" style="width:100%;justify-content:center;margin-top:8px">בחירת תיקייה אחרת</button>' : ''}`}
        <p class="form-msg" id="fldMsg"></p>
      </div></section></div>`;
    const go = async (pickNew) => {
      const msg = $('#fldMsg');
      try { msg.className = 'form-msg'; msg.textContent = 'טוען…'; await Store.chooseFolder(pickNew); if (!Store.currentUser()) renderAuth(); else renderShell(); }
      catch (e) { if (e && e.name === 'AbortError') { msg.textContent = ''; return; } msg.className = 'form-msg err'; msg.textContent = e.message || 'לא הצלחתי לגשת לתיקייה. נסה שוב.'; }
    };
    const b1 = $('#fldGo'); if (b1) b1.onclick = () => go(!grant);
    const b2 = $('#fldNew'); if (b2) b2.onclick = () => go(true);
  }
  function readConnectLink() {
    const m = /#connect=([^&]+)/.exec(location.hash);
    if (!m) return;
    try {
      const cfg = JSON.parse(decodeURIComponent(escape(atob(decodeURIComponent(m[1])))));
      if (cfg.owner && cfg.repo && cfg.token) localStorage.setItem('pt.cfg.v1', JSON.stringify(Object.assign({ mode: 'github', branch: 'main', path: 'data/procurement-db.json.gz' }, cfg)));
    } catch (e) { console.warn(e); }
    history.replaceState(null, '', location.pathname + location.search);
  }

  /* ================= מסך חיבור ================= */
  function renderSetup(prefill) {
    const c = Object.assign({ owner: '', repo: '', branch: 'main', path: 'data/procurement-db.json.gz', token: '' }, prefill || (Store.cfg && Store.cfg.mode === 'github' ? Store.cfg : {}));
    app.innerHTML = `
    <div class="gate">
      <section class="gate-art" aria-hidden="true">${fanSvg(340, true)}
        <div class="gate-caption"><b>מעקב הזמנות רכש</b><span>טבלת הזמנות, פרויקטים, דשבורד ו-BOM במקום אחד</span></div>
      </section>
      <section class="gate-form">
        <form class="card form-card" id="setupForm" autocomplete="off">
          <h1>חיבור למאגר הנתונים</h1>
          <p class="muted">חיבור למאגר גיטהאב מסנכרן את הנתונים בין כל המכשירים והעורכים. הנתונים שכבר הזנת במכשיר הזה יעברו למאגר אוטומטית.</p>
          <div class="grid2">
            <label class="field"><span>שם משתמש בגיטהאב</span><input name="owner" required value="${esc(c.owner)}" dir="ltr" placeholder="my-user"></label>
            <label class="field"><span>שם המאגר לנתונים</span><input name="repo" required value="${esc(c.repo)}" dir="ltr" placeholder="procurement-data"></label>
            <label class="field"><span>ענף</span><input name="branch" value="${esc(c.branch)}" dir="ltr"></label>
            <label class="field"><span>נתיב קובץ הנתונים</span><input name="path" value="${esc(c.path)}" dir="ltr"></label>
          </div>
          <label class="field"><span>טוקן גישה (Fine-grained token)</span><input name="token" type="password" required value="${esc(c.token)}" dir="ltr" placeholder="github_pat_…"></label>
          <details class="help"><summary>איך יוצרים טוקן?</summary>
            <ol><li>בגיטהאב: Settings ← Developer settings ← Personal access tokens ← Fine-grained tokens ← Generate new token.</li>
            <li>תחת Repository access בחר <b>רק</b> שני מאגרים: את מאגר הנתונים ואת מאגר האתר (${esc((Store.siteRepo() || { repo: 'PREMASTER' }).repo)}) — כך אפשר להיכנס מכל מכשיר עם שם וסיסמה.</li>
            <li>תחת Permissions ← Repository permissions ← Contents בחר <b>Read and write</b>.</li>
            <li>מומלץ שמאגר הנתונים יהיה <b>פרטי (Private)</b>.</li></ol></details>
          <div class="form-actions">
            <button class="btn btn-primary" type="submit">${icon('link', 16)}<span>בדיקה וחיבור</span></button>
            <button class="btn btn-ghost" type="button" id="localMode">${icon('box', 16)}<span>${Store.cfg && Store.cfg.mode === 'github' ? 'חזרה' : 'המשך בלי גיטהאב'}</span></button>
          </div>
          <p class="form-msg" role="alert"></p>
        </form>
      </section>
    </div>`;
    const f = $('#setupForm');
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(f));
      const cfg = { mode: 'github', owner: fd.owner.trim(), repo: fd.repo.trim(), branch: fd.branch.trim() || 'main', path: fd.path.trim() || 'data/procurement-db.json.gz', token: fd.token.trim() };
      const msg = $('.form-msg', f); const btn = $('button[type=submit]', f);
      btn.disabled = true; msg.className = 'form-msg'; msg.textContent = 'בודק חיבור…';
      try {
        const t = await Store.testConnection(cfg);
        await Store.connect(cfg);
        if (!t.private) UI.toast('שים לב: המאגר ציבורי — כל אחד יכול לקרוא את הנתונים. מומלץ להפוך אותו לפרטי.', 'error', 7000);
        Store.currentUser() ? renderShell() : renderAuth();
        afterConnect().catch(remoteErr);
      } catch (err) { msg.className = 'form-msg err'; msg.textContent = err.message; }
      finally { btn.disabled = false; }
    });
    $('#localMode').addEventListener('click', async () => {
      if (!Store.cfg) await Store.connect({ mode: 'local' });
      Store.currentUser() ? renderShell() : renderAuth();
    });
  }

  /* ================= הרשמה וכניסה ================= */
  function renderAuth(mode) {
    const hasUsers = Store.db.users.some((u) => !u.deleted);
    const explicit = !!mode;
    mode = mode || (hasUsers ? 'login' : 'register');
    app.innerHTML = `
    <div class="gate">
      <section class="gate-art" aria-hidden="true">${fanSvg(340, true)}
        <div class="gate-caption"><b>מעקב הזמנות רכש</b><span>טבלת הזמנות, פרויקטים, דשבורד ו-BOM במקום אחד</span></div>
      </section>
      <section class="gate-form">
        <button class="icon-btn theme-btn gate-theme" type="button" data-theme-toggle aria-label="מצב כהה / בהיר">${icon(Theme.current() === 'dark' ? 'sun' : 'moon', 18)}</button>
        <form class="card form-card" id="authForm" autocomplete="on">
          <div class="seg" role="tablist">
            <button type="button" role="tab" data-m="login" class="${mode === 'login' ? 'on' : ''}">כניסה</button>
            <button type="button" role="tab" data-m="register" class="${mode === 'register' ? 'on' : ''}">הרשמה ראשונית</button>
          </div>
          <h1>${mode === 'login' ? 'כניסת עורכים' : 'יצירת משתמש עורך'}</h1>
          <p class="muted">${mode === 'login' ? 'היכנס עם השם והסיסמה שקבעת בהרשמה — מכל מכשיר.' : 'פעם אחת בלבד: שם, שם משפחה וסיסמה. אחרי זה נכנסים עם אותם פרטים מכל מכשיר.'}</p>
          <div class="grid2">
            <label class="field"><span>שם פרטי</span><input name="first" required autocomplete="given-name"></label>
            <label class="field"><span>שם משפחה</span><input name="last" required autocomplete="family-name"></label>
          </div>
          <label class="field"><span>סיסמה${mode === 'register' ? ' (לפחות 8 תווים)' : ''}</span><input name="pw" type="password" required ${mode === 'register' ? 'minlength="8"' : ''} autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}"></label>
          ${mode === 'register' ? `<label class="field"><span>אימות סיסמה</span><input name="pw2" type="password" required minlength="8" autocomplete="new-password"></label>
            <label class="field" data-teamwrap hidden><span>קוד צוות (מקבלים ממנהל המערכת)</span><input name="team" type="password" autocomplete="off"></label>
            ${roleField(null)}
            ${notifyFields({ on: true, days: [0, 1, 2, 3, 4], from: '08:00', to: '17:00' })}` : '<label class="chk"><input type="checkbox" name="remember" checked><span>להישאר מחובר במכשיר הזה</span></label>'}
          <div class="cloud-note" data-cloud hidden>${icon('cloud', 16)}<span></span></div>
          <div class="form-actions"><button class="btn btn-primary" type="submit">${icon(mode === 'login' ? 'user' : 'plus', 16)}<span>${mode === 'login' ? 'כניסה' : 'הרשמה וכניסה'}</span></button></div>
          <p class="form-msg err" role="alert"></p>
          <button type="button" class="link-btn" id="toSetup">${icon('settings', 14)} הגדרות חיבור</button>
        </form>
      </section>
    </div>`;
    app.querySelectorAll('[data-m]').forEach((b) => b.addEventListener('click', () => renderAuth(b.dataset.m)));
    $('[data-theme-toggle]').addEventListener('click', (e) => Theme.toggle(e.currentTarget));
    $('#toSetup').addEventListener('click', () => renderSetup());
    const f = $('#authForm');
    // האם קיימת מערכת משותפת בענן? (ואז במכשיר הזה נכנסים איתה)
    let remote = null;
    const showCloud = (acc) => {
      remote = Store.cfg.mode === 'github' || Store.isServer ? null : acc;
      const note = $('[data-cloud]', f);
      if (Store.isServer) { note.hidden = false; $('span', note).textContent = 'מחובר לנתונים המשותפים בתיקייה במחשב השרת. משתמשים ונתונים זהים בכל המכשירים ברשת.'; return; }
      if (Store.cfg.mode === 'github') { note.hidden = false; $('span', note).textContent = 'מחובר לנתונים המשותפים. משתמשים ונתונים זהים בכל המכשירים.'; return; }
      if (!acc) return;
      // מכשיר חדש במערכת שכבר קיימת בענן: ברירת המחדל היא כניסה, לא הרשמה
      if (!explicit && mode === 'register' && !f.first.value) return renderAuth('login');
      note.hidden = false;
      $('span', note).textContent = mode === 'login' ? 'המערכת משותפת בענן: אחרי הכניסה המכשיר הזה יתחבר לנתונים של כולם.' : 'המערכת משותפת בענן: כדי להירשם ממכשיר חדש צריך קוד צוות.';
      const tw = $('[data-teamwrap]', f); if (tw) { tw.hidden = false; tw.querySelector('input').required = true; }
    };
    Store.fetchAccess().then(showCloud).catch(() => {});
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(f));
      const msg = $('.form-msg', f); const btn = $('button[type=submit]', f);
      btn.disabled = true; msg.className = 'form-msg'; msg.textContent = remote ? 'מתחבר לנתונים המשותפים…' : '';
      try {
        if (mode === 'register') {
          if (fd.pw !== fd.pw2) throw new Error('הסיסמאות אינן תואמות.');
          if (fd.pw.length < 8) throw new Error('הסיסמה צריכה להכיל לפחות 8 תווים.');
          if (remote) await Store.remoteJoin(fd.team || '');
          await Store.syncNow();
          const role = fd.role;
          if (!role) throw new Error('בחר תפקיד.');
          if (role === 'manager' && D.hasManager()) throw new Error('כבר קיים מנהל רכש במערכת. בחר תפקיד אחר — מנהל הרכש יוכל לשנות אותו.');
          const u = Store.register(fd.first, fd.last, fd.pw, { role, notify: readNotify(f) });
          await Store.syncNow();
          Store.login(fd.first, fd.last, fd.pw, true);
          S.pw = fd.pw;
          if (Store.remoteReady) Store.enableRemoteLogin(u, fd.pw).then(() => UI.toast('נרשמת. מעכשיו אפשר להיכנס עם השם והסיסמה מכל מכשיר.', 'ok', 5000)).catch(remoteErr);
        } else {
          if (remote) await Store.remoteLogin(fd.first, fd.last, fd.pw);
          else { await Store.syncNow(); Store.login(fd.first, fd.last, fd.pw, !!fd.remember); }
          S.pw = fd.pw;
          ensureRemoteLogin();
        }
        renderShell();
      } catch (err) { msg.className = 'form-msg err'; msg.textContent = err.message; }
      finally { btn.disabled = false; }
    });
  }
  function remoteErr(e) {
    console.warn(e);
    UI.toast('הכניסה ממכשירים אחרים עדיין לא פעילה: ' + e.message, 'error', 9000);
  }
  /** משתמש שנכנס במכשיר מחובר ועוד אין לו כניסה מרחוק — מוסיפים לו */
  function ensureRemoteLogin() {
    const u = Store.currentUser();
    if (!Store.remoteReady || !u || !S.pw) return;
    Store.hasRemoteLogin(u).then((has) => { if (!has) return Store.enableRemoteLogin(u, S.pw); }).catch(remoteErr);
  }
  async function afterConnect() {
    const u = Store.currentUser();
    const canWrite = await Store.checkSiteWrite().catch(() => null);
    const sr = Store.siteRepo();
    if (canWrite === false) {
      UI.toast(`הנתונים מחוברים, אבל כדי שאפשר יהיה להיכנס מכל מכשיר עם שם וסיסמה, צריך להוסיף לטוקן גם את המאגר ${sr ? sr.repo : 'של האתר'} עם הרשאת Contents: Read and write.`, 'error', 12000);
      return;
    }
    if (u) {
      let pw = S.pw;
      if (!pw) {
        pw = await UI.prompt('כניסה מכל מכשיר', 'הזן את הסיסמה שלך כדי לאפשר כניסה עם שם וסיסמה ממכשירים אחרים', '', 'אישור');
        if (!pw) return;
        try { Store.login(u.first, u.last, pw, true); } catch (e) { return UI.toast(e.message, 'error'); }
      }
      await Store.enableRemoteLogin(u, pw).catch(remoteErr);
    }
    const acc = await Store.fetchAccess(true).catch(() => null);
    if (acc && !acc.team) await Store.setTeamCode(D.TEAM_CODE).catch(remoteErr);
  }
  /* ---------- שדות תפקיד והתראות ---------- */
  const DAYS = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'];
  function roleField(cur, allowManager) {
    const canMgr = allowManager != null ? allowManager : !D.hasManager();
    return `<fieldset class="role-pick"><legend>תפקיד</legend>${D.USER_ROLES.filter((r) => r.key !== 'manager' || canMgr || cur === 'manager').map((r) => `
      <label class="role-opt"><input type="radio" name="role" value="${r.key}" ${cur === r.key ? 'checked' : ''} required><span><b>${r.label}</b><em>${r.desc}</em></span></label>`).join('')}</fieldset>`;
  }
  function notifyFields(n) {
    n = Object.assign({ on: false, days: [0, 1, 2, 3, 4], from: '08:00', to: '17:00' }, n || {});
    return `<fieldset class="notify-pick"><legend>תזכורת יומית על הזמנות בעיכוב</legend>
      <label class="chk"><input type="checkbox" name="nOn" ${n.on ? 'checked' : ''}><span>לשלוח לי התראה למחשב פעם ביום, בשעות הפעילות שלי</span></label>
      <div class="days">${DAYS.map((d, i) => `<label class="day"><input type="checkbox" name="nDay" value="${i}" ${n.days.includes(i) ? 'checked' : ''}><span>${d}</span></label>`).join('')}</div>
      <div class="hours"><label>משעה <input type="time" name="nFrom" value="${n.from}"></label><label>עד <input type="time" name="nTo" value="${n.to}"></label></div>
    </fieldset>`;
  }
  function readNotify(root) {
    return {
      on: !!root.querySelector('[name=nOn]')?.checked,
      days: [...root.querySelectorAll('[name=nDay]:checked')].map((x) => +x.value),
      from: root.querySelector('[name=nFrom]')?.value || '08:00',
      to: root.querySelector('[name=nTo]')?.value || '17:00',
    };
  }
  /** משתמש ותיק בלי תפקיד — בוחר פעם אחת */
  function ensureRole() {
    const u = Store.currentUser(); if (!u) return;
    // עוד אין מנהל רכש במערכת — מי שנכנס (המשתמש הראשון בפועל) מקבל את התפקיד אוטומטית
    if (!D.hasManager()) {
      Store.updateUser(u.id, { role: 'manager' });
      UI.toast('הוגדרת כמנהל רכש — אפשר לשנות תפקידים בתפריט "משתמשים ותפקידים".', 'ok', 6000);
      return renderShell();
    }
    if (u.role) return;
    const users = Store.db.users.filter((x) => !x.deleted).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    const first = users[0] && users[0].id === u.id;
    const body = document.createElement('div');
    body.innerHTML = `<p class="muted">כל משתמש מקבל תפקיד, והתפקיד קובע אילו עמודות הוא יכול לערוך.</p>${roleField(first && !D.hasManager() ? 'manager' : null, !D.hasManager())}`;
    const m = UI.modal({
      title: 'מה התפקיד שלך?', body,
      actions: [{ label: 'שמירה', primary: true, icon: 'check', action: (el) => {
        const r = el.querySelector('[name=role]:checked'); if (!r) throw new Error('בחר תפקיד.');
        if (r.value === 'manager' && D.hasManager()) throw new Error('כבר קיים מנהל רכש.');
        Store.updateUser(u.id, { role: r.value }); renderShell();
      } }],
    });
    m.el.querySelector('[data-x]').remove();
    m.el.classList.add('locked'); // אי אפשר לסגור בלי לבחור תפקיד
  }

  /** מכשיר מחובר שבו למשתמש עוד אין כניסה מכל מכשיר (למשל אחרי חיבור בקישור) — משלימים פעם אחת */
  let remoteChecked = false;
  async function checkRemoteSetup() {
    if (remoteChecked) return; remoteChecked = true;
    const u = Store.currentUser(); if (!u) return;
    if (S.pw) return ensureRemoteLogin();
    const has = await Store.hasRemoteLogin(u).catch(() => true);
    if (!has) await afterConnect().catch(remoteErr);
    else { const acc = await Store.fetchAccess().catch(() => null); if (acc && !acc.team && u.role === 'manager') await Store.setTeamCode(D.TEAM_CODE).catch(remoteErr); }
  }
  async function teamCodeDialog(first) {
    const code = await UI.prompt('קוד צוות', `קוד הצוות הנוכחי הוא ${D.TEAM_CODE} כברירת מחדל. עורכים חדשים מזינים אותו פעם אחת בהרשמה ממכשיר חדש. לפחות 4 תווים.`, '', 'שמירת קוד');
    if (!code) return;
    try { await Store.setTeamCode(code); UI.toast('קוד הצוות נשמר. שתף אותו רק עם עורכים מורשים.', 'ok', 5000); }
    catch (e) { UI.toast(e.message, 'error', 7000); }
  }

  /* ================= מעטפת ================= */
  /* ---------- פלטת צבעים (3 צבעים), לבחירת המשתמש ---------- */
  const PALETTES = [
    { id: 'ink', name: 'פחם וחלודה', c: ['#1D1F21', '#ECE9E4', '#A63F24'] },
    { id: 'aero', name: 'תעופה', c: ['#2F5BD3', '#0E9F9A', '#F2A93B'] },
    { id: 'dusk', name: 'דמדומים', c: ['#5B4BDB', '#E0548A', '#8FD14F'] },
    { id: 'forest', name: 'יער', c: ['#1F7A55', '#B8935A', '#E4664A'] },
    { id: 'graphite', name: 'גרפיט', c: ['#2B3440', '#D9DEE3', '#E0A317'] },
    { id: 'wine', name: 'בורדו', c: ['#2A1A1F', '#EFE6DA', '#7A1F3D'] },
  ];
  const PAL_KEY = 'pt.palette2';
  const hex2rgb = (h) => { const n = parseInt(String(h).replace('#', ''), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
  const rgb2hex = (a) => '#' + a.map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('');
  const mix = (a, b, t) => { const A = hex2rgb(a), B = hex2rgb(b); return rgb2hex(A.map((x, i) => x + (B[i] - x) * t)); };
  const shade = (h, k) => (k < 0 ? mix(h, '#000000', -k) : mix(h, '#FFFFFF', k));
  const rgba = (h, a) => `rgba(${hex2rgb(h).join(',')}, ${a})`;
  const lum = (h) => { const [r, g, b] = hex2rgb(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  function getPalette() { try { const p = JSON.parse(localStorage.getItem(PAL_KEY)); if (p && Array.isArray(p.c) && p.c.length === 3) return p; } catch { /* */ } return PALETTES[0]; }
  /** כל צבעי האפליקציה נגזרים משלושת הצבעים — לבהיר ולכהה בנפרד */
  function paletteTokens(p, dark) {
    const c = p.c.map((x) => String(x).toUpperCase());
    const byL = [...c].sort((a, b) => lum(a) - lum(b));
    const neutral = lum(byL[0]) < 0.06 && lum(byL[2]) > 0.55; // צבע כהה + צבע בהיר = דיו ונייר
    const ink = neutral ? byL[0] : '#15202B', paper = neutral ? byL[2] : '#EDF0F4';
    const accent = neutral ? c.find((x) => x !== byL[0] && x !== byL[2]) || c[2] : c[0];
    const T = {};
    if (!dark) {
      Object.assign(T, { bg: paper, surface: mix(paper, '#FFFFFF', 0.6), 'surface-2': mix(paper, '#FFFFFF', 0.35), 'surface-3': mix(paper, ink, 0.05),
        ink, 'ink-2': mix(ink, paper, 0.32), 'ink-3': mix(ink, paper, 0.52), line: mix(paper, ink, 0.16), 'line-2': mix(paper, ink, 0.09), track: mix(paper, ink, 0.13),
        night: neutral ? ink : mix(accent, '#0E1A2C', 0.55), 'night-2': neutral ? mix(ink, accent, 0.22) : mix(c[1], '#0E1A2C', 0.6),
        accent, 'accent-2': shade(accent, -0.22), 'accent-soft': mix(accent, paper, 0.86), sel: rgba(accent, 0.1), 'sel-line': accent,
        c1: neutral ? ink : c[0], c2: neutral ? mix(ink, accent, 0.45) : c[1], c3: neutral ? accent : c[2],
        glass: rgba(mix(paper, '#FFFFFF', 0.7), 0.55), 'glass-2': rgba(mix(paper, '#FFFFFF', 0.5), 0.72), 'glass-line': 'rgba(255,255,255,.65)', odd: rgba(ink, 0.03), rh: rgba(mix(paper, '#FFFFFF', 0.4), 0.7),
        'glass-shadow': `0 1px 0 rgba(255,255,255,.6) inset, 0 20px 44px -28px ${rgba(ink, 0.45)}`, 'hero-a': mix(paper, '#FFFFFF', 0.4), 'hero-b': mix(paper, ink, 0.08) });
    } else {
      const base = neutral ? ink : '#101B2A';
      const fg = neutral ? paper : '#E4ECF5';
      const acc = lum(accent) < 0.12 ? shade(accent, 0.3) : accent;
      Object.assign(T, { bg: shade(base, -0.25), surface: mix(base, fg, 0.05), 'surface-2': mix(base, fg, 0.085), 'surface-3': mix(base, fg, 0.12),
        ink: fg, 'ink-2': mix(fg, base, 0.3), 'ink-3': mix(fg, base, 0.5), line: mix(base, fg, 0.17), 'line-2': mix(base, fg, 0.11), track: mix(base, fg, 0.15),
        night: shade(base, -0.35), 'night-2': neutral ? mix(base, acc, 0.2) : mix(acc, base, 0.7),
        accent: shade(acc, 0.18), 'accent-2': shade(acc, 0.4), 'accent-soft': rgba(acc, 0.18), sel: rgba(acc, 0.18), 'sel-line': shade(acc, 0.25),
        c1: neutral ? acc : c[0], c2: neutral ? shade(acc, -0.25) : c[1], c3: neutral ? shade(acc, 0.35) : c[2],
        glass: rgba(mix(base, fg, 0.06), 0.55), 'glass-2': rgba(mix(base, fg, 0.1), 0.75), 'glass-line': 'rgba(255,255,255,.08)', odd: 'rgba(255,255,255,.03)', rh: rgba(mix(base, fg, 0.1), 0.65),
        'glass-shadow': '0 1px 0 rgba(255,255,255,.05) inset, 0 20px 44px -28px rgba(0,0,0,.7)', 'hero-a': mix(base, acc, 0.12), 'hero-b': shade(base, -0.2) });
    }
    for (const k of ['c1', 'c2', 'c3']) T[k + '-rgb'] = hex2rgb(T[k]).join(',');
    return T;
  }
  function applyPalette(p = getPalette()) {
    const T = paletteTokens(p, document.documentElement.dataset.theme === 'dark');
    const R = document.documentElement.style;
    for (const [k, v] of Object.entries(T)) R.setProperty('--' + k, v);
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', T.bg);
  }
  new MutationObserver(() => applyPalette()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  function setMode(m) {
    if (!m) return;
    if (m === 'auto') { localStorage.removeItem('pt.theme'); Theme.apply(matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); }
    else { localStorage.setItem('pt.theme', m); Theme.apply(m); }
    if (!isGridView()) setTimeout(() => renderMain(false), 10);
  }
  function paletteDialog() {
    const cur = getPalette(); const sel = { id: cur.id, c: [...cur.c] };
    const body = document.createElement('div'); body.className = 'pal-dlg';
    const draw = () => {
      body.innerHTML = `<div class="pal-list">${PALETTES.map((p) => `<button type="button" class="pal${sel.id === p.id ? ' on' : ''}" data-p="${p.id}">${p.c.map((x) => `<i style="background:${x}"></i>`).join('')}<span>${p.name}</span></button>`).join('')}</div>
        <p class="muted sm-note">או בחר שלושה צבעים משלך — ראשי, משני והדגשה:</p>
        <div class="pal-custom">${sel.c.map((x, i) => `<label><input type="color" value="${x}" data-i="${i}"><span>${['ראשי', 'משני', 'הדגשה'][i]}</span></label>`).join('')}</div>
        <p class="muted sm-note">מצב תצוגה:</p>
        <div class="seg pal-mode">${[['auto', 'לפי המחשב'], ['light', 'בהיר'], ['dark', 'כהה']].map(([k, l]) => `<button type="button" data-mode="${k}" class="${(localStorage.getItem('pt.theme') || 'auto') === k ? 'on' : ''}">${l}</button>`).join('')}</div>
        ${(() => { const T = paletteTokens(sel, document.documentElement.dataset.theme === 'dark'); return `<div class="pal-prev" style="background:${T.bg};color:${T.ink};border-color:${T.line}"><button class="btn btn-primary" type="button" style="background:${T.c1} !important;color:${lum(T.c1) > 0.5 ? T.night : '#fff'}">כפתור ראשי</button><span class="chip" style="background:${rgba(T.accent, 0.16)};color:${T['accent-2']}">הדגשה</span><span style="padding:8px 14px;border-radius:12px;background:${T.surface};border:1px solid ${T.line}">כרטיס</span><span style="color:${T['ink-3']}">טקסט משני</span></div>`; })()}`;
      body.querySelectorAll('[data-p]').forEach((b) => (b.onclick = () => { const p = PALETTES.find((x) => x.id === b.dataset.p); sel.id = p.id; sel.c = [...p.c]; applyPalette(sel); draw(); }));
      body.querySelectorAll('[data-mode]').forEach((b) => (b.onclick = () => { body.querySelectorAll('[data-mode]').forEach((x) => x.classList.toggle('on', x === b)); }));
      body.querySelectorAll('[data-i]').forEach((inp) => (inp.oninput = () => { sel.c[+inp.dataset.i] = inp.value; sel.id = 'custom'; applyPalette(sel); body.querySelectorAll('.pal').forEach((x) => x.classList.remove('on')); }));
    };
    draw();
    UI.modal({ title: 'פלטת צבעים', body, actions: [{ label: 'ביטול', action: () => applyPalette() }, { label: 'שמירה', primary: true, action: () => { localStorage.setItem(PAL_KEY, JSON.stringify(sel)); setMode(body.querySelector('[data-mode].on')?.dataset.mode); applyPalette(sel); UI.toast('הפלטה נשמרה', 'ok'); } }] });
  }
  /* ---------- כפתורים מגנטיים + גלילה חלקה ---------- */
  function magnetize() { /* מטופל גלובלית */ }
  (function magneticButtons() {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let cur = null;
    document.addEventListener('pointermove', (e) => {
      const el = e.target.closest && e.target.closest('.magnetic, .btn-primary, .dash-exp, .more-btn, .tab-add');
      if (cur && cur !== el) { cur.style.transform = ''; cur.classList.remove('mag-on'); cur = null; }
      if (!el || el.disabled) return;
      const r = el.getBoundingClientRect(); const x = e.clientX - (r.left + r.width / 2), y = e.clientY - (r.top + r.height / 2);
      el.style.transform = `translate(${(x * 0.18).toFixed(1)}px, ${(y * 0.28).toFixed(1)}px)`; el.classList.add('mag-on'); cur = el;
    }, { passive: true });
    document.addEventListener('pointerleave', () => { if (cur) { cur.style.transform = ''; cur = null; } });
  })();
  (function smoothScroll() {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const st = new WeakMap();
    document.addEventListener('wheel', (e) => {
      if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const v = e.target.closest && e.target.closest('.view'); if (!v || e.target.closest('.grid-area, .modal, .menu, .colp, .plan-scroll, .sp-wrap, .preview, textarea, select')) return;
      if (v.scrollHeight <= v.clientHeight) return;
      e.preventDefault();
      let s0 = st.get(v); if (!s0) { s0 = { target: v.scrollTop, raf: 0 }; st.set(v, s0); }
      if (!s0.raf) s0.target = v.scrollTop;
      s0.target = Math.max(0, Math.min(v.scrollHeight - v.clientHeight, s0.target + e.deltaY * (e.deltaMode === 1 ? 32 : 1)));
      if (!s0.raf) { const step = () => { const d = s0.target - v.scrollTop; if (Math.abs(d) < 0.6) { v.scrollTop = s0.target; s0.raf = 0; return; } v.scrollTop += d * 0.16; s0.raf = requestAnimationFrame(step); }; s0.raf = requestAnimationFrame(step); }
    }, { passive: false });
  })();
  applyPalette();

  function renderShell() {
    const u = Store.currentUser();
    try { const saved = JSON.parse(sessionStorage.getItem('pt.route')); if (saved) S.route = saved; } catch { }
    app.innerHTML = `
    <div class="shell">
      <header class="topbar">
        <div class="brand">${fanSvg(26)}<div><b>מעקב הזמנות</b><span>רכש · ${esc(D.roleLabel(u.role))}</span></div></div>
        <nav class="tabs" id="tabs" role="tablist" aria-label="לשוניות"></nav>
        <div class="top-actions">
          <button class="icon-btn pal-btn" id="palBtn" type="button" aria-label="צבעי האפליקציה" title="צבעי האפליקציה"><span class="pal-dots"><i></i><i></i><i></i></span></button>
          <button class="icon-btn theme-btn" id="themeBtn" type="button" aria-label="מצב כהה / בהיר" title="מצב כהה / בהיר">${icon(Theme.current() === 'dark' ? 'sun' : 'moon', 18)}</button>
          <button class="icon-btn theme-btn" id="installBtn" type="button" hidden aria-label="התקנה כאפליקציה" title="התקנה כאפליקציה במחשב">${icon('download', 18)}</button>
          <button class="sync-pill" id="syncPill" type="button" title="סנכרון"></button>
          <button class="user-btn" id="userBtn" type="button"><span class="avatar">${esc((u.first[0] || '') + (u.last[0] || ''))}</span><span class="uname">${esc(u.first + ' ' + u.last)}</span>${icon('chevron', 14)}</button>
        </div>
      </header>
      <main class="main" id="main"></main>
      <footer class="statusbar" id="statusbar"></footer>
    </div>
    <div class="drop-zone" id="dropZone" hidden><div class="dz-card">${fanSvg(72)}<b>שחרר כדי לייבא</b><span>קובץ אקסל או CSV</span></div></div>`;
    $('#userBtn').addEventListener('click', (e) => userMenu(e.currentTarget));
    $('#syncPill').addEventListener('click', () => Store.syncNow());
    $('#themeBtn').addEventListener('click', (e) => Theme.toggle(e.currentTarget));
    $('#palBtn').addEventListener('click', paletteDialog);
    ensureEngineSheets();
    D.ensureBomSchema(); D.ensureReceiptsSchema(); D.ensureSuppliersSchema();
    D.syncProjects();
    renderTabs();
    renderMain();
    updateSync();
    bindDrop();
    if (Store.remoteReady) setTimeout(checkRemoteSetup, 900);
    $('#installBtn').addEventListener('click', () => PWA.install()); PWA.sync();
    D.ensureMapping();
    ensureRole();
    Notifier.start();
    if (location.hash === '#delayed') { history.replaceState(null, '', location.pathname + location.search); setTimeout(openDelayed, 300); }
  }
  const FIXED = ['home', 'main', 'bom', 'recv', 'sup'];
  const DEFAULT_SUB = { home: 'home', main: 'orders', bom: 'bomtable', recv: 'rship', sup: 'stable' };
  const isSheetTab = (t) => String(t || '').startsWith('x:');
  function go(tab, sub) {
    S.route = { tab, sub: sub || DEFAULT_SUB[tab] || (S.route.tab === tab ? S.route.sub : 'dashboard') };
    S.catFilter = null;
    sessionStorage.setItem('pt.route', JSON.stringify(S.route));
    renderTabs(); renderMain();
  }
  function currentProject() { return FIXED.includes(S.route.tab) || isSheetTab(S.route.tab) ? null : Store.projects().find((p) => p.id === S.route.tab); }

  function renderTabs() {
    const el = $('#tabs'); if (!el) return;
    const projects = Store.projects();
    const t = S.route.tab;
    let h = `<button class="tab ${t === 'home' ? 'on' : ''}" data-tab="home" role="tab">${icon('chart', 15)}<span>דשבורד משולב</span></button>
      <button class="tab ${t === 'main' ? 'on' : ''}" data-tab="main" role="tab">${icon('table', 15)}<span>הזמנות</span><em>${fmtN(Store.rows('orders').length)}</em></button>
      <button class="tab ${t === 'bom' ? 'on' : ''}" data-tab="bom" role="tab">${icon('layers', 15)}<span>BOM</span><em>${fmtN(Store.rows('bom').length)}</em></button>
      <button class="tab ${t === 'recv' ? 'on' : ''}" data-tab="recv" role="tab" title="באצ'ים שעוד לא התקבלו">${icon('truck', 15)}<span>SHIP CODE</span><em>${fmtN(Store.rows('receipts').filter((r) => !D.isReceived(r)).length)}</em></button>
      <button class="tab ${t === 'sup' ? 'on' : ''}" data-tab="sup" role="tab">${icon('user', 15)}<span>ספקים</span><em>${fmtN(Store.rows('suppliers').length)}</em></button>`;
    for (const sh of Store.sheets()) h += `<button class="tab sheet-tab ${t === 'x:' + sh.id ? 'on' : ''}" data-tab="x:${sh.id}" role="tab">${icon(sh.kind === 'engines' ? 'engine' : 'sheet', 15)}<span>${esc(sh.name)}</span></button>`;
    h += `<button class="tab tab-add" id="addSheet" title="הוספת גיליון" aria-label="הוספת גיליון">${icon('sheet', 15)}${icon('plus', 12)}</button>
      <span class="tab-sep" aria-hidden="true"></span>`;
    for (const p of projects) {
      const n = D.projectRows(p).length;
      const locked = !Store.isUnlocked(p.id);
      h += `<button class="tab ${t === p.id ? 'on' : ''}${S.newTabs.has(p.id) ? ' pop' : ''}" data-tab="${p.id}" role="tab" style="--pc:${p.color}"><i class="pdot"></i><span>${esc(p.name)}</span>${locked ? `<span class="lock" title="נעול">${icon('lock', 12)}</span>` : `<em>${fmtN(n)}</em>`}</button>`;
    }
    h += `<button class="tab tab-add" id="addProject" title="פרויקט חדש" aria-label="פרויקט חדש">${icon('plus', 16)}</button>`;
    el.innerHTML = h;
    el.querySelectorAll('[data-tab]').forEach((b) => {
      b.addEventListener('click', () => go(b.dataset.tab));
      if (isSheetTab(b.dataset.tab)) b.addEventListener('contextmenu', (e) => { e.preventDefault(); sheetMenu(b.dataset.tab.slice(2), e.clientX, e.clientY); });
      else if (!FIXED.includes(b.dataset.tab)) b.addEventListener('contextmenu', (e) => { e.preventDefault(); projectMenu(b.dataset.tab, e.clientX, e.clientY); });
    });
    $('#addProject').addEventListener('click', addProjectFlow);
    $('#addSheet').addEventListener('click', (e) => addSheetMenu(e.currentTarget));
    if (!D.canTabs()) $('#addProject').hidden = true;
    setTimeout(() => S.newTabs.clear(), 1200);
    const on = el.querySelector('.tab.on'); on && on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  async function addProjectFlow() {
    const name = await UI.prompt('פרויקט חדש', 'שם הפרויקט (כפי שהוא מופיע בעמודת הפרויקט בטבלה)', '', 'יצירה');
    if (!name) return;
    try {
      const p = D.addProject(name);
      Store.unlock(p.id);
      S.newTabs.add(p.id);
      if (!D.mapping().project) UI.toast('כדי לשייך שורות לפרויקט, הגדר איזו עמודה היא "פרויקט" בהגדרות העמודות.', 'info', 6000);
      else UI.toast('הלשונית תתמלא אוטומטית בהזמנות שבעמודת הפרויקט כתוב בהן השם שלה.', 'info', 5000);
      go(p.id, 'dashboard');
    } catch (e) { UI.toast(e.message, 'error'); }
  }
  function projectMenu(pid, x, y) {
    if (!D.canTabs()) return;
    const p = Store.projects().find((q) => q.id === pid); if (!p) return;
    if (D.isCore(p)) return UI.menu(x, y, [
      { title: p.name + ' · לשונית מרכזית' },
      { label: 'שינוי שם…', icon: 'edit', action: () => renameProject(p) },
      { label: 'החלפת צבע', icon: 'layers', action: () => { const i = D.PROJECT_COLORS.indexOf(p.color); p.color = D.PROJECT_COLORS[(i + 1) % D.PROJECT_COLORS.length]; Store.touch(p); Store.commit(); renderTabs(); } },
    ]);
    UI.menu(x, y, [
      { title: p.name },
      { label: 'שינוי שם…', icon: 'edit', action: () => renameProject(p) },
      { label: 'החלפת צבע', icon: 'layers', action: () => { const i = D.PROJECT_COLORS.indexOf(p.color); p.color = D.PROJECT_COLORS[(i + 1) % D.PROJECT_COLORS.length]; Store.touch(p); Store.commit(); renderTabs(); } },
      { label: 'הזזה ימינה', icon: 'chevron', action: () => moveProject(p, -1) },
      { label: 'הזזה שמאלה', icon: 'chevron', action: () => moveProject(p, 1) },
      { sep: true },
      { label: 'הסרת הלשונית', icon: 'trash', danger: true, action: async () => { if (!(await UI.confirm('הסרת הלשונית', `הלשונית "${p.name}" תוסר. ההזמנות עצמן נשארות בטבלה הראשית.`, 'הסרה', true))) return; p.deleted = true; Store.touch(p); Store.commit(); go('home'); } },
    ]);
  }
  function moveProject(p, d) {
    const list = Store.projects(); const i = list.indexOf(p); const j = i + d;
    if (j < 0 || j >= list.length) return;
    list.splice(i, 1); list.splice(j, 0, p);
    list.forEach((q, k) => { if (q.order !== k) { q.order = k; Store.touch(q); } });
    Store.commit(); renderTabs();
  }
  async function renameProject(p) {
    const name = await UI.prompt('שינוי שם פרויקט', D.isCore(p) ? `שם חדש ללשונית. ההזמנות ימשיכו להגיע אליה לפי "${p.coreKey}" בעמודת הפרויקט, וגם לפי השם החדש.` : 'שם חדש ללשונית. השם יתעדכן גם בכל ההזמנות של הפרויקט.', p.name);
    if (!name || name === p.name) return;
    if (Store.projects().some((q) => q !== p && (D.norm(q.name) === D.norm(name) || D.projKey(q) === D.pk(name)))) return UI.toast('כבר קיים פרויקט בשם הזה.', 'error');
    const n = D.renameProject(p, name);
    renderTabs(); renderMain();
    UI.toast(`שם הפרויקט עודכן${n ? ` ב-${n} הזמנות` : ''}.`, 'ok', 4500);
  }
  /** אחרי כל שינוי בהזמנות: יישור הלשוניות לעמודת הפרויקט */
  function afterOrdersChange() {
    const before = currentProject();
    const r = D.syncProjects();
    r.created.forEach((x) => S.newTabs.add(x.id));
    if (r.created.length) UI.toast(`נפתחה לשונית חדשה: ${r.created.map((x) => x.name).join(', ')}`, 'ok');
    renderTabs();
    if (!r.changed) return;
    if (!FIXED.includes(S.route.tab) && !currentProject()) { UI.toast('הפרויקט כבר לא מופיע בטבלה, לכן הלשונית שלו הוסרה.', 'info', 5000); return go('main'); }
    if (before) { const h = $('.vh-title h1'); if (h) h.textContent = before.name; }
    S.grid && S.grid.refresh(true);
  }

  function userMenu(btn) {
    const r = btn.getBoundingClientRect();
    const u = Store.currentUser();
    const mgr = u.role === 'manager';
    const gh = Store.cfg.mode === 'github';
    UI.menu(r.right, r.bottom + 6, [
      { title: `${u.first} ${u.last} · ${D.roleLabel(u.role)}` },
      { label: 'הגדרות אישיות והתראות…', icon: 'settings', action: personalDialog },
      PWA.canInstall() ? { label: 'התקנה כאפליקציה במחשב', icon: 'download', action: () => PWA.install() } : { label: 'התקנה כאפליקציה במחשב…', icon: 'download', action: () => PWA.install() },
      mgr ? { sep: true } : null,
      mgr ? { title: 'ניהול' } : null,
      mgr ? { label: 'משתמשים ותפקידים…', icon: 'user', action: usersDialog } : { label: 'עורכים רשומים', icon: 'user', action: usersDialog },
      mgr ? { label: 'הרשאות עריכה לפי תפקיד…', icon: 'lock', action: permsDialog } : null,
      mgr && gh ? { label: 'שינוי קוד צוות…', icon: 'lock', action: () => teamCodeDialog(false) } : null,
      mgr && gh ? { label: 'קישור חיבור למכשיר נוסף', icon: 'link', action: shareLink } : null,
      Store.isServer ? { label: 'חיבור מכשירים נוספים ברשת', icon: 'link', action: serverLinkDialog } : null,
      { label: 'פלטת צבעים…', icon: 'palette', action: paletteDialog },
      Store.isFolder ? { label: 'הזמנת עובדים לעבוד בקובץ', icon: 'link', action: inviteDialog } : null,
      Store.isFolder && mgr ? { label: 'היסטוריה ושחזור', icon: 'undo', action: historyDialog } : null,
      Store.isFolder && mgr ? { label: `תיקיית הנתונים: ${Store.folderName} · החלפה…`, icon: 'box', action: async () => { try { await Store.chooseFolder(true); renderTabs(); renderMain(); UI.toast('הנתונים נשמרים עכשיו בתיקייה ' + Store.folderName, 'ok'); } catch (e) { if (e.name !== 'AbortError') UI.toast(e.message, 'error'); } } } : null,
      mgr && !Store.isServer && !Store.isFolder ? { label: 'הגדרות סנכרון', icon: 'cloud', action: () => renderSetup() } : null,
      mgr ? { label: 'גיבוי נתונים (JSON)', icon: 'download', action: () => download(new Blob([Store.exportJson()], { type: 'application/json' }), `procurement-backup-${D.today()}.json`) } : null,
      mgr ? { label: 'שחזור מגיבוי…', icon: 'upload', action: () => pickFile('.json', async (f) => { Store.importJson(await f.text()); renderTabs(); renderMain(); UI.toast('הגיבוי מוזג לנתונים', 'ok'); }) } : null,
      { sep: true },
      { label: `גרסה ${window.APP_VERSION || ''} · רענון`, icon: 'refresh', action: () => location.reload() },
      { label: 'יציאה', icon: 'logout', action: () => { Store.logout(); renderAuth('login'); } },
    ]);
  }
  function usersDialog() {
    const me = Store.currentUser();
    const mgr = me.role === 'manager';
    const users = Store.db.users.filter((u) => !u.deleted).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    const body = document.createElement('div');
    body.innerHTML = `${mgr ? '<p class="muted">שינוי תפקיד נכנס לתוקף מיד בכל המכשירים.</p>' : ''}
      <table class="mini-table users-t"><thead><tr><th>שם</th><th>תפקיד</th><th>נרשם</th></tr></thead><tbody>${users.map((u) => `<tr><td>${esc(u.first + ' ' + u.last)}${u.id === me.id ? ' <em class="muted">(אני)</em>' : ''}</td>
        <td>${mgr && u.id !== me.id ? `<select data-u="${u.id}">${D.USER_ROLES.map((r) => `<option value="${r.key}" ${u.role === r.key ? 'selected' : ''}>${r.label}</option>`).join('')}${u.role ? '' : '<option value="" selected>ללא תפקיד</option>'}</select>` : esc(D.roleLabel(u.role))}</td>
        <td>${new Date(u.createdAt).toLocaleDateString('he-IL')}</td></tr>`).join('')}</tbody></table>`;
    UI.modal({
      title: mgr ? 'משתמשים ותפקידים' : 'עורכים רשומים', body, wide: mgr,
      actions: mgr ? [{ label: 'ביטול' }, { label: 'שמירה', primary: true, icon: 'check', action: () => {
        body.querySelectorAll('select[data-u]').forEach((sel) => { const u = users.find((x) => x.id === sel.dataset.u); if (u && sel.value && u.role !== sel.value) Store.updateUser(u.id, { role: sel.value }); });
        renderMain(false); UI.toast('התפקידים עודכנו', 'ok');
      } }] : [{ label: 'סגירה' }],
    });
  }
  /** מנהל רכש קובע לכל תפקיד: אילו עמודות מותר לערוך ואילו פעולות */
  function permsDialog() {
    const cols = Store.columns('orders');
    const roles = D.USER_ROLES.filter((r) => r.key !== 'manager');
    const body = document.createElement('div');
    body.className = 'perms-dlg';
    const cell = (r, c) => { const set = D.editableCols(r.key); return `<td><input type="checkbox" data-r="${r.key}" data-c="${c.id}" ${!set || set.has(c.id) ? 'checked' : ''} aria-label="${esc(r.label)} · ${esc(c.name)}"></td>`; };
    body.innerHTML = `<p class="muted">סמן אילו עמודות כל תפקיד יכול לערוך. מנהל רכש תמיד עורך הכול. ${D.perms('buyer').own ? 'קניין יכול לערוך את כל העמודות בהזמנות שהוא עצמו הוסיף.' : ''}</p>
      <div class="table-wrap"><table class="mini-table perms-t"><thead><tr><th>עמודה</th>${roles.map((r) => `<th>${r.label}</th>`).join('')}</tr></thead><tbody>
      ${cols.map((c) => `<tr><td>${esc(c.name)}${D.roleOf(c.id) ? ` <em class="muted">· ${esc(D.roleOf(c.id))}</em>` : ''}</td>${roles.map((r) => cell(r, c)).join('')}</tr>`).join('')}
      <tr class="sep"><td colspan="${roles.length + 1}">פעולות</td></tr>
      ${D.CAPS.map(([k, l]) => `<tr><td>${l}</td>${roles.map((r) => `<td><input type="checkbox" data-r="${r.key}" data-cap="${k}" ${D.perms(r.key)[k] ? 'checked' : ''}></td>`).join('')}</tr>`).join('')}
      <tr><td>קניין: עריכה מלאה של הזמנות שהוסיף</td>${roles.map((r) => `<td>${r.key === 'buyer' ? `<input type="checkbox" data-r="buyer" data-cap="own" ${D.perms('buyer').own ? 'checked' : ''}>` : ''}</td>`).join('')}</tr>
      </tbody></table></div>`;
    UI.modal({
      title: 'הרשאות עריכה לפי תפקיד', body, wide: true,
      actions: [
        { label: 'החזרה לברירת מחדל', action: () => { Store.db.settings.perms = {}; Store.db.settings.updatedAt = Store.now(); Store.commit(); renderMain(false); UI.toast('ההרשאות הוחזרו לברירת המחדל', 'ok'); } },
        { label: 'שמירה', primary: true, icon: 'check', action: () => {
          const perms = {};
          for (const r of roles) {
            const colsOn = [...body.querySelectorAll(`[data-r="${r.key}"][data-c]`)];
            const p = { cols: colsOn.every((x) => x.checked) ? 'all' : colsOn.filter((x) => x.checked).map((x) => x.dataset.c) };
            body.querySelectorAll(`[data-r="${r.key}"][data-cap]`).forEach((x) => (p[x.dataset.cap] = x.checked));
            perms[r.key] = p;
          }
          Store.db.settings.perms = perms; Store.db.settings.updatedAt = Store.now(); Store.commit();
          renderMain(false); UI.toast('ההרשאות נשמרו ונכנסות לתוקף בכל המכשירים', 'ok');
        } },
      ],
    });
  }
  function personalDialog() {
    const u = Store.currentUser();
    const body = document.createElement('div');
    body.innerHTML = `<p class="muted">התפקיד שלך: <b>${esc(D.roleLabel(u.role))}</b></p>${notifyFields(u.notify)}
      <p class="muted sm-note" data-perm></p>`;
    const permEl = body.querySelector('[data-perm]');
    const showPerm = () => { permEl.textContent = !('Notification' in window) ? 'הדפדפן הזה לא תומך בהתראות.' : Notification.permission === 'granted' ? 'התראות מאושרות במכשיר הזה.' : Notification.permission === 'denied' ? 'ההתראות חסומות בדפדפן. אפשר לאשר אותן בהגדרות האתר (סמל המנעול ליד הכתובת).' : 'בשמירה הדפדפן יבקש אישור להציג התראות.'; };
    showPerm();
    UI.modal({
      title: 'הגדרות אישיות', body, wide: false,
      actions: [
        { label: 'שליחת התראת בדיקה', icon: 'alert', action: async () => { await Notifier.permit(); await Notifier.check(true); showPerm(); return false; } },
        { label: 'שמירה', primary: true, icon: 'check', action: async () => {
          const n = readNotify(body);
          Store.updateUser(u.id, { notify: n });
          if (n.on) await Notifier.permit();
          Notifier.start();
          UI.toast(n.on ? `התזכורת נקבעה: ${n.days.map((d) => DAYS[d]).join(', ')} בין ${n.from} ל-${n.to}` : 'התזכורת היומית כבויה', 'ok', 5000);
        } },
      ],
    });
  }
  /* ---------- קובץ משותף ב-OneDrive / SharePoint: הזמנת עובדים ---------- */
  function inviteText(link) {
    return `היי, אנחנו עובדים על מעקב הזמנות הרכש בקובץ משותף.
1. פתח את הקישור לתיקייה ב-SharePoint/OneDrive: ${link || '(הקישור לתיקייה)'}
2. לחץ "הוספת קיצור דרך אל 'הקבצים שלי'" (Add shortcut to My files) או "סינכרון" (Sync) — התיקייה תופיע במחשב בסייר הקבצים, תחת OneDrive.
3. פתח מהתיקייה במחשב את הקובץ "מעקב-הזמנות-רכש.html" בדפדפן Edge או Chrome (קליק ימני > פתיחה באמצעות).
4. לחץ "בחירת תיקייה", בחר את אותה תיקייה ואשר "עריכת קבצים".
5. הירשם עם שם פרטי, שם משפחה וסיסמה — ומתחילים לעבוד. כל השינויים נשמרים ומתעדכנים אצל כולם אוטומטית.`;
  }
  function inviteDialog() {
    const mgr = D.can('admin');
    const link = Store.db.settings.shareLink || '';
    const body = document.createElement('div');
    body.innerHTML = `
      <p class="muted">כל עובד נכנס דרך התיקייה המשותפת, נרשם עם שם וסיסמה, ועובד במקביל לכולם. ההרשאות שלו לפי התפקיד שנבחר בהרשמה. הנתונים נשארים בתיקייה של העבודה בלבד, וזמינים גם כשהמחשב שלך כבוי.</p>
      <label class="field"><span>קישור לתיקייה ב-SharePoint / OneDrive</span><input type="url" dir="ltr" data-link value="${esc(link)}" ${mgr ? '' : 'readonly'} placeholder="https://…sharepoint.com/…"></label>
      ${mgr ? '<p class="muted sm-note">ב-OneDrive/SharePoint: קליק ימני על התיקייה > שיתוף > העתקת קישור, והדבקה כאן. רק מי שקיבל הרשאה לתיקייה יוכל להיכנס.</p>' : ''}
      <label class="field"><span>הודעה מוכנה לשליחה (מייל / Teams / וואטסאפ)</span><textarea data-msg rows="8" readonly style="width:100%;min-height:190px;resize:vertical;font:inherit;font-size:13.5px;line-height:1.6;padding:10px;border-radius:10px;border:1px solid var(--line);background:var(--surface)"></textarea></label>`;
    const inp = body.querySelector('[data-link]'), msg = body.querySelector('[data-msg]');
    const draw = () => { msg.value = inviteText(inp.value.trim()); };
    inp.oninput = draw; draw();
    UI.modal({ title: 'הזמנת עובדים לעבוד בקובץ', body, actions: [
      { label: 'העתקת ההודעה', icon: 'copy', action: async () => { try { await navigator.clipboard.writeText(msg.value); } catch { msg.select(); document.execCommand('copy'); } UI.toast('ההודעה הועתקה — אפשר להדביק במייל או ב-Teams', 'ok'); return false; } },
      { label: mgr ? 'שמירה וסגירה' : 'סגירה', primary: true, action: () => { if (mgr && inp.value.trim() !== link) { Store.db.settings.shareLink = inp.value.trim(); Store.db.settings.updatedAt = Store.now(); Store.commit(); } } },
    ] });
  }
  /* ---------- היסטוריה ושחזור (מנהל) ---------- */
  async function historyDialog() {
    const body = document.createElement('div');
    body.innerHTML = '<p class="muted">טוען…</p>';
    const m = UI.modal({ title: 'היסטוריה ושחזור', body, actions: [
      { label: 'יצירת נקודת שחזור עכשיו', icon: 'plus', action: async () => { await Store.snapshotNow(); UI.toast('נשמרה נקודת שחזור', 'ok'); draw(); return false; } },
      { label: 'סגירה', primary: true },
    ] });
    const fmt = (t) => new Date(t).toLocaleString('he-IL', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    async function draw() {
      let list = [];
      try { list = await Store.listHistory(); } catch (e) { body.innerHTML = `<p class="form-msg err">${esc(e.message)}</p>`; return; }
      body.innerHTML = `<p class="muted">נקודת שחזור נשמרת אוטומטית כל שעה שבה היו שינויים, ונשמרת 30 יום בתיקייה <bdi dir="ltr">pt-data/history</bdi>. שחזור מחזיר את כל הטבלאות, הלשוניות וההגדרות למצב של אותה נקודה (המשתמשים וההרשאות לא משתנים), ולפני השחזור נשמרת נקודה של המצב הנוכחי — כך שאפשר תמיד לחזור.</p>
        ${list.length ? `<div class="hist-list">${list.map((h) => `<div class="hist-row"><div><b>${esc(fmt(h.at))}</b><span class="muted">${esc(h.by || 'שמירה אוטומטית')} · ${h.size > 1048576 ? (h.size / 1048576).toFixed(1) + 'MB' : Math.max(1, Math.round(h.size / 1024)) + 'KB'}</span><em data-info="${esc(h.name)}"></em></div>
          <div class="hist-act"><button class="btn btn-ghost" data-peek="${esc(h.name)}">פרטים</button><button class="btn btn-ghost" data-restore="${esc(h.name)}">${icon('undo', 15)}<span>שחזור</span></button></div></div>`).join('')}</div>` : '<p class="muted">עדיין אין נקודות שחזור. הראשונה תיווצר אוטומטית אחרי השינוי הבא, או בכפתור למטה.</p>'}`;
      body.querySelectorAll('[data-peek]').forEach((b) => (b.onclick = async () => {
        const snap = await Store.readSnapshot(b.dataset.peek);
        const live = (l) => (l || []).filter((r) => !r.deleted).length;
        const info = body.querySelector(`[data-info="${CSS.escape(b.dataset.peek)}"]`);
        info.textContent = `הזמנות: ${live(snap.datasets.orders && snap.datasets.orders.rows)} · BOM: ${live(snap.datasets.bom && snap.datasets.bom.rows)} · לשוניות: ${live(snap.projects)}`;
      }));
      body.querySelectorAll('[data-restore]').forEach((b) => (b.onclick = async () => {
        const h = list.find((x) => x.name === b.dataset.restore);
        if (!(await UI.confirm('שחזור לנקודה קודמת', `כל הנתונים יחזרו למצב של ${fmt(h.at)}. המצב הנוכחי יישמר קודם כנקודת שחזור, כך שאפשר לבטל.`, 'שחזור', true))) return;
        const pr = UI.busy ? UI.busy('משחזר…') : null;
        try { await Store.restoreSnapshot(h.name); UI.toast('הנתונים שוחזרו', 'ok'); m && m.close && m.close(); renderTabs(); go('main'); }
        catch (e) { UI.toast('השחזור נכשל: ' + e.message, 'error'); }
        finally { pr && pr(); }
      }));
    }
    draw();
  }
  async function serverLinkDialog() {
    const info = await Store.serverInfo();
    const urls = info && info.urls && info.urls.length ? info.urls : [location.origin + location.pathname];
    UI.modal({
      title: 'חיבור מכשירים נוספים',
      body: `<p class="muted">כל מכשיר שמחובר לאותה רשת (וויפי) יכול להיכנס דרך אחת הכתובות האלה בדפדפן. כל הנתונים נשמרים רק בתיקייה במחשב השרת${info && info.folder ? `:<br><bdi dir="ltr">${esc(info.folder)}</bdi>` : ''}.</p>
        ${urls.map((u) => `<label class="field"><input type="text" readonly value="${esc(u)}" dir="ltr" onclick="this.select()"></label>`).join('')}
        <p class="muted sm-note">המחשב שבו רץ השרת צריך להישאר דלוק, וחלון השרת פתוח.</p>`,
      actions: [{ label: 'סגירה', primary: true }],
    });
  }
  function shareLink() {
    const c = Store.cfg;
    const payload = btoa(unescape(encodeURIComponent(JSON.stringify({ owner: c.owner, repo: c.repo, branch: c.branch, path: c.path, token: c.token }))));
    const link = location.origin + location.pathname + '#connect=' + encodeURIComponent(payload);
    UI.modal({
      title: 'חיבור מכשיר נוסף',
      body: `<p class="muted">פתיחת הקישור במכשיר אחר מחברת אותו לאותו מאגר נתונים. הקישור כולל את טוקן הגישה — שלח אותו רק לעורכים מורשים ובערוץ פרטי.</p>
        <label class="field"><span>קישור</span><input type="text" readonly value="${esc(link)}" dir="ltr"></label>`,
      actions: [{ label: 'סגירה' }, { label: 'העתקת הקישור', primary: true, icon: 'copy', action: async () => { await navigator.clipboard.writeText(link); UI.toast('הקישור הועתק', 'ok'); } }],
    });
  }


  /* ================= סנכרון ================= */
  function updateSync() {
    const el = $('#syncPill'); if (!el) return;
    const s = Store.status;
    const map = { synced: ['cloud', 'מסונכרן'], saving: ['refresh', 'שומר…'], offline: ['cloudOff', 'לא מקוון'], error: ['alert', 'שגיאת סנכרון'], local: ['check', 'נשמר'], idle: ['cloud', ''] };
    const [ic, txt] = map[s.status] || map.idle;
    el.className = 'sync-pill s-' + s.status;
    document.body.classList.toggle('syncing', s.status === 'saving');
    el.innerHTML = icon(ic, 15) + `<span>${txt}</span>`;
    el.title = s.message + (s.lastSync ? ` · עדכון אחרון ${new Date(s.lastSync).toLocaleTimeString('he-IL')}` : '');
  }
  let lastErr = '';
  Store.on((type, d) => {
    if (type === 'status') { updateSync(); if (d.status === 'error' && d.message !== lastErr) { lastErr = d.message; UI.toast(d.message, 'error', 6000); } if (d.status === 'synced') lastErr = ''; }
    if (type === 'remote') onRemote();
  });
  function onRemote() {
    if (!$('#main')) return;
    if (!Store.currentUser()) return;
    D.syncProjects();
    renderTabs();
    if (!FIXED.includes(S.route.tab) && !currentProject()) return go('home');
    if (S.grid && isGridView()) { S.grid.refresh(true, true); renderQuick(); if (S.route.sub === 'bom' || S.route.sub === 'bomtable') renderBomSummary(); }
    else renderMain(false);
  }

  /* ================= אזור ראשי ================= */
  function renderMain(anim = true) {
    const main = $('#main'); if (!main) return;
    if (S.grid) { S.grid.destroy(); S.grid = null; }
    main.classList.toggle('is-home', S.route.tab === 'home' && (Store.rows('orders').length > 0 || Store.rows('bom').length > 0));
    const p = currentProject();
    if (isSheetTab(S.route.tab)) { const sh = Store.sheets().find((x) => 'x:' + x.id === S.route.tab); if (sh) return renderSheetTab(main, sh, anim); }
    if (!FIXED.includes(S.route.tab) && !p) { S.route = { tab: 'home', sub: 'home' }; return renderMain(anim); }
    if (p && !Store.isUnlocked(p.id)) return renderLock(main, p);
    const SUBS = {
      home: [],
      main: [['orders', 'table', 'טבלת הזמנות'], ['odash', 'chart', 'דשבורד הזמנות']],
      bom: [['bomtable', 'table', 'טבלת BOM'], ['bdash', 'chart', 'דשבורד BOM']],
      recv: [['rship', 'calendar', 'פריסה ו-SHIP CODE'], ['rtable', 'table', "עריכת באצ'ים"], ['rscan', 'scan', 'זיהוי בקבלה'], ['rplan', 'calendar', 'פריסה חודשית ושנתית'], ['rdash', 'chart', 'דשבורד'], ['rbom', 'layers', 'BOM מול קבלות']],
      sup: [['stable', 'table', 'ספקים']],
    };
    const subs = p ? [['dashboard', 'chart', 'דשבורד משולב'], ['orders', 'table', 'הזמנות'], ['bom', 'layers', 'BOM'], ['recv', 'box', 'קבלת סחורה'], ['rbomp', 'layers', 'BOM מול קבלות']] : SUBS[S.route.tab];
    if (subs.length && !subs.some((x) => x[0] === S.route.sub)) S.route.sub = subs[0][0];
    if (!subs.length) S.route.sub = 'home';
    const TITLES = { home: 'דשבורד משולב', main: 'הזמנות', bom: 'BOM', recv: 'SHIP CODE SYSTEM', sup: 'ספקים' };
    main.innerHTML = `
      <div class="view-head">
        <div class="vh-title">${p ? `<i class="pdot lg" style="--pc:${p.color}"></i><h1>${esc(p.name)}</h1>` : `<h1>${TITLES[S.route.tab]}</h1>`}</div>
        ${subs.length ? `<div class="seg sub" role="tablist">${subs.map(([k, ic, l]) => `<button type="button" role="tab" data-sub="${k}" class="${S.route.sub === k ? 'on' : ''}">${icon(ic, 15)}<span>${l}</span></button>`).join('')}</div>` : ''}
      </div>
      <div class="view${anim ? ' enter' : ' static'}" id="view"></div>`;
    main.querySelectorAll('[data-sub]').forEach((b) => b.addEventListener('click', () => go(S.route.tab, b.dataset.sub)));
    const v = $('#view');
    const sub = S.route.sub;
    if (sub === 'orders') renderOrders(v, p);
    else if (sub === 'odash') renderOrdersDash(v);
    else if (sub === 'bomtable') renderBom(v, null);
    else if (sub === 'bom') renderBom(v, p);
    else if (sub === 'bdash') renderBomDash(v);
    else if (sub === 'dashboard') renderDashboard(v, p);
    else if (sub === 'rtable') renderReceipts(v, null);
    else if (sub === 'rscan') renderReceiptScan(v);
    else if (sub === 'rship') renderShipPlan(v);
    else if (sub === 'rplan') renderReceiptPlan(v);
    else if (sub === 'stable') renderSuppliers(v);
    else if (sub === 'recv') renderReceipts(v, p);
    else if (sub === 'rdash') renderReceiptsDash(v, null);
    else if (sub === 'rbom') renderReceiptsBom(v, null);
    else if (sub === 'rbomp') renderReceiptsBom(v, p);
    else renderHome(v);
    // ייצוא מעוצב לאקסל מכל דשבורד
    if (!isGridView()) {
      const vh = main.querySelector('.view-head');
      if (vh) { vh.insertAdjacentHTML('beforeend', `<button class="btn btn-soft dash-exp" id="dashExp" type="button">${icon('download', 16)}<span>ייצוא לאקסל</span></button>`); $('#dashExp').onclick = () => exportDashboard(sub, p); }
    }
    if (!isGridView()) setStatus('');
    countUp(v, anim);
  }
  const isGridView = () => isSheetTab(S.route.tab) || ['orders', 'bom', 'bomtable', 'rtable', 'recv', 'stable', 'rscan', 'rplan'].includes(S.route.sub);

  function renderLock(main, p) {
    main.innerHTML = `<div class="lock-screen"><form class="card form-card narrow" id="lockForm">
      <div class="lock-ic" style="--pc:${p.color}">${icon('lock', 26)}</div>
      <h1>${esc(p.name)}</h1><p class="muted">הלשונית מוגנת בסיסמה.</p>
      <label class="field"><span>סיסמת הלשונית</span><input type="password" name="pw" required autocomplete="off"></label>
      <div class="form-actions"><button class="btn btn-primary" type="submit">${icon('lock', 16)}<span>פתיחת הלשונית</span></button></div>
      <p class="form-msg err" role="alert"></p></form></div>`;
    const f = $('#lockForm');
    setTimeout(() => f.pw.focus(), 50);
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      if (D.norm(f.pw.value) === D.norm(D.TAB_PASSWORD)) { Store.unlock(p.id); renderTabs(); renderMain(); }
      else { $('.form-msg', f).textContent = 'הסיסמה שגויה.'; f.pw.select(); f.classList.remove('shake'); void f.offsetWidth; f.classList.add('shake'); }
    });
    setStatus('');
  }

  /* ================= טבלת הזמנות ================= */
  function renderOrders(v, p) {
    const m = D.mapping();
    const hasCols = Store.columns('orders').length > 0;
    v.innerHTML = `
      <div class="toolbar">
        <label class="search">${icon('search', 15)}<input type="search" id="q" placeholder="חיפוש בכל העמודות…" aria-label="חיפוש"></label>
        <div class="tb-group">
          <button class="btn btn-soft" id="addRow">${icon('plus', 16)}<span>שורה</span></button>
          <button class="btn btn-soft" id="imp">${icon('upload', 16)}<span>ייבוא אקסל</span></button>
          <button class="btn btn-soft" id="exp">${icon('download', 16)}<span>ייצוא</span></button>
          <button class="btn btn-soft" id="shipBtn" title="פיצול שורת ההזמנה המסומנת למשלוחים (קבלת סחורה)">${icon('box', 16)}<span>משלוחים</span></button>
        </div>
        <div class="tb-group">
          <button class="icon-btn" id="undo" title="ביטול (Ctrl+Z)" aria-label="ביטול">${icon('undo', 17)}</button>
          <button class="icon-btn" id="redo" title="חזרה (Ctrl+Y)" aria-label="חזרה">${icon('redo', 17)}</button>
        </div>
        ${moreButton()}
        <div class="more-tools" id="moreTools" ${S.moreOpen ? '' : 'hidden'}>
          <div class="tb-group mt-i" style="--i:0">
            <button class="icon-btn" id="bulk" title="הזנת ערך לכל המסומנים (Ctrl+Enter)" aria-label="הזנה מרובה">${icon('wand', 17)}</button>
            <button class="icon-btn" id="del" title="מחיקת שורות מסומנות" aria-label="מחיקת שורות">${icon('trash', 17)}</button>
            <button class="btn btn-ghost danger-ghost" id="clearTbl" title="מחיקת כל השורות בטבלה">${icon('trash', 16)}<span>מחיקת הטבלה</span></button>
          </div>
          ${viewControls(1)}
          <div class="tb-group mt-i" style="--i:3">
            <button class="btn btn-ghost" id="colsBtn">${icon('columns', 16)}<span>עמודות</span></button>
            <button class="btn btn-ghost" id="statusBtn">${icon('check', 16)}<span>סטטוסים</span></button>
            <button class="icon-btn" id="density" title="צפיפות שורות" aria-label="צפיפות">${icon('height', 17)}</button>
          </div>
        </div>
        <div class="chips" id="chips"></div>
      </div>
      <div class="quick" id="quick" role="toolbar" aria-label="סינון מהיר לפי מצב"></div>
      <div class="grid-area" id="gridArea"></div>`;
    const area = $('#gridArea');
    if (!hasCols) {
      area.innerHTML = `<div class="empty-state">${fanSvg(90)}<h2>מתחילים מקובץ האקסל</h2><p>ייבא את קובץ מעקב ההזמנות — בכפתור או בגרירת הקובץ לכאן. כותרות העמודות ייקלטו כמו שהן, המערכת תזהה לבד את עמודות הפרויקט, הסטטוס, המק"ט ותאריך האספקה, ותפתח לשונית לכל פרויקט.</p>
        <div class="form-actions center"><button class="btn btn-primary" id="imp2">${icon('upload', 16)}<span>ייבוא קובץ אקסל</span></button><button class="btn btn-ghost" id="blank">${icon('table', 16)}<span>טבלה ריקה</span></button></div></div>`;
      $('#imp2').onclick = () => importFlow('orders', p);
      $('#blank').onclick = () => { createDefaultColumns(); renderMain(); };
      $('#imp').onclick = () => importFlow('orders', p);
      ['addRow', 'exp', 'undo', 'redo', 'bulk', 'del', 'colsBtn', 'statusBtn', 'density'].forEach((id) => ($('#' + id).disabled = true));
      return;
    }
    const g = new Grid(area, {
      dataset: 'orders',
      label: p ? 'הזמנות ' + p.name : 'כל ההזמנות',
      rowHeight, wrap: () => S.wrap, onZoom: zoomChanged, cellFont: () => S.view, noFreeze: (c) => D.noFreeze(c), onSearch: () => renderChips(),
      filter: (row) => (!p || D.inProject(row, p)) && (!S.catFilter || catMatch(row, S.catFilter)),
      defaults: () => (p && m.project ? { [m.project]: p.name } : {}),
      colRole: (id) => D.roleOf(id),
      readOnly: (col, row) => !D.canEditCell(col, row),
      colLocked: (col) => !D.canEditCell(col, null),
      canAdd: () => D.can('add'), canDel: () => D.can('del'), canAdmin: () => D.can('admin'),
      decorate: decorateOrder(p),
      onStats: (s) => setStatus(statsText(s)),
      onChange: () => { afterOrdersChange(); renderQuick(); },
      onFilter: () => renderChips(),
      columnMenuExtra: (col) => [{ label: 'תפקיד העמודה…', icon: 'link', action: () => columnsDialog(col.id) }],
      emptyHtml: p
        ? `<div><b>אין עדיין הזמנות בפרויקט ${esc(p.name)}</b><p>${m.project ? `שורות שבעמודת "${esc(colName(m.project))}" כתוב בהן "${esc(p.name)}" יופיעו כאן אוטומטית. אפשר גם להוסיף שורה חדשה.` : 'עוד לא הוגדרה עמודת פרויקט. פתח "עמודות" וסמן איזו עמודה מציינת את הפרויקט.'}</p></div>`
        : '<div><b>אין הזמנות</b><p>הוסף שורה או ייבא קובץ אקסל.</p></div>',
    });
    applyCaps({ addRow: 'add', imp: 'import', del: 'del', clearTbl: 'admin', colsBtn: 'admin', statusBtn: 'admin', shipBtn: 'receive' });
    $('#shipBtn').onclick = () => { const r = g.view[g.active ? g.active.r : -1]; shipmentDialog(r || null, p); };
    $('#clearTbl').onclick = () => clearTableDialog('orders', p);
    S.quickProject = p;
    renderQuick();
    S.grid = g;
    bindViewControls(g);
    $('#q').addEventListener('input', debounce((e) => g.setSearch(e.target.value), 180));
    $('#addRow').onclick = () => { g.appendRows(1); g.focus(); };
    $('#imp').onclick = () => importFlow('orders', p);
    $('#exp').onclick = () => exportGrid(g, p ? p.name : 'כל ההזמנות');
    $('#undo').onclick = () => g.undo();
    $('#redo').onclick = () => g.redo();
    $('#bulk').onclick = () => g.bulkValueDialog();
    $('#del').onclick = () => g.deleteSelectedRows();
    $('#colsBtn').onclick = () => columnsDialog();
    $('#statusBtn').onclick = () => statusDialog();
    $('#density').onclick = (e) => densityMenu(e.currentTarget);
    renderChips();
    g.focus();
  }
  function decorateOrder(p) {
    return (row, col, v, txt) => {
      const m = D.mapping();
      if (col.id === m.status) { const c = D.cat(row); return { cls: 'has-chip', html: txt ? `<span class="chip c-${c}">${esc(txt)}</span>` : (c === 'delayed' ? `<span class="chip c-delayed">באיחור</span>` : '') }; }
      if ((col.id === m.due || /delivery\s*date/i.test(col.name)) && D.isSpecialDate(v)) return { cls: 'd-special' };
      if (col.id === m.due && D.isOverdue(row)) return { cls: 'overdue' };
      if (col.id === m.qtySupplied) { const st = D.supplyState(row); return { cls: st ? 'qs qs-' + st : '', html: txt === '' ? '0' : null }; }
      if (!p && col.id === m.project && txt) { const pc = D.projectColor(txt); if (pc) return { html: `<span class="ptag" style="--pc:${pc}"><i class="pdot"></i>${esc(txt)}</span>` }; }
      return null;
    };
  }
  const colName = (id) => (Store.columns('orders').find((c) => c.id === id) || {}).name || '';
  function catMatch(row, f) {
    const c = D.cat(row);
    if (f === 'notDone') return c === 'open' || c === 'delayed';
    if (f === 'new') { const m = D.mapping(); const since = Store.now() - S.newDays * 864e5; return m.orderDate && row.c[m.orderDate] ? String(row.c[m.orderDate]) >= new Date(since).toISOString().slice(0, 10) : !row.imp && (row.createdAt || 0) >= since; }
    if (f === 'all') return true;
    return c === f;
  }
  const CF_LABEL = { notDone: 'פתוחות', supplied: 'סופקו', closed: 'סגורות', delayed: 'בעיכוב / דורש טיפול', new: 'חדשות', open: 'פתוחות בזמן', all: 'הכול' };
  /** סרגל סינון מהיר לפי מצב ההזמנה, עם ספירה חיה */
  function renderQuick() {
    const el = $('#quick'); if (!el) return;
    const p = S.quickProject;
    const rows = p ? D.projectRows(p) : Store.rows('orders');
    const s = D.stats(rows, S.newDays);
    const items = [[null, 'הכול', s.total, ''], ['notDone', 'פתוחות', s.notDone, 'open'], ['delayed', 'בעיכוב', s.delayed, 'delayed'], ['supplied', 'סופקו', s.supplied, 'supplied'], ['closed', 'סגורות', s.closed, 'closed'], ['new', `חדשות (${S.newDays} ימים)`, s.newer, '']];
    el.innerHTML = items.map(([k, l, n, c]) => `<button type="button" class="qf${(S.catFilter || null) === k ? ' on' : ''}" data-q="${k || ''}">${c ? `<i class="sw c-${c}"></i>` : ''}<span>${l}</span><b>${fmtN(n)}</b></button>`).join('');
    el.querySelectorAll('[data-q]').forEach((b) => (b.onclick = () => { S.catFilter = b.dataset.q || null; S.grid && S.grid.refresh(); renderChips(); renderQuick(); }));
  }
  function renderChips() {
    const el = $('#chips'); if (!el || !S.grid) return;
    const g = S.grid; let h = '';
    if (S.catFilter) h += `<button class="fchip" data-cf>${esc(CF_LABEL[S.catFilter])} ${icon('x', 12)}</button>`;
    for (const [cid, q] of Object.entries(g.colSearch || {})) { const c = g.allCols.find((x) => x.id === cid); if (c) h += `<button class="fchip" data-cs="${cid}">${icon('search', 12)} ${esc(c.name)}: ${esc(q)} ${icon('x', 12)}</button>`; }
    for (const cid of Object.keys(g.filters)) { const c = g.allCols.find((x) => x.id === cid); if (c) h += `<button class="fchip" data-f="${cid}">${icon('filter', 12)} ${esc(c.name)} ${icon('x', 12)}</button>`; }
    if (g.sort) { const c = g.allCols.find((x) => x.id === g.sort.colId); if (c) h += `<button class="fchip" data-s>${icon(g.sort.dir > 0 ? 'sortAsc' : 'sortDesc', 12)} ${esc(c.name)} ${icon('x', 12)}</button>`; }
    el.innerHTML = h;
    el.querySelectorAll('[data-cf]').forEach((b) => (b.onclick = () => { S.catFilter = null; g.refresh(); renderChips(); renderQuick(); }));
    el.querySelectorAll('[data-cs]').forEach((b) => (b.onclick = () => { delete g.colSearch[b.dataset.cs]; g.refresh(); renderChips(); }));
    el.querySelectorAll('[data-f]').forEach((b) => (b.onclick = () => { delete g.filters[b.dataset.f]; g.refresh(); renderChips(); }));
    el.querySelectorAll('[data-s]').forEach((b) => (b.onclick = () => { g.setSort(null, 0); renderChips(); }));
  }
  function densityMenu(btn) {
    const r = btn.getBoundingClientRect();
    const set = (k) => { S.density = k; localStorage.setItem('pt.density', k); S.grid && S.grid.refresh(true); };
    UI.menu(r.right, r.bottom + 6, [
      { title: 'גובה שורות ברירת מחדל' },
      { label: 'צפוף', icon: S.density === 'compact' ? 'check' : null, action: () => set('compact') },
      { label: 'רגיל', icon: S.density === 'normal' ? 'check' : null, action: () => set('normal') },
      { label: 'מרווח', icon: S.density === 'comfy' ? 'check' : null, action: () => set('comfy') },
      { sep: true },
      { label: 'גובה לשורות המסומנות…', icon: 'height', action: () => S.grid && S.grid.rowHeightDialog() },
      { label: 'איפוס גובה לשורות המסומנות', icon: 'refresh', action: () => S.grid && S.grid.setRowHeight(0) },
    ]);
  }
  function statsText(s) {
    let t = `<span>${fmtN(s.total)} שורות</span>`;
    if (s.cells > 1) {
      t += `<span>נבחרו ${fmtN(s.cells)} תאים · ${fmtN(s.rows)} שורות</span><span>ספירה ${fmtN(s.count)}</span>`;
      if (s.nums) t += `<span>סכום ${fmtN(s.sum)}</span><span>ממוצע ${fmtN(s.avg)}</span>`;
    }
    return t;
  }
  function setStatus(html) {
    const el = $('#statusbar'); if (!el) return;
    el.innerHTML = `<div class="sb-l">${html}</div><div class="sb-r"><span class="kbd-hint">Ctrl+Enter מחיל ערך על כל המסומנים · Ctrl+D מילוי למטה · גרירת ידית המילוי מעתיקה</span></div>`;
  }
  function createDefaultColumns() {
    const t = Store.now();
    const defs = [['מס׳ הזמנה', 'text', 120], ['פרויקט', 'text', 130], ['מק"ט', 'text', 140], ['תיאור', 'text', 220], ['ספק', 'text', 150], ['כמות', 'number', 80], ['כמות שסופקה', 'number', 110], ['תאריך הזמנה', 'date', 110], ['תאריך אספקה', 'date', 110], ['סטטוס', 'text', 130], ['הערות', 'text', 220]];
    const cols = defs.map(([name, type, width], i) => ({ id: 'c' + Store.uid(), name, type, width, order: i, updatedAt: t }));
    Store.db.datasets.orders.columns.push(...cols);
    Store.db.settings.mapping = D.autoMap(cols);
    Store.db.settings.updatedAt = t;
    Store.commit();
  }

  /* ================= הגדרות עמודות ================= */
  function columnsDialog(focusId, ds = 'orders') {
    const cols = Store.columns(ds);
    const m = ds === 'bom' ? D.bomMapping() : D.mapping();
    const ROLES = ds === 'bom' ? D.BOM_ROLES : D.ROLES;
    const noRoles = ds === 'receipts';
    const roleSel = (cid) => noRoles ? '<span class="muted">—</span>' : `<select data-role="${cid}"><option value="">—</option>${ROLES.map((r) => `<option value="${r.key}" ${m[r.key] === cid ? 'selected' : ''}>${r.label}</option>`).join('')}</select>`;
    const body = document.createElement('div');
    body.innerHTML = `<p class="muted">שם, סוג ותפקיד לכל עמודה. התפקיד אומר למערכת איפה למצוא את הפרויקט, הסטטוס, המק"ט ותאריך האספקה — עליהם נשענים השיוך ללשוניות, הדשבורד וה-BOM.</p>
      <div class="col-row col-hdr"><span>מוצגת</span><span>שם</span><span>סוג</span><span>תפקיד</span><span>סדר</span></div>
      <div class="cols-list">${cols.map((c) => `
        <div class="col-row ${c.id === focusId ? 'focus' : ''}" data-id="${c.id}">
          <label class="vis" title="הצגה/הסתרה"><input type="checkbox" ${c.hidden ? '' : 'checked'} data-vis></label>
          <input type="text" value="${esc(c.name)}" data-name aria-label="שם עמודה">
          <select data-type><option value="text" ${c.type === 'text' ? 'selected' : ''}>טקסט</option><option value="number" ${c.type === 'number' ? 'selected' : ''}>מספר</option><option value="date" ${c.type === 'date' ? 'selected' : ''}>תאריך</option><option value="check" ${c.type === 'check' ? 'selected' : ''}>תיבת סימון</option></select>
          ${roleSel(c.id)}
          <span class="mv"><button type="button" class="icon-btn sm" data-up aria-label="למעלה">${icon('sortAsc', 14)}</button><button type="button" class="icon-btn sm" data-down aria-label="למטה">${icon('sortDesc', 14)}</button></span>
        </div>`).join('')}</div>
      <button type="button" class="btn btn-soft" data-addcol>${icon('plus', 15)}<span>עמודה חדשה</span></button>`;
    const list = $('.cols-list', body);
    list.addEventListener('click', (e) => {
      const row = e.target.closest('.col-row'); if (!row) return;
      if (e.target.closest('[data-up]') && row.previousElementSibling) list.insertBefore(row, row.previousElementSibling);
      if (e.target.closest('[data-down]') && row.nextElementSibling) list.insertBefore(row.nextElementSibling, row);
    });
    list.addEventListener('change', (e) => {
      const sel = e.target.closest('[data-role]'); if (!sel || !sel.value) return;
      list.querySelectorAll('[data-role]').forEach((o) => { if (o !== sel && o.value === sel.value) o.value = ''; });
    });
    $('[data-addcol]', body).onclick = () => {
      const id = 'c' + Store.uid();
      list.insertAdjacentHTML('beforeend', `<div class="col-row new" data-id="${id}"><label class="vis"><input type="checkbox" checked data-vis></label><input type="text" value="עמודה חדשה" data-name><select data-type><option value="text">טקסט</option><option value="number">מספר</option><option value="date">תאריך</option></select>${roleSel(id)}<span class="mv"></span></div>`);
      list.lastElementChild.querySelector('[data-name]').select();
    };
    UI.modal({
      title: ds === 'bom' ? 'עמודות טבלת ה-BOM' : 'עמודות טבלת ההזמנות', body, wide: true,
      actions: [{ label: 'ביטול' }, { label: 'שמירה', primary: true, icon: 'check', action: () => {
        const rows = [...list.querySelectorAll('.col-row')];
        const mapping = {};
        rows.forEach((el, i) => {
          const id = el.dataset.id;
          let c = Store.db.datasets[ds].columns.find((x) => x.id === id);
          if (!c) { c = { id, width: 140 }; Store.db.datasets[ds].columns.push(c); }
          const name = $('[data-name]', el).value.trim() || 'עמודה';
          const type = $('[data-type]', el).value;
          const hidden = !$('[data-vis]', el).checked;
          if (c.name !== name || c.type !== type || !!c.hidden !== hidden || c.order !== i) { Object.assign(c, { name, type, hidden, order: i }); Store.touch(c); }
          const rs = $('[data-role]', el); const role = rs ? rs.value : ''; if (role) mapping[role] = id;
        });
        if (ds === 'bom') Store.db.settings.bomMapping = mapping; else if (ds === 'orders') Store.db.settings.mapping = mapping;
        Store.db.settings.updatedAt = Store.now();
        Store.commit(); D.syncProjects(); renderTabs(); renderMain();
      } }],
    });
    if (focusId) setTimeout(() => { const f = body.querySelector('.col-row.focus [data-role]'); f && f.focus(); }, 80);
  }

  function statusDialog() {
    const m = D.mapping();
    if (!m.status) return UI.toast('קודם צריך לסמן איזו עמודה היא "סטטוס" בהגדרות העמודות.', 'info', 5000);
    const counts = new Map();
    for (const r of Store.rows('orders')) { const v = String(r.c[m.status] ?? '').trim(); counts.set(v, (counts.get(v) || 0) + 1); }
    const map = Store.db.settings.statusMap || {};
    const body = document.createElement('div');
    body.innerHTML = `<p class="muted">לכל ערך בעמודת הסטטוס — לאיזו קבוצה הוא שייך בדשבורד. הזמנה פתוחה שתאריך האספקה שלה עבר נספרת אוטומטית כ"בעיכוב".</p>
      <div class="status-list">${[...counts.entries()].sort((a, b) => b[1] - a[1]).map(([v, n]) => {
        const cur = map[D.norm(v)] || D.autoCat(v);
        return `<div class="st-row"><span class="st-val">${v ? esc(v) : '<i class="muted">(ריק)</i>'}</span><em>${n}</em>
          <select data-v="${esc(D.norm(v))}">${Object.entries(D.CATS).map(([k, c]) => `<option value="${k}" ${cur === k ? 'selected' : ''}>${c.label}</option>`).join('')}</select>
          <span class="chip c-${cur}" data-prev>${D.CATS[cur].label}</span></div>`;
      }).join('')}</div>`;
    body.addEventListener('change', (e) => { const s = e.target.closest('select'); if (!s) return; const pv = s.parentElement.querySelector('[data-prev]'); pv.className = 'chip c-' + s.value; pv.textContent = D.CATS[s.value].label; });
    UI.modal({
      title: 'מיפוי סטטוסים', body, wide: true,
      actions: [{ label: 'ביטול' }, { label: 'שמירה', primary: true, icon: 'check', action: () => {
        const out = {};
        body.querySelectorAll('select[data-v]').forEach((s) => { if (s.value !== D.autoCat(s.dataset.v)) out[s.dataset.v] = s.value; });
        Store.db.settings.statusMap = out; Store.db.settings.updatedAt = Store.now(); Store.commit();
        S.grid && S.grid.refresh(true);
      } }],
    });
  }

  /* ================= ייבוא ================= */
  const EXCEL_ACCEPT = '.xlsx,.xlsm,.xls,.xlsb,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,application/vnd.ms-excel.sheet.macroEnabled.12,text/csv';
  function pickFile(accept, cb) {
    // השדה חייב להיות בתוך הדף — בחלק מהדפדפנים (במיוחד באייפון) אחרת הבחירה לא נקלטת
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept;
    i.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none';
    document.body.appendChild(i);
    i.addEventListener('change', () => { const f = i.files && i.files[0]; i.remove(); if (f) cb(f); });
    i.click();
  }
  function importFlow(ds, p) { pickFile(EXCEL_ACCEPT, (file) => importFile(ds, p, file)); }
  async function importFile(ds, p, file) {
    if (/\.json$/i.test(file.name)) return UI.toast('זה קובץ גיבוי. לשחזור גיבוי השתמש בתפריט המשתמש.', 'info', 5000);
    const prog = UI.progress('קורא את ' + file.name);
    let sheets;
    try { sheets = await XlsxLite.readFile(file, (f, st, d) => prog.set(f * 0.98, st, d)); }
    catch (e) { prog.fail(); console.error(e); return UI.toast((e.message || 'לא הצלחתי לקרוא את הקובץ.') + ` (${file.name}, ${(file.size / 1048576).toFixed(1)}MB)`, 'error', 12000); }
    sheets = sheets.filter((s) => s.rows.some((r) => r && r.some((v) => v !== '' && v != null)));
    if (!sheets.length) { prog.fail(); return UI.toast('לא נמצאו נתונים בקובץ.', 'error'); }
    const total = sheets.reduce((a, s) => a + s.rows.length, 0);
    await prog.done(`הקובץ נקרא · ${fmtN(total)} שורות`);
    importDialog(ds, p, file.name, sheets);
  }
  /**
   * כותרות הגיליון: תא כותרת ריק מקבל שם "עמודה N", והאורך מכסה גם עמודות שיש בהן נתונים בלי כותרת.
   * (Array.from ולא map — כדי שתאים ריקים לא ייצרו "חורים" במערך)
   */
  function headersOf(sh, hr) {
    const head = sh.rows[hr] || []; const above = hr > 0 ? sh.rows[hr - 1] || [] : [];
    let width = head.length;
    for (let r = hr + 1; r < sh.rows.length; r++) { const row = sh.rows[r]; if (row && row.length > width) { for (let k = row.length - 1; k >= width; k--) if (row[k] !== '' && row[k] != null) { width = k + 1; break; } } }
    const out = Array.from({ length: width }, (_, i) => String(head[i] ?? '').replace(/\s+/g, ' ').trim() || `עמודה ${i + 1}`);
    // כותרות כפולות: קודם מנסים להוסיף את כותרת הקבוצה מהשורה שמעל, ואם עדיין כפול — מספור. כך אף עמודה לא נדרסת
    const count = new Map(); out.forEach((h) => count.set(D.norm(h), (count.get(D.norm(h)) || 0) + 1));
    const seen = new Map();
    return out.map((h, i) => {
      let name = h;
      if (count.get(D.norm(h)) > 1) { const g = String(above[i] ?? '').trim(); if (g && D.norm(g) !== D.norm(h)) name = `${g} - ${h}`; }
      const k = D.norm(name); const n = (seen.get(k) || 0) + 1; seen.set(k, n);
      return n > 1 ? `${name} (${n})` : name;
    });
  }
  /** איחוד כל הגיליונות לטבלה אחת: כל גיליון עם שורת הכותרות שלו, עמודות לפי שם, ועמודת "גיליון" */
  function combineSheets(sheets) {
    const names = []; const idx = new Map(); const out = [];
    const colOf = (h) => { const k = D.norm(h); if (!idx.has(k)) { idx.set(k, names.length); names.push(h); } return idx.get(k); };
    const gcol = colOf('גיליון');
    for (const sh of sheets) {
      const hr = detectHeader(sh.rows); const hs = headersOf(sh, hr); const map = hs.map(colOf);
      for (const r of sh.rows.slice(hr + 1)) { if (!r || !r.some((v) => v !== '' && v != null)) continue; const row = []; row[gcol] = sh.name; r.forEach((v, i) => { if (map[i] != null) row[map[i]] = v; }); out.push(row); }
    }
    const rows = [names, ...out.map((r) => Array.from({ length: names.length }, (_, i) => r[i] ?? ''))];
    return { name: 'כל הגיליונות יחד', rows, combined: true };
  }
  /**
   * שורת הכותרות: השורה הראשונה (מתוך 20) שכל התאים בה טקסט, בלי כפילויות,
   * ומכסה לפחות 60% מרוחב הטבלה. כך שורת כותרת עליונה (כמו שם הדוח) לא נבחרת בטעות,
   * וגם שורת נתונים עם הרבה טקסט לא "גונבת" את מקום הכותרות.
   */
  function detectHeader(rows) {
    const N = Math.min(rows.length, 20);
    let width = 0;
    for (let i = 0; i < Math.min(rows.length, 60); i++) width = Math.max(width, (rows[i] || []).filter((v) => v !== '' && v != null).length);
    for (let i = 0; i < N; i++) {
      const vals = (rows[i] || []).filter((v) => v !== '' && v != null);
      if (vals.length < Math.max(2, Math.ceil(width * 0.6))) continue;
      const textN = vals.filter((v) => typeof v === 'string' && !/^\d{4}-\d{2}-\d{2}$/.test(v) && isNaN(+v)).length;
      const uniqueN = new Set(vals.map((v) => D.norm(v))).size;
      // כמעט כולן טקסט, וכמעט בלי כפילויות (כותרת כפולה או מספרית אחת לא פוסלת את השורה)
      if (textN >= vals.length * 0.9 && uniqueN >= vals.length * 0.8) return i;
    }
    let best = 0, bestN = -1;
    for (let i = 0; i < N; i++) { const n = (rows[i] || []).filter((v) => typeof v === 'string' && v.trim()).length; if (n > bestN) { bestN = n; best = i; } }
    return best;
  }

  function importDialog(ds, p, fname, sheets) {
    const isBom = ds === 'bom';
    // ברירת מחדל: הגיליון עם הכי הרבה נתונים
    // ברירת מחדל: גיליון הנתונים האמיתי — זה שבשורת הכותרות שלו יש הכי הרבה עמודות מוכרות (הזמנה, מק"ט, כמות, ספק…)
    // ושיש בו הכי הרבה שורות מלאות; לא גיליון סיכום/דשבורד
    const ROLES_FOR = isBom ? D.BOM_ROLES : D.ROLES;
    const scoreOf = (sh) => {
      const hr = detectHeader(sh.rows); const hs = headersOf(sh, hr);
      const hits = ROLES_FOR.filter((r) => hs.some((h) => r.re.test(h))).length;
      let n = 0; for (let i = hr + 1; i < sh.rows.length; i++) { const r = sh.rows[i]; if (r && r.some((v) => v !== '' && v != null)) n++; }
      sh._hits = hits; sh._n = n;
      return (hits >= 3 ? 1e7 : 0) + hits * 1e5 + n;
    };
    sheets.forEach((sh) => (sh._score = scoreOf(sh)));
    if (sheets.length > 1) sheets = [...sheets, combineSheets(sheets)];
    let si = sheets.reduce((bi, sh, i) => (!sh.combined && sh._score > sheets[bi]._score ? i : bi), 0);
    const body = document.createElement('div');
    body.className = 'import-dlg';
    const existing = Store.rows('orders').length;
    const draw = () => {
      const sh = sheets[si];
      const hr = +($('[data-hr]', body)?.value ?? detectHeader(sh.rows));
      const headers = headersOf(sh, hr);
      const data = sh.rows.slice(hr + 1).filter((r) => r && r.some((v) => v !== '' && v != null));
      const prev = data.slice(0, 5);
      const cols = Store.columns('orders');
      const known = new Set(cols.map((c) => D.norm(c.name)));
      const newHeaders = headers.filter((h) => !known.has(D.norm(h)));
      const bomGuess = D.autoMap(headers.map((h, i) => ({ id: String(i), name: h })), D.BOM_ROLES);
      body.innerHTML = `
        <div class="imp-file">${icon('table', 18)}<b>${esc(fname)}</b><span class="muted">${fmtN(data.length)} שורות נתונים · ${fmtN(headers.length)} עמודות</span></div>
        ${sh.noCache ? `<p class="note warn">${icon('alert', 14)} ב-${fmtN(sh.noCache)} תאים יש נוסחה בלי ערך שמור, ולכן הם ייכנסו ריקים. פתח את הקובץ באקסל, שמור אותו פעם אחת (כדי שהערכים יחושבו) וייבא שוב.</p>` : ''}
        <div class="grid3">
          <label class="field"><span>גיליון</span><select data-sheet>${sheets.map((s, i) => `<option value="${i}" ${i === si ? 'selected' : ''}>${esc(s.name)}${s._n != null ? ` (${fmtN(s._n)} שורות)` : ''}</option>`).join('')}</select></label>
          <label class="field"><span>שורת הכותרות</span><select data-hr>${sh.rows.slice(0, 20).map((r, i) => `<option value="${i}" ${i === hr ? 'selected' : ''}>שורה ${i + 1}: ${esc((r || []).filter((v) => v !== '' && v != null).slice(0, 3).join(' | ').slice(0, 50))}</option>`).join('')}</select></label>
          ${isBom ? '' : `<label class="field"><span>אופן הייבוא</span><select data-mode>
            <option value="replace">${existing ? 'החלפה מלאה — הטבלה זהה לקובץ, שורה לשורה' : 'ייבוא — שורה לשורה כמו בקובץ'}</option>
            ${existing ? '<option value="upsert">עדכון שורות קיימות לפי מפתח + הוספת חדשות</option><option value="append">הוספת כל השורות כחדשות</option>' : ''}</select></label>`}
        </div>
        ${!isBom && existing ? `<label class="field" data-keywrap><span>עמודת מפתח לזיהוי שורה קיימת (למשל מס׳ הזמנה + שורה)</span><select data-key multiple size="3">${headers.map((h, i) => `<option value="${i}" ${D.ROLES.find((r) => r.key === 'order').re.test(h) || (D.ROLES.find((r) => r.key === 'part').re.test(h)) ? 'selected' : ''}>${esc(h)}</option>`).join('')}</select><small class="muted">אפשר לבחור כמה עמודות עם Ctrl. שורה שהמפתח שלה קיים תתעדכן, אחרת תתווסף.</small></label>` : ''}
        ${isBom ? `<p class="muted sm-note">התאם את עמודות הקובץ לשדות ה-BOM. שאר העמודות בקובץ ייכנסו כעמודות נוספות בטבלה.</p>
          <div class="grid5">${D.BOM_ROLES.map((r) => `<label class="field"><span>${r.label}</span><select data-bom="${r.key}"><option value="">—</option>${headers.map((h, i) => `<option value="${i}" ${bomGuess[r.key] === String(i) ? 'selected' : ''}>${esc(h)}</option>`).join('')}</select></label>`).join('')}</div>
          <div class="grid2">
            <label class="field"><span>פרויקט לשורות שאין להן פרויקט בקובץ</span><input data-fallback list="projList" value="${esc(p ? p.name : '')}" placeholder="למשל PW1100"><datalist id="projList">${Store.projects().map((x) => `<option value="${esc(x.name)}">`).join('')}</datalist></label>
            <label class="field"><span>אופן הייבוא</span><select data-bommode>
              <option value="replaceProjects">החלפת ה-BOM של הפרויקטים שבקובץ</option>
              <option value="append">הוספה ל-BOM הקיים</option>
              <option value="replaceAll">החלפת כל ה-BOM</option></select></label>
          </div>` : ''}
        ${!isBom && newHeaders.length && cols.length ? `<p class="note">${icon('plus', 14)} עמודות חדשות שיתווספו לטבלה: ${newHeaders.map(esc).join(', ')}</p>` : ''}
        <div class="preview"><table><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${prev.map((r) => `<tr>${headers.map((_, i) => `<td>${esc(r[i] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
      $('[data-sheet]', body).onchange = (e) => { si = +e.target.value; body.innerHTML = ''; draw(); };
      $('[data-hr]', body).onchange = () => draw();
      const ms = $('[data-mode]', body); const kw = $('[data-keywrap]', body);
      if (ms && kw) { const t = () => (kw.hidden = ms.value !== 'upsert'); ms.onchange = t; t(); }
    };
    draw();
    UI.modal({
      title: isBom ? `ייבוא BOM${p ? ' · ' + p.name : ''}` : 'ייבוא טבלת הזמנות', body, wide: true,
      actions: [{ label: 'ביטול' }, { label: 'ייבוא', primary: true, icon: 'upload', action: async () => {
        const sh = sheets[si]; const hr = +$('[data-hr]', body).value;
        const headers = headersOf(sh, hr);
        const data = sh.rows.slice(hr + 1).filter((r) => r && r.some((v) => v !== '' && v != null));
        if (isBom) {
          const map = {}; body.querySelectorAll('[data-bom]').forEach((s) => (map[s.dataset.bom] = s.value));
          if (map.assembly === '' || map.part === '') throw new Error('צריך לבחור לפחות את עמודות המכלול והמק"ט.');
          const mode = $('[data-bommode]', body).value; const fb = $('[data-fallback]', body).value.trim();
          if (map.project === '' && !fb) throw new Error('אין בקובץ עמודת פרויקט — כתוב לאיזה פרויקט שייך ה-BOM.');
          setTimeout(() => importBom(headers, data, map, mode, fb).catch((e) => UI.toast(e.message, 'error', 6000)), 0);
        } else {
          const mode = $('[data-mode]', body).value;
          const keys = [...($('[data-key]', body)?.selectedOptions || [])].map((o) => +o.value);
          if (mode === 'upsert' && !keys.length) throw new Error('בחר לפחות עמודת מפתח אחת.');
          const rawCount = Math.max(0, sh.rows.length - hr - 1);
          setTimeout(() => importOrders(headers, data, mode, keys, p, rawCount).catch((e) => UI.toast(e.message, 'error', 6000)), 0);
        }
      } }],
    });
  }
  const NUM_HDR = /כמות|מחיר|סכום|עלות|qty|quantity|price|amount|total|cost|\$|usd|ערך|value/i;
  function guessType(name, values) {
    const vals = values.filter((v) => v !== '' && v != null).slice(0, 200);
    if (!vals.length) return 'text';
    const dates = vals.filter((v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)).length;
    if (dates / vals.length >= 0.4) return 'date'; // עמודת תאריכים גם כשחלק מהתאים טקסט ("ללא מעקב")
    if (NUM_HDR.test(name) && vals.filter((v) => typeof v === 'number').length / vals.length >= 0.7) return 'number';
    return 'text';
  }
  function guessWidth(name, values) {
    let w = [...String(name)].reduce((a, ch) => a + (/[A-Z]/.test(ch) ? 10.5 : 8), 0) + 50;
    values.slice(0, 200).forEach((v) => { w = Math.max(w, String(v ?? '').length * 7.4 + 24); });
    return Math.round(Math.max(80, Math.min(300, w)));
  }
  async function importOrders(headers, data, mode, keyIdx, p, rawCount = data.length) {
    const prog = UI.progress(`מייבא ${fmtN(data.length)} שורות`);
    try { await importOrdersRun(headers, data, mode, keyIdx, p, prog, rawCount); }
    catch (e) { prog.fail(); throw e; }
  }
  async function importOrdersRun(headers, data, mode, keyIdx, p, prog, rawCount) {
    prog.set(0.02, 'מתאים עמודות');
    await UI.yieldUI();
    const dsObj = Store.db.datasets.orders;
    const cols = Store.columns('orders');
    const byName = new Map(cols.map((c) => [D.norm(c.name), c]));
    const firstImport = !Store.rows('orders').length;
    let order = cols.length;
    const colFor = headers.map((h, i) => {
      if (/^עמודה \d+$/.test(h) && !data.some((r) => r[i] !== '' && r[i] != null)) return null; // עמודה ריקה בלי כותרת
      let c = byName.get(D.norm(h));
      if (!c) {
        const values = data.map((r) => r[i]);
        c = { id: 'c' + Store.uid(), name: h, type: guessType(h, values), width: guessWidth(h, values), order: order++ };
        Store.touch(c); dsObj.columns.push(c); byName.set(D.norm(h), c);
      }
      return c;
    });
    // מיפוי אוטומטי של תפקידים שעדיין לא הוגדרו
    const s = Store.db.settings;
    const mapped = D.autoMap(Store.columns('orders'), D.ROLES, s.mapping);
    if (JSON.stringify(mapped) !== JSON.stringify(s.mapping)) { s.mapping = mapped; s.updatedAt = Store.now(); }
    const m = s.mapping;
    const convert = (c, v) => (v === '' || v == null ? '' : c.type === 'date' ? Grid.util.parseDate(v) : c.type === 'number' && typeof v !== 'number' ? Grid.util.parseValue(c, v) : v);
    let maxO = Store.rows('orders').reduce((a, r) => Math.max(a, r.o || 0), 0);
    let created = 0, updated = 0;
    if (mode === 'replace') for (const r of Store.rows('orders')) { r.deleted = true; Store.touch(r); }
    keyIdx = keyIdx.filter((i) => colFor[i]);
    const keyOf = (vals) => keyIdx.map((i) => D.norm(vals(i))).join('¦');
    // לכל מפתח — תור של שורות קיימות, כך ששורות עם אותו מפתח (למשל כמה מק"טים באותה הזמנה) לא מתמזגות
    const index = new Map();
    if (mode === 'upsert') for (const r of Store.rows('orders').sort((a, b) => (a.o || 0) - (b.o || 0))) { const k = keyOf((i) => r.c[colFor[i].id]); if (!k.replace(/¦/g, '')) continue; if (!index.has(k)) index.set(k, []); index.get(k).push(r); }
    prog.set(0.06, 'קולט שורות');
    let n = 0;
    for (const line of data) {
      if (++n % 1000 === 0) { prog.set(0.06 + 0.74 * (n / data.length), 'קולט שורות', `${fmtN(n)} מתוך ${fmtN(data.length)}`); await UI.yieldUI(); }
      let row = null;
      if (mode === 'upsert') { const q = index.get(keyOf((i) => line[i])); if (q && q.length) row = q.shift(); }
      if (row) {
        let changed = false;
        colFor.forEach((c, i) => { if (!c) return; const v = convert(c, line[i]); if ((row.c[c.id] ?? '') !== v) { row.c[c.id] = v; changed = true; } });
        if (changed) { Store.touch(row); updated++; }
      } else {
        row = { id: Store.uid(), c: {}, o: ++maxO, createdAt: Store.now() };
        if (firstImport || mode === 'replace') row.imp = 1;
        colFor.forEach((c, i) => { if (c) row.c[c.id] = convert(c, line[i]); });
        if (p && m.project && !row.c[m.project]) row.c[m.project] = p.name;
        row.createdBy = Store.currentUser() && Store.currentUser().id;
        Store.touch(row); dsObj.rows.push(row); created++;
      }
    }
    const skipped = rawCount - data.length;
    prog.set(0.82, 'בונה לשוניות פרויקט', `${fmtN(data.length)} שורות`);
    await UI.yieldUI();
    Store.commit();
    D.afterReceiptsChange(); D.syncSuppliers();
    // לשוניות הפרויקט נבנות אוטומטית מעמודת הפרויקט
    const r = D.syncProjects();
    r.created.forEach((x) => S.newTabs.add(x.id));
    if (r.created.length) setTimeout(() => UI.toast(`נפתחו ${r.created.length} לשוניות פרויקט: ${r.created.map((x) => x.name).join(', ')}`, 'ok', 5000), 400);
    else if (!m.project) setTimeout(() => UI.toast('כדי לפתוח לשוניות פרויקט, סמן ב"עמודות" איזו עמודה מציינת את הפרויקט.', 'info', 6000), 400);
    prog.set(0.9, 'שומר במכשיר');
    await Store.flush();
    prog.set(0.97, 'מציג את הטבלה');
    await UI.yieldUI();
    renderTabs(); renderMain();
    await prog.done(`נקלטו ${fmtN(data.length)} שורות מתוך הקובץ`);
    UI.modal({
      title: 'הייבוא הושלם',
      body: `<div class="imp-sum"><div><b>${fmtN(data.length)}</b><span>שורות נתונים בקובץ</span></div><div><b>${fmtN(created)}</b><span>הזמנות חדשות</span></div><div><b>${fmtN(updated)}</b><span>עודכנו</span></div><div><b>${fmtN(data.length - created - updated)}</b><span>ללא שינוי</span></div></div>
        <p class="note${mode === 'replace' && Store.rows('orders').length !== data.length ? ' warn' : ''}">${icon('table', 14)} בטבלה עכשיו ${fmtN(Store.rows('orders').length)} שורות${mode === 'replace' ? (Store.rows('orders').length === data.length ? ' — זהה לקובץ, שורה לשורה.' : ' — שונה ממספר השורות בקובץ.') : '.'}</p>
        ${skipped ? `<p class="muted">${fmtN(skipped)} שורות ריקות לגמרי בקובץ דולגו.</p>` : ''}<p class="muted">סה"כ בטבלה עכשיו: ${fmtN(Store.rows('orders').length)} הזמנות.</p>`,
      actions: [{ label: 'סגירה', primary: true }],
    });
  }
  /**
   * ייבוא טבלת BOM: עמודות התפקיד (פרויקט, מכלול, מק"ט, תיאור, כמות) נכנסות לעמודות הקבועות,
   * ושאר כותרות הקובץ נוספות כעמודות נוספות בטבלת ה-BOM.
   */
  async function importBom(headers, data, map, mode, fallback) {
    const prog = UI.progress(`מייבא BOM · ${fmtN(data.length)} שורות`);
    try {
      prog.set(0.04, 'מתאים עמודות');
      await UI.yieldUI();
      const ds = Store.db.datasets.bom;
      const bm = D.bomMapping();
      const used = new Set(Object.values(map).filter((x) => x !== '').map(Number));
      const cols = Store.columns('bom');
      const byName = new Map(cols.map((c) => [D.norm(c.name), c]));
      let order = cols.length;
      const extra = [];
      headers.forEach((h, i) => {
        if (used.has(i)) return;
        if (/^עמודה \d+$/.test(h) && !data.some((r) => r[i] !== '' && r[i] != null)) return;
        let c = byName.get(D.norm(h));
        if (!c) { const vals = data.map((r) => r[i]); c = { id: 'bx' + Store.uid(), name: h, type: guessType(h, vals), width: guessWidth(h, vals), order: order++ }; Store.touch(c); ds.columns.push(c); byName.set(D.norm(h), c); }
        if (!Object.values(bm).includes(c.id)) extra.push([i, c]);
      });
      const get = (line, k) => (map[k] === '' || map[k] == null ? '' : line[+map[k]] ?? '');
      const projOf = (line) => String(get(line, 'project') || fallback || '').trim();
      if (mode === 'replaceAll') for (const r of Store.rows('bom')) { r.deleted = true; Store.touch(r); }
      else if (mode === 'replaceProjects') {
        const keys = new Set(data.map((l) => D.pk(projOf(l))));
        for (const r of Store.rows('bom')) if (keys.has(D.bomProjOf(r))) { r.deleted = true; Store.touch(r); }
      }
      let o = Store.rows('bom').reduce((a, r) => Math.max(a, r.o || 0), 0);
      let n = 0, k = 0;
      prog.set(0.08, 'קולט שורות');
      for (const line of data) {
        if (++k % 1000 === 0) { prog.set(0.08 + 0.72 * (k / data.length), 'קולט שורות', `${fmtN(k)} מתוך ${fmtN(data.length)}`); await UI.yieldUI(); }
        if (!String(get(line, 'part')).trim() && !String(get(line, 'assembly')).trim()) continue;
        const row = { id: Store.uid(), o: ++o, createdAt: Store.now(), c: {} };
        row.c[bm.project] = projOf(line);
        row.c[bm.assembly] = get(line, 'assembly'); row.c[bm.part] = get(line, 'part'); row.c[bm.desc] = get(line, 'desc');
        const q = get(line, 'qty'); row.c[bm.qty] = q === '' ? '' : (+q || q);
        for (const [i, c] of extra) { const v = line[i]; row.c[c.id] = v == null ? '' : c.type === 'date' ? Grid.util.parseDate(v) : v; }
        Store.touch(row); ds.rows.push(row); n++;
      }
      prog.set(0.82, 'מקשר לפרויקטים ולהזמנות');
      await UI.yieldUI();
      Store.commit();
      const r = D.syncProjects();
      r.created.forEach((x) => S.newTabs.add(x.id));
      prog.set(0.9, 'שומר במכשיר');
      await Store.flush();
      renderTabs(); renderMain();
      await prog.done(`נקלטו ${fmtN(n)} שורות BOM`);
      if (r.created.length) UI.toast(`נפתחו לשוניות לפרויקטים מה-BOM: ${r.created.map((x) => x.name).join(', ')}`, 'ok', 5000);
    } catch (e) { prog.fail(); throw e; }
  }

  /* ================= ייצוא ================= */
  /* צבע תא בייצוא — לפי אותם כללים כמו בטבלה */
  const CAT_XF = { supplied: 'good', closed: 'purple', delayed: 'bad', open: 'info', cancelled: null };
  function exportStyle(ds, col, row) {
    const m = D.mapping();
    if (ds === 'orders') {
      if (col.id === m.status) return CAT_XF[D.cat(row)] || null;
      if (col.id === m.qtySupplied) { const st = D.supplyState(row); return st === 'full' ? 'good' : st === 'part' ? 'warn' : st ? 'bad' : null; }
      if ((col.id === m.due || /delivery\s*date/i.test(col.name)) && D.isSpecialDate(row.c[col.id])) return 'purple';
      if (col.id === m.due && D.isOverdue(row)) return 'bad';
    }
    if (ds === 'receipts') {
      if (col.id === '_rst') { const st = D.receiptState(row); return st === 'got' ? 'good' : st === 'late' ? 'bad' : 'info'; }
      if (col.id === 'r_ship') return 'bold';
    }
    if (ds === 'bom' && col.id === '_st') { const t = String(row.__st || ''); return null; }
    return null;
  }
  function exportGrid(g, name) {
    const { cols, rows } = g.exportData();
    const ds = g.o.dataset;
    const header = cols.map((c) => c.name);
    const types = cols.map((c) => (c.type === 'number' || c.type === 'date' || c.type === 'check' ? c.type : 'text'));
    const mq = ds === 'orders' ? D.mapping().qtySupplied : null;
    const data = rows.map((r) => cols.map((c) => { const v = g.val(r, c); if (c.type === 'check') return v === true || v === 'true' ? true : ''; if (c.id === mq && (v === '' || v == null)) return 0; return v ?? ''; }));
    const bomCls = { 'סופק': 'good', 'הוזמן': 'info', 'בעיכוב': 'bad', 'לא הוזמן': 'warn' };
    const style = (ri, ci) => { const col = cols[ci], row = rows[ri]; if (ds === 'bom' && col.id === '_st') return bomCls[data[ri][ci]] || null; return exportStyle(ds, col, row); };
    const u = D.me();
    const filt = [g.search ? `חיפוש: "${g.search}"` : '', Object.keys(g.filters || {}).length ? `${Object.keys(g.filters).length} מסננים פעילים` : ''].filter(Boolean).join(' · ');
    const blob = XlsxLite.writeXlsx([{ name, title: name, subtitle: `מעקב הזמנות רכש · יוצא ${fmtDateTime(Date.now())}${u ? ' ע"י ' + u.first + ' ' + u.last : ''} · ${fmtN(rows.length)} שורות${filt ? ' · ' + filt : ''}`, header, rows: data, types, style, widths: cols.map((c) => c.width) }]);
    download(blob, `${name}-${D.today()}.xlsx`);
    UI.toast('הקובץ ירד — ' + fmtN(rows.length) + ' שורות', 'ok');
  }
  const fmtDateTime = (t) => new Date(t).toLocaleString('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  function download(blob, name) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  /* ================= קבלת סחורה ================= */
  const RCV_DERIVED = new Set(['r_ship', 'r_po', 'r_line', 'r_pn', 'r_desc', 'r_sup', 'r_proj', 'r_ordqty', 'r_from', 'r_to']);
  function renderReceipts(v, p) {
    const RS = (S.rcvFilter ||= 'all');
    D.syncBatches();
    v.innerHTML = `
      <div class="toolbar">
        <label class="search">${icon('search', 15)}<input type="search" id="q" placeholder="חיפוש SHIP CODE, הזמנה, מק&quot;ט, ספק…"></label>
        <div class="tb-group">
          <button class="btn btn-primary magnetic" id="newShip">${icon('plus', 16)}<span>פיצול לבאצ'ים</span></button>
          <button class="btn btn-soft" id="markGot" title="סימון כל השורות המסומנות כ&quot;התקבל&quot;">${icon('check', 16)}<span>סימון התקבל</span></button>
          <button class="btn btn-soft" id="exp">${icon('download', 16)}<span>ייצוא</span></button>
        </div>
        <div class="tb-group">
          <button class="icon-btn" id="undo" title="ביטול (Ctrl+Z)" aria-label="ביטול">${icon('undo', 17)}</button>
          <button class="icon-btn" id="redo" title="חזרה (Ctrl+Y)" aria-label="חזרה">${icon('redo', 17)}</button>
        </div>
        ${moreButton()}
        <div class="more-tools" id="moreTools" ${S.moreOpen ? '' : 'hidden'}>
          <div class="tb-group mt-i" style="--i:0">
            <button class="icon-btn" id="addRow" title="שורה ריקה" aria-label="שורה ריקה">${icon('plus', 17)}</button>
            <button class="icon-btn" id="bulk" title="הזנת ערך לכל המסומנים (Ctrl+Enter)" aria-label="הזנה מרובה">${icon('wand', 17)}</button>
            <button class="icon-btn" id="del" title="מחיקת שורות מסומנות" aria-label="מחיקת שורות">${icon('trash', 17)}</button>
          </div>
          ${viewControls(1)}
          <div class="tb-group mt-i" style="--i:3"><button class="btn btn-ghost" id="colsBtn">${icon('columns', 16)}<span>עמודות</span></button></div>
        </div>
        <div class="chips" id="chips"></div>
      </div>
      <div class="quick" id="rquick"></div>
      <div class="grid-area" id="gridArea"></div>`;
    const bm = D.bomMapping();
    let asmIdx = null;
    const asmOf = (r) => {
      if (!asmIdx) { asmIdx = new Map(); for (const b of Store.rows('bom')) { const k = D.bomProjOf(b) + '|' + String(b.c[bm.part] || '').trim().toUpperCase(); if (!asmIdx.has(k)) asmIdx.set(k, new Set()); asmIdx.get(k).add(String(b.c[bm.assembly] || '').trim()); } }
      const s0 = asmIdx.get(D.pk(r.c.r_proj) + '|' + String(r.c.r_pn || '').trim().toUpperCase());
      return s0 ? [...s0].filter(Boolean).join(', ') : '';
    };
    const virt = [
      { id: '_rst', name: 'מצב', width: 104, type: 'text', virtual: true, get: (r) => D.RSTATE[D.receiptState(r)].label },
      { id: '_asm', name: 'מכלול (BOM)', width: 150, type: 'text', virtual: true, get: (r) => asmOf(r) },
    ];
    const passQuick = (r) => { const f = S.rcvFilter; if (f === 'all') return true; if (f === 'today') return D.isReceived(r) && String(r.c.r_rdate || '').slice(0, 10) === D.today(); return D.receiptState(r) === f; };
    const g = new Grid($('#gridArea'), {
      dataset: 'receipts', label: p ? 'קבלת סחורה ' + p.name : 'קבלת סחורה', rowHeight, wrap: () => S.wrap, onZoom: zoomChanged, cellFont: () => S.view, onSearch: () => renderChips(),
      filter: (r) => (!p || D.pk(r.c.r_proj) === D.projKey(p)) && passQuick(r),
      defaults: () => (p ? { r_proj: p.name } : {}),
      readOnly: (col) => !D.can('receive') || RCV_DERIVED.has(col.id),
      colLocked: (col) => !D.can('receive') || (col && RCV_DERIVED.has(col.id)),
      canAdd: () => D.can('receive'), canDel: () => D.can('receive'), canAdmin: () => D.can('admin'),
      virtualCols: () => { asmIdx = null; return virt; },
      decorate: (row, col, val, txt) => {
        if (col.id === '_rst') { const st = D.receiptState(row); return { cls: 'has-chip', html: `<span class="chip c-${D.RSTATE[st].cls}">${esc(txt)}</span>` }; }
        if (col.virtual) return { cls: 'virtual' };
        if (col.id === 'r_ship' && txt) return { cls: 'ship-code', html: `<span class="ship">${esc(txt)}</span>` };
        if (col.id === 'r_eta' && D.receiptState(row) === 'late') return { cls: 'overdue' };
        if (col.id === 'r_qty' && D.isReceived(row)) return { cls: 'qs qs-full' };
        if (!p && col.id === 'r_proj' && txt) { const pc = D.projectColor(txt); if (pc) return { html: `<span class="ptag" style="--pc:${pc}"><i class="pdot"></i>${esc(txt)}</span>` }; }
        return null;
      },
      onStats: (s) => setStatus(statsText(s)),
      onChange: () => { if (D.afterReceiptsChange()) g.refresh(true); renderTabs(); renderRQuick(); },
      onFilter: () => renderChips(),
      emptyHtml: `<div><b>אין עדיין באצ'ים${p ? ' ל-' + esc(p.name) : ''}</b><p>ברגע שיש הזמנות בגיליון מעקב האספקות, כל שורת הזמנה מקבלת כאן באץ' עם SHIP CODE אוטומטי. "פיצול לבאצ'ים" מחלק שורה לכמה משלוחים, כל אחד עם קוד משלו.</p></div>`,
    });
    S.grid = g;
    bindViewControls(g);
    applyCaps({ newShip: 'receive', markGot: 'receive', addRow: 'receive', del: 'receive', bulk: 'receive', colsBtn: 'admin' });
    function renderRQuick() {
      const el = $('#rquick'); if (!el) return;
      const st = D.receiptStats(D.receiptsFor(p));
      const Q = [['all', 'הכול', st.all], ['way', 'בדרך', st.way], ['late', 'באיחור', st.late], ['got', 'התקבלו', st.got], ['today', 'התקבלו היום', st.today]];
      el.innerHTML = Q.map(([k, l, n]) => `<button type="button" class="qf q-${k}${S.rcvFilter === k ? ' on' : ''}" data-rq="${k}"><span>${l}</span><b>${fmtN(n)}</b></button>`).join('');
      el.querySelectorAll('[data-rq]').forEach((b) => (b.onclick = () => { S.rcvFilter = b.dataset.rq; g.refresh(); renderRQuick(); }));
    }
    renderRQuick();
    $('#q').addEventListener('input', debounce((e) => g.setSearch(e.target.value), 180));
    $('#newShip').onclick = () => shipmentDialog(null, p);
    $('#markGot').onclick = () => {
      const rows = new Set();
      for (const g0 of g.ranges) { const n = g.norm(g0); for (let r = n.r1; r <= n.r2; r++) if (g.view[r]) rows.add(g.view[r]); }
      const todo = [...rows].filter((r) => !D.isReceived(r));
      if (!todo.length) return UI.toast('סמן קודם את שורות המשלוחים שהגיעו (אפשר כמה יחד עם Shift או Ctrl).', 'info');
      g.transact((tx) => todo.forEach((r) => { tx.touch(r); r.c.r_recv = true; }));
      UI.toast(`${fmtN(todo.length)} משלוחים סומנו כהתקבלו`, 'ok');
    };
    $('#addRow').onclick = () => { g.appendRows(1); g.focus(); };
    $('#exp').onclick = () => exportGrid(g, p ? 'קבלת סחורה ' + p.name : 'קבלת סחורה');
    $('#undo').onclick = () => g.undo(); $('#redo').onclick = () => g.redo();
    $('#bulk').onclick = () => g.bulkValueDialog(); $('#del').onclick = () => g.deleteSelectedRows();
    $('#colsBtn').onclick = () => columnsDialog(null, 'receipts');
    g.focus();
  }

  /** פיצול שורת הזמנה למשלוחים: בחירת הזמנה → מספר משלוחים, כמויות ותאריכים → SHIP CODE לכל אחד */
  function shipmentDialog(orderRow, p) {
    const m = D.mapping();
    if (!m.order && !m.part) return UI.toast('קודם צריך טבלת הזמנות עם עמודת מספר הזמנה או מק"ט.', 'info');
    const body = document.createElement('div');
    body.className = 'ship-dlg';
    const orders = (p ? D.projectRows(p) : Store.rows('orders'));
    const shippedOf = (o) => Store.rows('receipts').filter((r) => r.ord === o.id && D.isReceived(r)).reduce((a, r) => a + (D.numOf(r.c.r_qty) || 0), 0);
    let picked = orderRow;
    const f = (o, k) => (m[k] ? String(o.c[m[k]] ?? '') : '');
    function drawPick() {
      body.innerHTML = `
        <label class="search wide">${icon('search', 15)}<input type="search" data-sq placeholder="מספר הזמנה, מק&quot;ט או ספק…" autofocus></label>
        <div class="ship-res" data-res></div>`;
      const q = body.querySelector('[data-sq]'), res = body.querySelector('[data-res]');
      const run = () => {
        const t = q.value.trim().toLowerCase();
        const hits = (t ? orders.filter((o) => [f(o, 'order'), f(o, 'part'), f(o, 'supplier'), f(o, 'desc')].some((x) => x.toLowerCase().includes(t))) : orders.filter((o) => ['open', 'delayed'].includes(D.cat(o)))).slice(0, 40);
        res.innerHTML = hits.length ? hits.map((o, i) => `<button type="button" class="ship-hit" data-i="${i}"><b>${esc(f(o, 'order') || '—')}${f(o, 'line') ? ' / ' + esc(f(o, 'line')) : ''}</b><span>${esc(f(o, 'part'))} · ${esc(f(o, 'desc')).slice(0, 60)}</span><em>${esc(f(o, 'supplier'))}${f(o, 'qty') ? ' · כמות ' + esc(f(o, 'qty')) : ''}</em></button>`).join('') : '<p class="muted pad">לא נמצאו הזמנות.</p>';
        res.querySelectorAll('[data-i]').forEach((b) => (b.onclick = () => { picked = hits[+b.dataset.i]; drawSplit(); }));
      };
      q.oninput = debounce(run, 150); run(); setTimeout(() => q.focus(), 60);
    }
    function drawSplit() {
      const o = picked; const ordQty = D.numOf(f(o, 'qty')) || 0; const already = shippedOf(o);
      const left = Math.max(0, ordQty - already);
      body.innerHTML = `
        <div class="ship-ord"><div><b>הזמנה ${esc(f(o, 'order') || '—')}${f(o, 'line') ? ' · שורה ' + esc(f(o, 'line')) : ''}</b><span>${esc(f(o, 'part'))} — ${esc(f(o, 'desc'))}</span><span>${esc(f(o, 'supplier'))}${f(o, 'project') ? ' · ' + esc(f(o, 'project')) : ''}</span></div>
          <div class="ship-q"><span>בהזמנה</span><b>${fmtN(ordQty)}</b><span>כבר התקבל</span><b>${fmtN(already)}</b><span>נותר</span><b class="${left ? '' : 'ok'}">${fmtN(left)}</b></div></div>
        <label class="chk split-t"><input type="checkbox" data-split><span>פריט מפוצל לשורות פיצול (L${esc(f(o, 'line') || '?')}.1, L${esc(f(o, 'line') || '?')}.2 …)</span></label>
        <div class="ship-n"><span>מספר באצ'ים</span><div class="stepper"><button type="button" data-n="-1" aria-label="פחות">−</button><b data-cnt>1</b><button type="button" data-n="1" aria-label="יותר">+</button></div>
          <button type="button" class="btn btn-ghost" data-even>${icon('wand', 15)}<span>חלוקה שווה של היתרה</span></button></div>
        <div class="ship-lines" data-lines></div>
        <p class="form-msg" data-sum></p>
        ${orderRow ? '' : '<button type="button" class="btn btn-ghost" data-back>← בחירת הזמנה אחרת</button>'}`;
      let lines = [{ qty: left || '', eta: o.c[m.due] ? String(o.c[m.due]).slice(0, 10) : '', doc: '' }];
      const L = body.querySelector('[data-lines]'), cnt = body.querySelector('[data-cnt]'), sum = body.querySelector('[data-sum]');
      const splitBox = body.querySelector('[data-split]');
      const codeFor = (i) => {
        let from = D.unitStart(); for (let k = 0; k < i; k++) from += Math.max(0, Math.round(+lines[k].qty || 0));
        const q = Math.max(0, Math.round(+lines[i].qty || 0));
        return D.shipCode({ c: { r_sup: f(o, 'supplier'), r_po: f(o, 'order'), r_pn: f(o, 'part'), r_line: f(o, 'line'), r_ordqty: ordQty, r_split: splitBox.checked ? String(i + 1) : '', r_from: q ? from : '', r_to: q ? from + q - 1 : '' } });
      };
      splitBox.onchange = () => draw();
      const draw = () => {
        cnt.textContent = lines.length;
        L.innerHTML = lines.map((l, i) => `<div class="ship-line"><em data-code="${i}">${esc(codeFor(i))}</em>
          <label><span>כמות</span><input type="number" min="0" step="any" data-k="qty" data-i="${i}" value="${esc(l.qty)}" dir="ltr"></label>
          <label><span>תאריך הגעה צפוי</span><input type="date" data-k="eta" data-i="${i}" value="${esc(l.eta)}"></label>
          <label><span>תעודת משלוח</span><input type="text" data-k="doc" data-i="${i}" value="${esc(l.doc)}" dir="ltr"></label></div>`).join('');
        L.querySelectorAll('input').forEach((inp) => (inp.oninput = () => { lines[+inp.dataset.i][inp.dataset.k] = inp.value; total(); L.querySelectorAll('[data-code]').forEach((e) => (e.textContent = codeFor(+e.dataset.code))); }));
        total();
      };
      const total = () => { const t = lines.reduce((a, l) => a + (+l.qty || 0), 0); sum.className = 'form-msg' + (ordQty && t + already > ordQty ? ' err' : ''); sum.textContent = `סה"כ במשלוחים: ${fmtN(t)}${ordQty ? ` מתוך יתרה של ${fmtN(left)}` : ''}${ordQty && t + already > ordQty ? ' — יותר מהכמות בהזמנה' : ''}`; };
      body.querySelectorAll('[data-n]').forEach((b) => (b.onclick = () => { const n = Math.max(1, Math.min(30, lines.length + +b.dataset.n)); while (lines.length < n) lines.push({ qty: '', eta: lines[lines.length - 1].eta, doc: '' }); lines = lines.slice(0, n); draw(); }));
      body.querySelector('[data-even]').onclick = () => { const n = lines.length; const base = Math.floor(left / n); let rest = left - base * n; lines.forEach((l) => { l.qty = base + (rest-- > 0 ? 1 : 0); }); draw(); };
      const back = body.querySelector('[data-back]'); if (back) back.onclick = () => { picked = null; drawPick(); };
      draw();
      body._lines = () => lines; body._split = () => splitBox.checked;
    }
    const dlg = UI.modal({ title: "פיצול שורת הזמנה לבאצ'ים — SHIP CODE", body, wide: true, actions: [
      { label: 'ביטול' },
      { label: "יצירת באצ'ים", primary: true, icon: 'check', action: () => {
        if (!picked) { UI.toast('בחר קודם שורת הזמנה.', 'info'); return false; }
        const lines = (body._lines ? body._lines() : []).filter((l) => +l.qty > 0);
        if (!lines.length) { UI.toast('הזן כמות לפחות במשלוח אחד.', 'info'); return false; }
        const made = D.createShipments(picked, lines, body._split && body._split());
        UI.toast(`נוצרו ${made.length} באצ'ים: ${made.map((r) => r.c.r_ship).join(', ')}`, 'ok', 6000);
        if (S.route.tab === 'recv' || S.route.sub === 'recv') renderMain(false); else renderTabs();
      } },
    ] });
    if (picked) drawSplit(); else drawPick();
    return dlg;
  }

  function renderReceiptsDash(v, p) {
    const rows = D.receiptsFor(p);
    if (!rows.length) { v.innerHTML = `<section class="card panel pad"><h2>אין עדיין משלוחים</h2><p class="muted">בלשונית "משלוחים" לוחצים "קליטת משלוח", בוחרים שורת הזמנה ומפצלים אותה למשלוחים. הדשבורד יתמלא מעצמו.</p></section>`; return; }
    const s = D.receiptStats(rows);
    const share = s.qtyAll ? s.qtyGot / s.qtyAll : 0;
    const tiles = [
      ['all', 'משלוחים', s.all, `${fmtN(s.qtyAll)} יחידות`], ['done', 'התקבלו', s.got, pct(s.all ? s.got / s.all : 0)],
      ['ordered', 'בדרך', s.way, `${fmtN(s.week)} צפויים השבוע`], ['late', 'באיחור', s.late, pct(s.all ? s.late / s.all : 0)],
      ['new', 'התקבלו היום', s.today, D.today().split('-').reverse().join('/')],
    ];
    const bars = (map) => { const list = [...map.entries()].sort((a, b) => (b[1].way + b[1].late + b[1].got) - (a[1].way + a[1].late + a[1].got)).slice(0, 12); const max = Math.max(1, ...list.map(([, o]) => o.got + o.way + o.late));
      return `<div class="bars">${list.map(([k, o]) => `<div class="bar-row"><span class="bar-l" title="${esc(k)}">${esc(k)}</span><div class="bar-t"><div class="bar-f" style="width:${((o.got + o.way + o.late) / max) * 100}%">${o.got ? `<span class="c-supplied" style="flex:${o.got}" data-tip="${esc(k)} · התקבלו: ${o.got}"></span>` : ''}${o.way ? `<span class="c-open" style="flex:${o.way}" data-tip="${esc(k)} · בדרך: ${o.way}"></span>` : ''}${o.late ? `<span class="c-delayed" style="flex:${o.late}" data-tip="${esc(k)} · באיחור: ${o.late}"></span>` : ''}</div></div><b class="bar-v">${o.got + o.way + o.late}</b></div>`).join('')}</div>
        <ul class="legend inline"><li><i class="sw c-supplied"></i><span>התקבלו</span></li><li><i class="sw c-open"></i><span>בדרך</span></li><li><i class="sw c-delayed"></i><span>באיחור</span></li></ul>`; };
    const late = rows.filter((r) => D.receiptState(r) === 'late').sort((a, b) => String(a.c.r_eta).localeCompare(String(b.c.r_eta))).slice(0, 12);
    const soon = rows.filter((r) => D.receiptState(r) === 'way' && r.c.r_eta).sort((a, b) => String(a.c.r_eta).localeCompare(String(b.c.r_eta))).slice(0, 12);
    const list = (arr, empty) => arr.length ? `<ul class="rlist">${arr.map((r) => `<li><span class="ship">${esc(r.c.r_ship)}</span><span class="rl-m">${esc(r.c.r_pn || '')} · ${esc(r.c.r_sup || '')}</span><b>${fmtN(D.numOf(r.c.r_qty) || 0)}</b><em>${esc(Grid.util.fmtDate(String(r.c.r_eta || '')))}</em></li>`).join('')}</ul>` : `<p class="muted pad">${empty}</p>`;
    v.innerHTML = `
      ${hero({ color: '#0E7C86', headline: s.late ? `${fmtN(s.late)} משלוחים באיחור` : 'כל המשלוחים בזמן', meta: `${fmtN(s.all)} משלוחים · ${fmtN(s.got)} התקבלו · ${fmtN(s.way)} בדרך`, meter: ['יחידות שהתקבלו', share], rings: [[share, 'var(--st-supplied)', 'יחידות התקבלו'], [s.all ? s.late / s.all : 0, '#FF9B6A', 'באיחור']] })}
      ${kpiCards(tiles, s.all, false)}
      <div class="dash-grid">
        <section class="card panel span2"><header class="ph"><h2>לפי ספק</h2></header>${bars(s.bySup)}</section>
        ${p ? '' : `<section class="card panel span2"><header class="ph"><h2>לפי פרויקט</h2></header>${bars(s.byProj)}</section>`}
        <section class="card panel"><header class="ph"><h2>באיחור</h2></header>${list(late, 'אין משלוחים באיחור.')}</section>
        <section class="card panel"><header class="ph"><h2>מגיעים בקרוב</h2></header>${list(soon, 'אין משלוחים צפויים.')}</section>
      </div>`;
    bindCommon(v);
  }

  function renderReceiptsBom(v, p) {
    const bp = D.bomReceived(p);
    if (!bp.asm.size) { v.innerHTML = `<section class="card panel pad"><h2>אין BOM${p ? ' ל-' + esc(p.name) : ''}</h2><p class="muted">ייבא BOM בלשונית BOM, ואחרי שמשלוחים יסומנו "התקבל" יופיע כאן כמה מכל מכלול כבר נמצא במחסן.</p></section>`; return; }
    const asm = [...bp.asm.entries()].sort((a, b) => (a[1].req ? a[1].got / a[1].req : 1) - (b[1].req ? b[1].got / b[1].req : 1));
    const tot = asm.reduce((a, [, x]) => ({ req: a.req + x.req, got: a.got + x.got, lines: a.lines + x.lines, full: a.full + x.full }), { req: 0, got: 0, lines: 0, full: 0 });
    const share = tot.req ? tot.got / tot.req : 0;
    v.innerHTML = `
      ${hero({ color: '#27A86E', headline: `${pct(share)} מה-BOM כבר במחסן`, meta: `${fmtN(asm.length)} מכלולים · ${fmtN(tot.full)} מתוך ${fmtN(tot.lines)} מק"טים התקבלו במלואם`, meter: ['יחידות שהתקבלו', share], rings: [[share, 'var(--st-supplied)', 'התקבלו'], [tot.lines ? tot.full / tot.lines : 0, '#8FB3FF', 'מק"טים מלאים']] })}
      <section class="card panel"><header class="ph"><h2>מכלולים — מה כבר התקבל</h2></header>
        <div class="rbom">${asm.map(([n, a]) => { const f = a.req ? a.got / a.req : 0; return `<div class="rbom-row"><span class="rb-n" title="${esc(n)}">${esc(n)}</span><div class="rb-bar"><i style="width:${Math.round(f * 100)}%" class="${f >= 1 ? 'full' : f > 0 ? 'part' : ''}"></i></div><b>${pct(f)}</b><span class="muted">${fmtN(a.got)} / ${fmtN(a.req)} יח' · ${fmtN(a.full)}/${fmtN(a.lines)} מק"טים</span></div>`; }).join('')}</div>
      </section>`;
  }

  /* ================= פריסה ו-SHIP CODE (כמו בגיליון האקסל) ================= */
  const HMON = ['ינו', 'פבר', 'מרץ', 'אפר', 'מאי', 'יונ', 'יול', 'אוג', 'ספט', 'אוק', 'נוב', 'דצמ'];
  function shipPlanData() {
    D.syncBatches();
    const m = D.mapping();
    const orders = new Map(Store.rows('orders').map((o) => [o.id, o]));
    const rows = Store.rows('receipts');
    // "סופק" לכל באץ': הכמות שסופקה בשורת ההזמנה מתחלקת על הבאצ'ים לפי הסדר (העודף על האחרון)
    const groups = new Map();
    for (const r of rows) { const k = r.ord || ('#' + r.c.r_po + '|' + r.c.r_line + '|' + r.c.r_pn); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
    const sup = new Map();
    for (const list of groups.values()) {
      list.sort((a, b) => (+a.c.r_split || 0) - (+b.c.r_split || 0) || (+a.c.r_bno || 0) - (+b.c.r_bno || 0) || (a.o || 0) - (b.o || 0));
      const o = list[0].ord ? orders.get(list[0].ord) : null;
      const recvSum = list.reduce((a, r) => a + (D.isReceived(r) ? D.numOf(r.c.r_qty) || 0 : 0), 0);
      let left = Math.max(o && m.qtySupplied ? D.numOf(o.c[m.qtySupplied]) || 0 : 0, recvSum);
      list.forEach((r, i) => {
        const q = D.numOf(r.c.r_qty) || 0;
        let g = i === list.length - 1 ? left : Math.min(q, left);
        if (D.isReceived(r) && g < q) g = q;
        g = Math.max(0, g); left = Math.max(0, left - g); sup.set(r.id, g);
      });
    }
    const mpCol = Store.columns('orders').find((c) => /^מק["'״]?ט\s*M/i.test(c.name) || /^מקט\s*M/i.test(c.name));
    return { rows, orders, sup, m, mpCol };
  }
  function renderShipPlan(v) {
    const { rows, orders, sup, m, mpCol } = shipPlanData();
    const sups = [...new Set(rows.map((r) => String(r.c.r_sup || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'he'));
    if (S.spSup && !sups.includes(S.spSup)) S.spSup = '';
    const years = rows.map((r) => +String(r.c.r_eta || '').slice(0, 4)).filter((y) => y > 1990);
    const y0 = Math.min(2026, ...years), y1 = Math.max(2029, ...years);
    const months = []; for (let y = y0; y <= y1; y++) for (let i = 0; i < 12; i++) months.push({ y, i, key: `${y}-${String(i + 1).padStart(2, '0')}` });
    const todayKey = D.today().slice(0, 7);
    v.innerHTML = `
      <div class="sp-top">
        <div class="sp-stats" id="spStats"></div>
        <label class="sp-sup"><span>ספק להצגה</span><select id="spSup"><option value="">כל הספקים</option>${sups.map((x) => `<option ${x === S.spSup ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
        <label class="search">${icon('search', 15)}<input type="search" id="spQ" placeholder="חיפוש SHIP CODE, הזמנה, מק״ט…" value="${esc(S.spQ || '')}"></label>
        <div class="tb-group"><button class="btn btn-primary magnetic" id="spSplit">${icon('plus', 16)}<span>פיצול לבאצ'ים</span></button><button class="btn btn-soft" id="spExp">${icon('download', 16)}<span>ייצוא לאקסל</span></button><button class="btn btn-soft" id="spToday">${icon('calendar', 16)}<span>לחודש הנוכחי</span></button></div>
      </div>
      <div class="sp-wrap card" id="spWrap"><table class="sp" id="spT"></table></div>`;
    const cols = [
      ['chk', 'סופק ✓', 'c-chk'], ['sup', 'ספק', 'c-sup'], ['po', "מס' הזמנה", 'c-po'], ['pn', "מס' פריט", 'c-pn'], ['desc', 'תיאור', 'c-desc'],
      ['lc', 'קוד שורה', 'c-lc'], ['ser', "מס' סידורי", 'c-ser'], ['ship', 'SHIP CODE', 'c-ship'], ['req', 'דרוש', 'c-n'], ['got', 'סופק', 'c-n'], ['bal', 'יתרה', 'c-n'],
      ['pct', '% אספקה לשורה', 'c-pct'], ['eta', 'תאריך אספקה', 'c-eta'], ['st', 'סטטוס', 'c-st'], ['proj', 'פרויקט', 'c-proj'],
    ].concat(mpCol ? [['mp', mpCol.name, 'c-mp']] : []);
    const draw = () => {
      const q = (S.spQ || '').trim().toLowerCase();
      const list = rows.filter((r) => (!S.spSup || String(r.c.r_sup || '').trim() === S.spSup) && (!q || [r.c.r_ship, r.c.r_po, r.c.r_pn, r.c.r_desc, r.c.r_sup, r.c.r_proj].some((x) => String(x || '').toLowerCase().includes(q))))
        .sort((a, b) => String(a.c.r_sup || '').localeCompare(String(b.c.r_sup || ''), 'he') || String(a.c.r_po || '').localeCompare(String(b.c.r_po || '')) || (+a.c.r_line || 0) - (+b.c.r_line || 0) || (+a.c.r_split || 0) - (+b.c.r_split || 0) || (+a.c.r_from || 0) - (+b.c.r_from || 0));
      const M = new Map(months.map((x) => [x.key, { req: 0, got: 0, n: 0 }]));
      let tReq = 0, tGot = 0, late = 0;
      for (const r of list) {
        const q0 = D.numOf(r.c.r_qty) || 0, g = sup.get(r.id) || 0; tReq += q0; tGot += Math.min(g, q0);
        if (D.receiptState(r) === 'late') late++;
        const mm = M.get(String(r.c.r_eta || '').slice(0, 7)); if (mm) { mm.req += q0; mm.got += g; mm.n++; }
      }
      $('#spStats').innerHTML = `<b>${fmtN(list.length)}</b> באצ'ים מוצגים<i></i>דרוש: <b>${fmtN(tReq)}</b><i></i>סופק: <b>${fmtN(tGot)}</b><i></i><b>${tReq ? Math.round((tGot / tReq) * 100) : 0}%</b> אספקה<i></i>באיחור: <b class="${late ? 'late' : ''}">${fmtN(late)}</b>`;
      const yHead = []; for (let y = y0; y <= y1; y++) yHead.push(`<th colspan="12" class="sp-y${y === y0 ? '' : ' ystart'}"><span>${y}</span></th>`);
      const qHead = months.filter((x) => x.i % 3 === 0).map((x) => `<th colspan="3" class="sp-q${x.i === 0 && x.y !== y0 ? ' ystart' : ''}">Q${x.i / 3 + 1}</th>`).join('');
      const mHead = months.map((x) => `<th class="sp-m${x.i === 0 && x.y !== y0 ? ' ystart' : ''}${x.key === todayKey ? ' now' : ''}" data-mk="${x.key}">${HMON[x.i]}</th>`).join('');
      const N = cols.length;
      const sumRow = (label, k) => `<tr class="sp-sum"><th colspan="${N}" class="sp-sum-l">${label}</th>${months.map((x) => { const val = M.get(x.key)[k]; return `<td class="${x.i === 0 && x.y !== y0 ? 'ystart' : ''}${x.key === todayKey ? ' now' : ''}">${val ? fmtN(val) : ''}</td>`; }).join('')}</tr>`;
      const cell = (r, k) => {
        const c = r.c; const q0 = D.numOf(c.r_qty) || 0; const g = sup.get(r.id) || 0;
        switch (k) {
          case 'chk': return `<td class="c-chk"><input type="checkbox" data-recv="${r.id}" ${D.isReceived(r) ? 'checked' : ''} ${D.can('receive') ? '' : 'disabled'} aria-label="התקבל"></td>`;
          case 'sup': return `<td class="c-sup" title="${esc(c.r_sup)}">${esc(c.r_sup || '')}</td>`;
          case 'po': return `<td class="c-po">${esc(c.r_po || '')}</td>`;
          case 'pn': return `<td class="c-pn">${esc(c.r_pn || '')}</td>`;
          case 'desc': return `<td class="c-desc" title="${esc(c.r_desc)}">${esc(c.r_desc || '')}</td>`;
          case 'lc': return `<td class="c-lc">${esc(D.lineCode(r))}</td>`;
          case 'ser': return `<td class="c-ser">${esc(D.serialOf(r))}</td>`;
          case 'ship': return `<td class="c-ship"><button type="button" class="ship" data-copy="${esc(c.r_ship)}" title="העתקה">${esc(c.r_ship)}</button></td>`;
          case 'req': return `<td class="c-n">${fmtN(q0)}</td>`;
          case 'got': return `<td class="c-n">${g ? fmtN(g) : ''}</td>`;
          case 'bal': return `<td class="c-n">${fmtN(Math.max(0, q0 - g))}</td>`;
          case 'pct': { const p = q0 ? Math.round((g / q0) * 100) : 0; return `<td class="c-pct"><span class="pbar ${p >= 100 ? 'full' : p > 0 ? 'part' : 'none'}" style="--p:${Math.min(100, p)}%"><b>${p}%</b></span></td>`; }
          case 'eta': return `<td class="c-eta">${esc(Grid.util.fmtDate(String(c.r_eta || '')) || '')}</td>`;
          case 'st': { const o = r.ord && orders.get(r.ord); const raw = o && m.status ? String(o.c[m.status] || '') : ''; const st = D.receiptState(r); return `<td class="c-st"><span class="chip c-${D.RSTATE[st].cls}">${esc(raw || D.RSTATE[st].label)}</span></td>`; }
          case 'proj': return `<td class="c-proj">${esc(c.r_proj || '')}</td>`;
          case 'mp': { const o = r.ord && orders.get(r.ord); return `<td class="c-mp">${esc(o ? o.c[mpCol.id] || '' : '')}</td>`; }
        }
        return '<td></td>';
      };
      const body = list.map((r) => {
        const mk = String(r.c.r_eta || '').slice(0, 7); const st = D.receiptState(r);
        return `<tr data-id="${r.id}" class="st-${st}">${cols.map(([k]) => cell(r, k)).join('')}${months.map((x) => `<td class="sp-d${x.i === 0 && x.y !== y0 ? ' ystart' : ''}${x.key === todayKey ? ' now' : ''}">${x.key === mk ? `<span class="dot d-${st}" title="${esc(Grid.util.fmtDate(String(r.c.r_eta)))} · ${fmtN(D.numOf(r.c.r_qty) || 0)} יח'"></span>` : ''}</td>`).join('')}</tr>`;
      }).join('');
      $('#spT').innerHTML = `<thead>
        <tr class="sp-h1"><th colspan="${N}" class="sp-corner" rowspan="3"></th>${yHead.join('')}</tr>
        <tr class="sp-h2">${qHead}</tr>
        <tr class="sp-h3">${mHead}</tr>
        <tr class="sp-h4">${cols.map(([k, l, cls]) => `<th class="${cls}">${esc(l)}</th>`).join('')}<th colspan="${months.length}" class="sp-tl"></th></tr>
        ${sumRow('דרוש בחודש', 'req')}${sumRow("סופק מתוך הבאצ'ים של החודש", 'got')}${sumRow("באצ'ים בחודש", 'n')}
      </thead><tbody>${body || `<tr><td colspan="${N + months.length}" class="sp-empty">אין באצ'ים להצגה. ייבא את גיליון מעקב האספקות בלשונית "הזמנות" — כל שורה תקבל באץ' ו-SHIP CODE לבד.</td></tr>`}</tbody>`;
      $('#spT').querySelectorAll('[data-recv]').forEach((cb) => (cb.onchange = () => {
        const r = Store.rowById('receipts', cb.dataset.recv); if (!r) return;
        r.c.r_recv = cb.checked ? true : ''; if (!cb.checked) { r.c.r_rdate = ''; r.c.r_rby = ''; }
        Store.touch(r); D.afterReceiptsChange(); Store.commit(); renderTabs(); renderShipPlan(v);
      }));
      $('#spT').querySelectorAll('[data-copy]').forEach((b) => (b.onclick = () => { navigator.clipboard?.writeText(b.dataset.copy).then(() => UI.toast('הקוד הועתק: ' + b.dataset.copy, 'ok'), () => {}); }));
    };
    draw();
    const wrap = $('#spWrap');
    const toNow = () => { const th = wrap.querySelector(`[data-mk="${todayKey}"]`); if (!th) return; const po = wrap.querySelector('.sp-h4 .c-po'); const fr = po ? po.getBoundingClientRect().left : wrap.getBoundingClientRect().right; const r = th.getBoundingClientRect(); wrap.scrollLeft += r.right - (fr - 34 * 2); };
    $('#spSup').onchange = (e) => { S.spSup = e.target.value; draw(); };
    $('#spQ').addEventListener('input', debounce((e) => { S.spQ = e.target.value; draw(); }, 180));
    $('#spSplit').onclick = () => shipmentDialog();
    $('#spToday').onclick = toNow;
    $('#spExp').onclick = () => {
      const q = (S.spQ || '').trim().toLowerCase();
      const list = [...$('#spT').querySelectorAll('tbody tr[data-id]')].map((tr) => Store.rowById('receipts', tr.dataset.id)).filter(Boolean);
      const header = cols.map((c) => c[1].replace(' ✓', '')).concat(months.map((x) => `${HMON[x.i]} ${String(x.y).slice(2)}`));
      const data = list.map((r) => { const q0 = D.numOf(r.c.r_qty) || 0, g = sup.get(r.id) || 0; const o = r.ord && orders.get(r.ord); const mk = String(r.c.r_eta || '').slice(0, 7);
        const base = { chk: D.isReceived(r) ? true : '', sup: r.c.r_sup, po: r.c.r_po, pn: r.c.r_pn, desc: r.c.r_desc, lc: D.lineCode(r), ser: D.serialOf(r), ship: r.c.r_ship, req: q0, got: g, bal: Math.max(0, q0 - g), pct: q0 ? g / q0 : 0, eta: r.c.r_eta, st: (o && m.status ? o.c[m.status] : '') || D.RSTATE[D.receiptState(r)].label, proj: r.c.r_proj, mp: o && mpCol ? o.c[mpCol.id] : '' };
        return cols.map((c) => base[c[0]] ?? '').concat(months.map((x) => (x.key === mk ? '●' : ''))); });
      const types = cols.map((c) => (c[0] === 'chk' ? 'check' : ['req', 'got', 'bal'].includes(c[0]) ? 'number' : c[0] === 'pct' ? 'pct' : c[0] === 'eta' ? 'date' : 'text')).concat(months.map(() => 'text'));
      const u = D.me();
      download(XlsxLite.writeXlsx([{ name: 'פריסה ו-SHIP CODE', title: 'פריסת אספקות ו-SHIP CODE', subtitle: `${S.spSup || 'כל הספקים'} · ${fmtN(list.length)} באצ'ים · יוצא ${fmtDateTime(Date.now())}${u ? ' ע"י ' + u.first + ' ' + u.last : ''}`, header, rows: data, types,
        style: (ri, ci, val) => { const k = cols[ci] && cols[ci][0]; if (k === 'ship') return 'bold'; if (k === 'pct') return val >= 1 ? 'good' : val > 0 ? 'warn' : null; if (!k && val) return 'purple'; return null; },
        widths: cols.map((c) => ({ desc: 200, sup: 170, ship: 230 }[c[0]] || 96)).concat(months.map(() => 36)) }]), `פריסה-ו-SHIP-CODE-${D.today()}.xlsx`);
    };
  }

  /* ================= SHIP CODE: זיהוי בקבלת סחורה ================= */
  function renderReceiptScan(v) {
    D.syncBatches();
    S.scanLog ||= [];
    v.innerHTML = `
      <section class="scan-hero card">
        <div class="scan-in"><span class="scan-ic">${icon('scan', 26)}</span>
          <input id="scanQ" type="text" dir="ltr" autocomplete="off" spellcheck="false" placeholder="PAR-2810-4711-001-010-LS1" aria-label="SHIP CODE">
          <button class="btn btn-primary magnetic" id="scanGo">${icon('search', 16)}<span>זיהוי</span></button></div>
        <p class="muted">סורקים או מקלידים את הקוד שעל המשלוח (גם חלק ממנו). המערכת מראה לאיזו הזמנה, פריט ובאץ' הוא שייך — ואפשר לסמן "התקבל" מכאן.</p>
      </section>
      <div class="scan-res" id="scanRes"></div>
      <section class="card panel scan-log"><header class="ph sticky-h"><h2>נקלטו במשמרת הזו</h2></header><div id="scanLog"></div></section>`;
    const q = $('#scanQ'), res = $('#scanRes');
    const card = (r) => { const st = D.receiptState(r); return `<article class="scan-card st-${st}">
        <header><span class="ship big">${esc(r.c.r_ship)}</span><span class="chip c-${D.RSTATE[st].cls}">${D.RSTATE[st].label}</span></header>
        <dl><div><dt>ספק</dt><dd>${esc(r.c.r_sup || '—')}</dd></div><div><dt>הזמנה / שורה</dt><dd>${esc(r.c.r_po || '—')} · L${esc(r.c.r_line || '?')}${r.c.r_split ? '.' + esc(r.c.r_split) : ''}</dd></div>
          <div><dt>מק"ט</dt><dd>${esc(r.c.r_pn || '—')}</dd></div><div><dt>תיאור</dt><dd>${esc(r.c.r_desc || '—')}</dd></div>
          <div><dt>באץ'</dt><dd>${esc(r.c.r_bno || 1)} · ${fmtN(D.numOf(r.c.r_qty) || 0)} יח' (${esc(r.c.r_from)}–${esc(r.c.r_to)})</dd></div><div><dt>כמות בשורה</dt><dd>${fmtN(D.numOf(r.c.r_ordqty) || 0)}</dd></div>
          <div><dt>תאריך צפוי</dt><dd>${esc(Grid.util.fmtDate(String(r.c.r_eta || '')) || '—')}</dd></div><div><dt>פרויקט</dt><dd>${esc(r.c.r_proj || '—')}</dd></div></dl>
        <footer>${D.isReceived(r) ? `<span class="muted">התקבל ${esc(Grid.util.fmtDate(String(r.c.r_rdate || '')))} · ${esc(r.c.r_rby || '')}</span>` : D.can('receive') ? `<button class="btn btn-primary magnetic" data-got="${r.id}">${icon('check', 16)}<span>סימון התקבל</span></button>` : ''}</footer></article>`; };
    const drawLog = () => { $('#scanLog').innerHTML = S.scanLog.length ? `<ul class="rlist">${S.scanLog.map((x) => `<li><span class="ship">${esc(x.code)}</span><span class="rl-m">${esc(x.what)}</span><em>${esc(x.at)}</em></li>`).join('')}</ul>` : '<p class="muted pad">עדיין לא נקלט כלום.</p>'; };
    const run = () => {
      const hits = D.findShip(q.value);
      res.innerHTML = !q.value.trim() ? '' : hits.length ? hits.map(card).join('') : `<div class="card pad empty-scan">${icon('alert', 20)}<b>לא נמצא משלוח עם הקוד הזה</b><span class="muted">בדוק שהקוד הוקלד נכון, או חפש לפי חלק ממנו (למשל ארבע ספרות ההזמנה).</span></div>`;
      res.querySelectorAll('[data-got]').forEach((b) => (b.onclick = () => {
        const r = Store.rowById('receipts', b.dataset.got); if (!r) return;
        r.c.r_recv = true; Store.touch(r); D.afterReceiptsChange(); Store.commit();
        S.scanLog.unshift({ code: r.c.r_ship, what: `${r.c.r_sup || ''} · ${fmtN(D.numOf(r.c.r_qty) || 0)} יח'`, at: new Date().toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' }) });
        UI.toast('נקלט: ' + r.c.r_ship, 'ok'); renderTabs(); run(); drawLog(); q.select();
      }));
    };
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); run(); } });
    q.addEventListener('input', debounce(run, 250));
    $('#scanGo').onclick = run;
    drawLog(); setTimeout(() => q.focus(), 80);
  }

  /* ================= SHIP CODE: פריסה חודשית ושנתית ================= */
  function renderReceiptPlan(v) {
    D.syncBatches();
    const rows = Store.rows('receipts').filter((r) => /^\d{4}-\d{2}/.test(String(r.c.r_eta || '')));
    const years = [...new Set(rows.map((r) => +String(r.c.r_eta).slice(0, 4)))].sort();
    const thisY = new Date().getFullYear();
    S.planYear ||= years.includes(thisY) ? thisY : years[years.length - 1] || thisY;
    S.planBy ||= 'sup';
    const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
    const draw = () => {
      const yr = rows.filter((r) => +String(r.c.r_eta).slice(0, 4) === S.planYear);
      const keyOf = (r) => String((S.planBy === 'sup' ? r.c.r_sup : S.planBy === 'proj' ? r.c.r_proj : r.c.r_po) || '—').trim();
      const M = new Map(); const tot = Array.from({ length: 12 }, () => ({ b: 0, u: 0, late: 0 }));
      for (const r of yr) { const k = keyOf(r); const mi = +String(r.c.r_eta).slice(5, 7) - 1; if (!M.has(k)) M.set(k, Array.from({ length: 12 }, () => ({ b: 0, u: 0, late: 0, got: 0 }))); const c = M.get(k)[mi]; const q = D.numOf(r.c.r_qty) || 0; c.b++; c.u += q; tot[mi].b++; tot[mi].u += q; const st = D.receiptState(r); if (st === 'late') { c.late++; tot[mi].late++; } if (st === 'got') c.got++; }
      const max = Math.max(1, ...[...M.values()].flatMap((a) => a.map((c) => c.b)));
      const list = [...M.entries()].sort((a, b) => b[1].reduce((x, c) => x + c.b, 0) - a[1].reduce((x, c) => x + c.b, 0));
      $('#planGrid').innerHTML = `<table class="plan"><thead><tr><th class="pl-k">${S.planBy === 'sup' ? 'ספק' : S.planBy === 'proj' ? 'פרויקט' : 'הזמנה'}</th>${MONTHS.map((m0, i) => `<th data-m="${i}" class="${i === S.planMonth ? 'on' : ''}">${m0}</th>`).join('')}<th>סה"כ</th></tr></thead>
        <tbody>${list.map(([k, a]) => `<tr><th class="pl-k" title="${esc(k)}">${esc(k)}</th>${a.map((c, i) => `<td data-m="${i}" class="${c.b ? 'has' : ''}${c.late ? ' late' : ''}${c.got === c.b && c.b ? ' done' : ''}" style="--h:${(c.b / max).toFixed(3)}" title="${esc(k)} · ${MONTHS[i]}: ${c.b} באצ'ים, ${c.u} יח'${c.late ? ` · ${c.late} באיחור` : ''}">${c.b ? `<b>${c.b}</b><small>${fmtN(c.u)}</small>` : ''}</td>`).join('')}<td class="pl-t"><b>${a.reduce((x, c) => x + c.b, 0)}</b><small>${fmtN(a.reduce((x, c) => x + c.u, 0))}</small></td></tr>`).join('')}</tbody>
        <tfoot><tr><th class="pl-k">סה"כ ${S.planYear}</th>${tot.map((c, i) => `<td data-m="${i}">${c.b ? `<b>${c.b}</b><small>${fmtN(c.u)}</small>` : ''}</td>`).join('')}<td class="pl-t"><b>${tot.reduce((x, c) => x + c.b, 0)}</b><small>${fmtN(tot.reduce((x, c) => x + c.u, 0))}</small></td></tr></tfoot></table>`;
      $('#planGrid').querySelectorAll('[data-m]').forEach((c) => (c.onclick = () => { S.planMonth = +c.dataset.m; draw(); }));
      const det = $('#planDet');
      if (S.planMonth == null) { det.innerHTML = '<p class="muted pad">לחץ על חודש כדי לראות את כל הבאצ\'ים שמגיעים בו.</p>'; return; }
      const mm = yr.filter((r) => +String(r.c.r_eta).slice(5, 7) - 1 === S.planMonth).sort((a, b) => String(a.c.r_eta).localeCompare(String(b.c.r_eta)));
      det.innerHTML = `<header class="ph sticky-h"><h2>${MONTHS[S.planMonth]} ${S.planYear} · ${fmtN(mm.length)} באצ'ים</h2></header>${mm.length ? `<ul class="rlist">${mm.map((r) => `<li class="st-${D.receiptState(r)}"><span class="ship">${esc(r.c.r_ship)}</span><span class="rl-m">${esc(r.c.r_sup || '')} · ${esc(r.c.r_pn || '')} · ${esc(r.c.r_desc || '').slice(0, 40)}</span><b>${fmtN(D.numOf(r.c.r_qty) || 0)}</b><em>${esc(Grid.util.fmtDate(String(r.c.r_eta)))}</em></li>`).join('')}</ul>` : '<p class="muted pad">אין באצ\'ים בחודש הזה.</p>'}`;
    };
    v.innerHTML = `
      <div class="toolbar plan-bar">
        <div class="seg" role="group">${(years.length ? years : [thisY]).map((y) => `<button type="button" data-y="${y}" class="${y === S.planYear ? 'on' : ''}">${y}</button>`).join('')}</div>
        <label class="field inline"><span>שורות לפי</span><select id="planBy"><option value="sup">ספק</option><option value="proj">פרויקט</option><option value="po">הזמנה</option></select></label>
        <button class="btn btn-soft magnetic" id="planExp">${icon('download', 16)}<span>ייצוא לאקסל</span></button>
      </div>
      <section class="card panel plan-wrap"><div id="planGrid" class="plan-scroll"></div></section>
      <section class="card panel" id="planDet"></section>`;
    $('#planBy').value = S.planBy;
    $('#planBy').onchange = (e) => { S.planBy = e.target.value; draw(); };
    v.querySelectorAll('[data-y]').forEach((b) => (b.onclick = () => { S.planYear = +b.dataset.y; S.planMonth = null; renderReceiptPlan(v); }));
    $('#planExp').onclick = () => {
      const yr = rows.filter((r) => +String(r.c.r_eta).slice(0, 4) === S.planYear);
      const keyOf = (r) => String((S.planBy === 'sup' ? r.c.r_sup : S.planBy === 'proj' ? r.c.r_proj : r.c.r_po) || '—').trim();
      const M = new Map(); for (const r of yr) { const k = keyOf(r); if (!M.has(k)) M.set(k, new Array(12).fill(0)); M.get(k)[+String(r.c.r_eta).slice(5, 7) - 1] += D.numOf(r.c.r_qty) || 0; }
      const u = D.me();
      download(XlsxLite.writeXlsx([
        { name: 'פריסה ' + S.planYear, title: `פריסת באצ'ים ${S.planYear} (יחידות)`, subtitle: `SHIP CODE SYSTEM · יוצא ${fmtDateTime(Date.now())}${u ? ' ע"י ' + u.first + ' ' + u.last : ''}`, header: ['', ...MONTHS, 'סה"כ'], rows: [...M.entries()].map(([k, a]) => [k, ...a.map((x) => x || ''), a.reduce((x, y) => x + y, 0)]), style: (ri, ci) => (ci === 0 ? 'bold' : null) },
        { name: "באצ'ים " + S.planYear, title: `כל הבאצ'ים ${S.planYear}`, subtitle: 'SHIP CODE SYSTEM', header: ['SHIP CODE', 'מצב', 'ספק', "מס' הזמנה", 'שורה', 'מק"ט', 'תיאור', "יחידות", 'תאריך צפוי'], types: ['text', 'text', 'text', 'text', 'text', 'text', 'text', 'number', 'date'],
          rows: yr.sort((a, b) => String(a.c.r_eta).localeCompare(String(b.c.r_eta))).map((r) => [r.c.r_ship, D.RSTATE[D.receiptState(r)].label, r.c.r_sup, r.c.r_po, r.c.r_line, r.c.r_pn, r.c.r_desc, D.numOf(r.c.r_qty) ?? '', r.c.r_eta]), style: (ri, ci, v0) => (ci === 0 ? 'bold' : ci === 1 ? ({ 'התקבל': 'good', 'באיחור': 'bad', 'בדרך': 'info' }[v0]) : null) },
      ]), `פריסת-באצים-${S.planYear}.xlsx`);
    };
    draw();
  }

  /* ================= ספקים ================= */
  function renderSuppliers(v) {
    D.ensureSuppliersSchema(); D.syncSuppliers();
    let stats = D.supplierStats();
    v.innerHTML = `
      <div class="toolbar">
        <label class="search">${icon('search', 15)}<input type="search" id="q" placeholder="חיפוש ספק…"></label>
        <div class="tb-group"><button class="btn btn-soft" id="addRow">${icon('plus', 16)}<span>ספק</span></button><button class="btn btn-soft" id="exp">${icon('download', 16)}<span>ייצוא</span></button></div>
        <div class="tb-group"><button class="icon-btn" id="undo" aria-label="ביטול">${icon('undo', 17)}</button><button class="icon-btn" id="redo" aria-label="חזרה">${icon('redo', 17)}</button></div>
        ${viewControls(1)}
        <div class="chips" id="chips"></div>
      </div>
      <p class="muted sm-note sup-note">הרשימה נבנית לבד מגיליון מעקב האספקות. "קוד SHIP CODE" קובע את שלוש האותיות של הספק בקוד — אם ריק, נלקחות שלוש האותיות הראשונות בשם.</p>
      <div class="grid-area" id="gridArea"></div>`;
    const S2 = (r) => stats.get(D.norm(r.c.s_name)) || { pos: new Set(), lines: 0, open: 0, delayed: 0, done: 0, way: 0 };
    const virt = [
      { id: '_code', name: 'קוד בפועל', width: 118, type: 'text', virtual: true, order: 2.5, get: (r) => D.supplierCode(r.c.s_name) },
      { id: '_pos', name: 'הזמנות', width: 106, type: 'number', virtual: true, order: 2.6, get: (r) => S2(r).pos.size },
      { id: '_lines', name: 'שורות', width: 104, type: 'number', virtual: true, order: 2.7, get: (r) => S2(r).lines },
      { id: '_open', name: 'פתוחות', width: 104, type: 'number', virtual: true, order: 2.8, get: (r) => S2(r).open },
      { id: '_late', name: 'בעיכוב', width: 104, type: 'number', virtual: true, order: 2.85, get: (r) => S2(r).delayed },
      { id: '_done', name: 'סופקו %', width: 108, type: 'text', virtual: true, order: 2.9, get: (r) => { const s0 = S2(r); return s0.lines ? Math.round((s0.done / s0.lines) * 100) + '%' : ''; } },
      { id: '_way', name: "באצ'ים בדרך", width: 122, type: 'number', virtual: true, order: 2.95, get: (r) => S2(r).way },
    ];
    const g = new Grid($('#gridArea'), {
      dataset: 'suppliers', label: 'ספקים', rowHeight, wrap: () => S.wrap, onZoom: zoomChanged, cellFont: () => S.view, onSearch: () => renderChips(),
      readOnly: (col) => !(D.can('add') || D.can('admin')), canAdd: () => D.can('add') || D.can('admin'), canDel: () => D.can('admin'), canAdmin: () => D.can('admin'),
      virtualCols: () => virt,
      decorate: (row, col, val, txt) => (col.id === '_late' && +txt ? { cls: 'overdue' } : col.id === '_code' ? { html: `<span class="ship">${esc(txt)}</span>` } : col.virtual ? { cls: 'virtual' } : null),
      onStats: (s0) => setStatus(statsText(s0)), onChange: () => { stats = D.supplierStats(); D.syncBatches(); renderTabs(); }, onFilter: () => renderChips(),
      emptyHtml: '<div><b>אין עדיין ספקים</b><p>ייבא את גיליון מעקב האספקות בלשונית "הזמנות" — הספקים יופיעו כאן לבד.</p></div>',
    });
    S.grid = g; bindViewControls(g);
    $('#q').addEventListener('input', debounce((e) => g.setSearch(e.target.value), 180));
    $('#addRow').onclick = () => { g.appendRows(1); g.focus(); };
    $('#exp').onclick = () => exportGrid(g, 'ספקים');
    $('#undo').onclick = () => g.undo(); $('#redo').onclick = () => g.redo();
  }

  /* ================= גיליונות נוספים (מקובץ אקסל, ריק, 40 מנועים) ================= */
  const ENGINE_COLS = () => [
    { id: 'e_pn', name: 'מכלול', type: 'text', width: 170 }, { id: 'e_ok', name: 'תקין ✔', type: 'check', width: 84 },
    { id: 'e_per', name: 'כמות למנוע', type: 'number', width: 104 }, { id: 'e_note', name: 'הערות', type: 'text', width: 200 },
  ];
  function addSheetMenu(anchor) {
    if (!(D.can('add') || D.can('admin'))) return UI.toast('אין לך הרשאה להוסיף גיליונות.', 'info');
    const r = anchor.getBoundingClientRect();
    UI.menu(r.left, r.bottom + 6, [
      { title: 'גיליון חדש' },
      { label: 'מקובץ אקסל (בחירת גיליון)…', icon: 'upload', action: () => pickFile(EXCEL_ACCEPT, (f) => importSheetFile(f, null)) },
      { label: 'טבלת 40 מנועים', icon: 'engine', action: () => { const sh = Store.addSheet('40 מנועים', 'engines', ENGINE_COLS()); Store.commit(); go('x:' + sh.id); } },
      { label: 'גיליון ריק', icon: 'sheet', action: async () => { const n = await UI.prompt('גיליון ריק', 'שם הגיליון', 'גיליון חדש', 'יצירה'); if (!n) return; const sh = Store.addSheet(n, 'custom', [{ id: 'c' + Store.uid(), name: 'עמודה 1' }, { id: 'c' + Store.uid(), name: 'עמודה 2' }, { id: 'c' + Store.uid(), name: 'עמודה 3' }]); Store.commit(); go('x:' + sh.id); } },
    ]);
  }
  /** ייבוא גיליון מקובץ: לגיליון חדש (sh=null) או לטבלה קיימת (החלפת התוכן) */
  async function importSheetFile(file, target) {
    const prog = UI.progress('קורא את ' + file.name);
    let sheets;
    try { sheets = await XlsxLite.readFile(file, (f, st, d) => prog.set(f * 0.98, st, d)); } catch (e) { prog.fail(); return UI.toast(e.message || 'לא הצלחתי לקרוא את הקובץ.', 'error', 8000); }
    sheets = sheets.filter((x) => x.rows.some((r) => r && r.some((v) => v !== '' && v != null)));
    await prog.done('הקובץ נקרא');
    if (!sheets.length) return UI.toast('לא נמצאו נתונים בקובץ.', 'error');
    const body = document.createElement('div'); body.className = 'import-dlg';
    let si = 0;
    const draw = () => {
      const sh = sheets[si]; const hr = +(body.querySelector('[data-hr]')?.value ?? detectHeader(sh.rows));
      const hs = headersOf(sh, hr); const data = sh.rows.slice(hr + 1).filter((r) => r && r.some((v) => v !== '' && v != null));
      body.innerHTML = `<div class="imp-file">${icon('sheet', 18)}<b>${esc(file.name)}</b><span class="muted">${fmtN(data.length)} שורות · ${fmtN(hs.length)} עמודות</span></div>
        <div class="grid3"><label class="field"><span>גיליון</span><select data-sheet>${sheets.map((x, i) => `<option value="${i}" ${i === si ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
        <label class="field"><span>שורת הכותרות</span><select data-hr>${sh.rows.slice(0, 20).map((r, i) => `<option value="${i}" ${i === hr ? 'selected' : ''}>שורה ${i + 1}: ${esc((r || []).filter((v) => v !== '' && v != null).slice(0, 3).join(' | ').slice(0, 50))}</option>`).join('')}</select></label>
        ${target ? '' : `<label class="field"><span>שם הלשונית</span><input data-name value="${esc(sh.name)}"></label>`}</div>
        <div class="preview"><table><thead><tr>${hs.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${data.slice(0, 5).map((r) => `<tr>${hs.map((_, i) => `<td>${esc(r[i] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
      body.querySelector('[data-sheet]').onchange = (e) => { si = +e.target.value; body.innerHTML = ''; draw(); };
      body.querySelector('[data-hr]').onchange = () => draw();
    };
    draw();
    UI.modal({ title: target ? 'ייבוא לטבלה (החלפת התוכן)' : 'הוספת גיליון מקובץ אקסל', body, wide: true, actions: [{ label: 'ביטול' }, { label: target ? 'ייבוא' : 'הוספת הגיליון', primary: true, icon: 'upload', action: () => {
      const sh = sheets[si]; const hr = +body.querySelector('[data-hr]').value; const hs = headersOf(sh, hr);
      const data = sh.rows.slice(hr + 1).filter((r) => r && r.some((v) => v !== '' && v != null));
      const keep = hs.map((h, i) => !(/^עמודה \d+$/.test(h) && !data.some((r) => r[i] !== '' && r[i] != null)));
      const cols = hs.map((h, i) => (keep[i] ? { id: 'c' + Store.uid(), name: h, type: guessType(h, data.map((r) => r[i])), width: guessWidth(h, data.map((r) => r[i])) } : null));
      let tid, sheetObj;
      if (target) {
        tid = target.tid; sheetObj = target.sh;
        const ds = Store.db.datasets['x_' + tid];
        for (const r of ds.rows) if (!r.deleted) { r.deleted = true; Store.touch(r); }
        for (const c of ds.columns) if (!c.deleted && !(sheetObj.kind === 'engines' && /^e_/.test(c.id))) { c.deleted = true; Store.touch(c); }
        let o = ds.columns.filter((c) => !c.deleted).length;
        cols.forEach((c) => { if (c) { c.order = o++; Store.touch(c); ds.columns.push(c); } });
      } else {
        const name = (body.querySelector('[data-name]').value || sh.name).trim() || sh.name;
        sheetObj = Store.addSheet(name, 'custom', cols.filter(Boolean)); tid = sheetObj.tables[0].id;
      }
      const ds = Store.db.datasets['x_' + tid];
      let o = 0;
      for (const line of data) {
        const row = { id: Store.uid(), o: ++o, createdAt: Store.now(), c: {} };
        cols.forEach((c, i) => { if (c) row.c[c.id] = line[i] ?? ''; });
        Store.touch(row); ds.rows.push(row);
      }
      Store.commit();
      UI.toast(`נקלטו ${fmtN(data.length)} שורות ו-${fmtN(cols.filter(Boolean).length)} עמודות`, 'ok');
      S.sheetTable = tid; go('x:' + sheetObj.id);
    } }] });
  }
  function sheetMenu(id, x, y) {
    const sh = Store.sheets().find((q) => q.id === id); if (!sh) return;
    UI.menu(x, y, [
      { title: sh.name },
      { label: 'שינוי שם…', icon: 'edit', action: async () => { const n = await UI.prompt('שינוי שם', 'שם הגיליון', sh.name); if (n) { sh.name = n; Store.touch(sh); Store.commit(); renderTabs(); renderMain(false); } } },
      { label: 'מחיקת הגיליון', icon: 'trash', danger: true, disabled: !D.can('admin'), action: async () => {
        if (!(await UI.confirm('מחיקת גיליון', `הגיליון "${sh.name}" וכל הטבלאות בו יימחקו.`, 'מחיקה', true))) return;
        for (const t of sh.tables || []) { const ds = Store.db.datasets['x_' + t.id]; if (ds) for (const r of ds.rows) if (!r.deleted) { r.deleted = true; Store.touch(r); } }
        sh.deleted = true; Store.touch(sh); Store.commit(); go('home');
      } },
    ]);
  }
  function renderSheetTab(main, sh, anim) {
    const tables = sh.tables || [];
    if (!tables.length) { Store.addTable(sh, 'טבלה 1', sh.kind === 'engines' ? ENGINE_COLS() : []); Store.commit(); }
    let tid = tables.some((t) => t.id === S.sheetTable) ? S.sheetTable : (sh.tables[0] || {}).id;
    S.sheetTable = tid;
    const eng = sh.kind === 'engines';
    main.innerHTML = `
      <div class="view-head">
        <div class="vh-title">${icon(eng ? 'engine' : 'sheet', 22)}<h1>${esc(sh.name)}</h1></div>
        <div class="seg sub" role="tablist">${sh.tables.map((t) => `<button type="button" role="tab" data-tbl="${t.id}" class="${t.id === tid ? 'on' : ''}">${icon('table', 15)}<span>${esc(t.name)}</span></button>`).join('')}
          <button type="button" class="add-tbl" id="addTbl" title="טבלה חדשה בגיליון">${icon('plus', 15)}<span>טבלה</span></button></div>
      </div>
      <div class="view${anim ? ' enter' : ' static'}" id="view">
        <div class="toolbar">
          <label class="search">${icon('search', 15)}<input type="search" id="q" placeholder="חיפוש בטבלה…"></label>
          ${eng ? `<label class="eng-n">${icon('engine', 16)}<span>מספר מנועים</span><input type="number" id="engN" min="1" value="${esc(sh.engines || 40)}" dir="ltr"></label>` : ''}
          <div class="tb-group">
            <button class="btn btn-soft" id="addRow">${icon('plus', 16)}<span>שורה</span></button>
            <button class="btn btn-soft" id="addCol">${icon('columns', 16)}<span>עמודה</span></button>
            <button class="btn btn-soft" id="imp">${icon('upload', 16)}<span>ייבוא</span></button>
            <button class="btn btn-soft" id="exp">${icon('download', 16)}<span>ייצוא</span></button>
          </div>
          <div class="tb-group"><button class="icon-btn" id="undo" aria-label="ביטול">${icon('undo', 17)}</button><button class="icon-btn" id="redo" aria-label="חזרה">${icon('redo', 17)}</button><button class="icon-btn" id="del" title="מחיקת שורות מסומנות" aria-label="מחיקה">${icon('trash', 17)}</button></div>
          ${viewControls(1)}
          <div class="chips" id="chips"></div>
        </div>
        ${eng ? '<p class="muted sm-note sup-note">מקלידים מק"ט בעמודה "מכלול" (ובעמודה "כמות למנוע" כמה יחידות נכנסות למנוע אחד — ברירת מחדל 1) — הזמנה, מ.א עדכני, ספק, סופק, יתרה וחורגת/חסרה נמשכים לבד מגיליון מעקב האספקות.</p>' : ''}
        <div class="grid-area" id="gridArea"></div>
      </div>`;
    main.querySelectorAll('[data-tbl]').forEach((b) => {
      b.onclick = () => { S.sheetTable = b.dataset.tbl; renderMain(false); };
      b.oncontextmenu = (e) => { e.preventDefault(); const t = sh.tables.find((x) => x.id === b.dataset.tbl);
        UI.menu(e.clientX, e.clientY, [{ title: t.name }, { label: 'שינוי שם…', icon: 'edit', action: async () => { const n = await UI.prompt('שינוי שם', 'שם הטבלה', t.name); if (n) { t.name = n; Store.touch(sh); Store.commit(); renderMain(false); } } },
          { label: 'מחיקת הטבלה', icon: 'trash', danger: true, disabled: sh.tables.length < 2 || !D.can('admin'), action: async () => { if (!(await UI.confirm('מחיקת טבלה', `הטבלה "${t.name}" תימחק.`, 'מחיקה', true))) return; const ds = Store.db.datasets['x_' + t.id]; if (ds) for (const r of ds.rows) if (!r.deleted) { r.deleted = true; Store.touch(r); } sh.tables = sh.tables.filter((x) => x.id !== t.id); Store.touch(sh); Store.commit(); S.sheetTable = null; renderMain(false); } }]); };
    });
    $('#addTbl').onclick = async () => { const n = await UI.prompt('טבלה חדשה', 'שם הטבלה', eng ? 'מנועים ' + (sh.tables.length + 1) : 'טבלה ' + (sh.tables.length + 1), 'יצירה'); if (!n) return; S.sheetTable = Store.addTable(sh, n, eng ? ENGINE_COLS() : [{ id: 'c' + Store.uid(), name: 'עמודה 1' }, { id: 'c' + Store.uid(), name: 'עמודה 2' }]); Store.commit(); renderMain(false); };
    const ds = 'x_' + tid;
    if (!Store.db.datasets[ds]) Store.db.datasets[ds] = { columns: eng ? ENGINE_COLS().map((c, i) => Store.touch(Object.assign({ order: i }, c))) : [], rows: [] };
    let idx = eng ? D.partIndex() : null;
    const calc = new Map();
    const C = (r) => { let x = calc.get(r.id); if (!x || x.k !== r.updatedAt) { x = D.engineCalc(r, idx, +sh.engines || 40); x.k = r.updatedAt; calc.set(r.id, x); } return x; };
    const at = (id, d) => { const c = Store.columns(ds).find((x) => x.id === id); return c ? c.order + d : 50 + d; };
    const virt = eng ? [
      { id: '_po', name: "מס' הזמנה", width: 150, type: 'text', virtual: true, get: (r) => C(r).pos, o: ['e_pn', 0.1] },
      { id: '_due', name: 'מ.א עדכני', width: 110, type: 'date', virtual: true, get: (r) => C(r).due, o: ['e_pn', 0.2] },
      { id: '_sup', name: 'ספק', width: 170, type: 'text', virtual: true, get: (r) => C(r).sup, o: ['e_pn', 0.3] },
      { id: '_req', name: 'דרוש', width: 84, type: 'number', virtual: true, get: (r) => C(r).required ?? '', o: ['e_ok', 0.1] },
      { id: '_got', name: 'סופק', width: 84, type: 'number', virtual: true, get: (r) => (C(r).n ? C(r).supplied : ''), o: ['e_ok', 0.2] },
      { id: '_bal', name: 'יתרה', width: 84, type: 'number', virtual: true, get: (r) => C(r).balance ?? '', o: ['e_ok', 0.3] },
      { id: '_diff', name: 'חורגת / חסרה (כמות למנוע × מנועים)', width: 170, type: 'number', virtual: true, get: (r) => C(r).diff ?? '', o: ['e_ok', 0.4] },
      { id: '_qst', name: 'סטטוס כמות', width: 120, type: 'text', virtual: true, get: (r) => C(r).status, o: ['e_ok', 0.5] },
    ] : [];
    const g = new Grid($('#gridArea'), {
      dataset: ds, label: sh.name, rowHeight, wrap: () => S.wrap, onZoom: zoomChanged, cellFont: () => S.view, onSearch: () => renderChips(),
      readOnly: () => !(D.can('add') || D.can('admin')), canAdd: () => D.can('add') || D.can('admin'), canDel: () => D.can('add') || D.can('admin'), canAdmin: () => D.can('add') || D.can('admin'),
      virtualCols: () => { virt.forEach((x) => (x.order = at(x.o[0], x.o[1]))); return virt; },
      decorate: (row, col, val, txt) => {
        if (col.id === '_qst' && txt) { const cls = txt === 'תקין' ? 'supplied' : /^חורג/.test(txt) ? 'closed' : 'delayed'; return { cls: 'has-chip', html: `<span class="chip c-${cls}">${esc(txt)}</span>` }; }
        if (col.id === '_diff' && txt !== '') return { cls: +val < 0 ? 'qs qs-none' : +val > 0 ? 'qs qs-part' : 'qs qs-full' };
        if (col.id === '_got' && txt !== '') { const x = C(row); return { cls: x.required != null && x.supplied >= x.required ? 'qs qs-full' : x.supplied > 0 ? 'qs qs-part' : 'qs qs-none' }; }
        if (col.virtual) return { cls: 'virtual' };
        return null;
      },
      onStats: (s0) => setStatus(statsText(s0)), onChange: () => { calc.clear(); }, onFilter: () => renderChips(),
      emptyHtml: eng ? '<div><b>הטבלה ריקה</b><p>לחץ "שורה" והקלד מק"ט ו"כמות למנוע". שאר העמודות יתמלאו לבד מגיליון מעקב האספקות. אפשר גם להוסיף עמודות משלך.</p></div>' : '<div><b>הטבלה ריקה</b><p>הוסף שורות ועמודות, או ייבא גיליון מקובץ אקסל.</p></div>',
    });
    S.grid = g; bindViewControls(g);
    $('#q').addEventListener('input', debounce((e) => g.setSearch(e.target.value), 180));
    $('#addRow').onclick = () => { g.appendRows(1); g.focus(); };
    $('#addCol').onclick = () => g.addColumn(g.cols.length - 1, 1);
    $('#imp').onclick = () => pickFile(EXCEL_ACCEPT, (f) => importSheetFile(f, { sh, tid }));
    $('#exp').onclick = () => exportGrid(g, sh.name + ' - ' + (sh.tables.find((t) => t.id === tid) || {}).name);
    $('#undo').onclick = () => g.undo(); $('#redo').onclick = () => g.redo(); $('#del').onclick = () => g.deleteSelectedRows();
    const en = $('#engN'); if (en) en.onchange = () => { sh.engines = Math.max(1, +en.value || 40); Store.touch(sh); Store.commit(); calc.clear(); g.refresh(true); };
    const m0 = main.querySelector('.view-head'); m0 && magnetize(m0);
    g.focus();
  }

  /* ================= ייצוא דשבורדים לאקסל (מעוצב) ================= */
  function exportDashboard(sub, p) {
    const u = D.me(); const when = fmtDateTime(Date.now());
    const subtitle = `מעקב הזמנות רכש · יוצא ${when}${u ? ' ע"י ' + u.first + ' ' + u.last : ''}`;
    const m = D.mapping();
    const sheets = [];
    const pctV = (x) => Math.round(x * 1000) / 1000;
    const ordersSheet = (rows, title) => {
      const st = D.stats(rows, S.newDays);
      const by = new Map();
      if (m.supplier) for (const r of rows) { const c = D.cat(r); const k = String(r.c[m.supplier] || 'ללא ספק').trim(); const o = by.get(k) || { open: 0, delayed: 0, supplied: 0, closed: 0, cancelled: 0 }; o[c]++; by.set(k, o); }
      const late = rows.filter((r) => D.cat(r) === 'delayed');
      const projRows = p ? [] : Store.projects().map((x) => { const s1 = D.stats(D.projectRows(x), S.newDays); const done = s1.supplied + s1.closed; return [x.name, s1.total, s1.open, s1.delayed, s1.supplied, s1.closed, s1.total ? pctV(done / s1.total) : 0]; });
      sheets.push({ name: 'הזמנות', title, subtitle, blocks: [
        { title: 'מדדים', header: ['מדד', 'ערך'], rows: [['סה"כ הזמנות', st.total], ['פתוחות', st.open], ['בעיכוב', st.delayed], ['סופקו', st.supplied], ['סגורות', st.closed], ['בוטלו', st.cancelled], ['חדשות (7 ימים)', st.newer]], style: (ri, ci) => (ci === 0 ? 'bold' : ri === 2 ? 'bad' : ri === 3 ? 'good' : null) },
        ...(projRows.length ? [{ title: 'לפי פרויקט', header: ['פרויקט', 'סה"כ', 'פתוחות', 'בעיכוב', 'סופקו', 'סגורות', 'אחוז השלמה'], rows: projRows, types: ['text', 'number', 'number', 'number', 'number', 'number', 'pct'], style: (ri, ci, v0) => (ci === 3 && v0 ? 'bad' : ci === 6 ? (v0 >= 1 ? 'good' : null) : null) }] : []),
        ...(by.size ? [{ title: 'לפי ספק', header: ['שם ספק', 'פתוחות', 'בעיכוב', 'סופקו', 'סגורות'], rows: [...by.entries()].sort((a, b) => (b[1].open + b[1].delayed) - (a[1].open + a[1].delayed)).map(([k, o]) => [k, o.open, o.delayed, o.supplied, o.closed]), style: (ri, ci, v0) => (ci === 2 && v0 ? 'bad' : null) }] : []),
      ] });
      if (late.length) {
        const cols = ['order', 'line', 'part', 'desc', 'supplier', 'project', 'qty', 'qtySupplied', 'due', 'status', 'update'].filter((k) => m[k]);
        const cd = cols.map((k) => Store.columns('orders').find((c) => c.id === m[k])).filter(Boolean);
        sheets.push({ name: 'הזמנות בעיכוב', title: 'הזמנות בעיכוב', subtitle, header: cd.map((c) => c.name), types: cd.map((c) => (c.type === 'number' || c.type === 'date' ? c.type : 'text')), rows: late.map((r) => cd.map((c) => r.c[c.id] ?? '')), style: (ri, ci) => (cd[ci].id === m.status ? 'bad' : null) });
      }
    };
    const bomSheet = () => {
      const bp = p ? D.bomProgress(p) : D.bomProgressAll();
      const groups = p ? [{ name: p.name, assemblies: bp.assemblies || [] }] : bp.groups;
      const rows = []; const missing = [];
      for (const gr of groups) for (const a of gr.assemblies || []) { rows.push([gr.name, a.name, a.items.length, a.cnt.done, a.cnt.ordered, a.cnt.late, a.cnt.missing, pctV(a.pct)]); for (const i of a.items) if (i.state !== 'done') missing.push([gr.name, a.name, i.part || '', i.req, isFinite(i.got) ? i.got : 0, D.LINE_STATE[i.state].label]); }
      if (!rows.length) return;
      sheets.push({ name: 'BOM מכלולים', title: 'BOM — השלמה לפי מכלול', subtitle, header: ['פרויקט', 'מכלול', 'מק"טים', 'סופקו', 'הוזמנו', 'בעיכוב', 'לא הוזמנו', 'אחוז השלמה'], types: ['text', 'text', 'number', 'number', 'number', 'number', 'number', 'pct'], rows, style: (ri, ci, v0) => (ci === 7 ? (v0 >= 1 ? 'good' : v0 < 0.5 ? 'warn' : null) : ci === 5 && v0 ? 'bad' : ci === 6 && v0 ? 'warn' : null) });
      if (missing.length) sheets.push({ name: 'BOM חסרים', title: 'מק"טים שעוד לא סופקו', subtitle, header: ['פרויקט', 'מכלול', 'מק"ט', 'נדרש', 'סופק', 'מצב'], rows: missing, style: (ri, ci, v0) => (ci === 5 ? ({ 'בעיכוב': 'bad', 'לא הוזמן': 'warn', 'הוזמן': 'info' }[v0] || null) : null) });
    };
    const rcvSheet = () => {
      const rows = D.receiptsFor(p); if (!rows.length) return;
      const s0 = D.receiptStats(rows);
      const map2 = (mp) => [...mp.entries()].map(([k, o]) => [k, o.got + o.way + o.late, o.got, o.way, o.late]);
      sheets.push({ name: 'קבלת סחורה', title: 'קבלת סחורה — סיכום', subtitle, blocks: [
        { title: 'מדדים', header: ['מדד', 'ערך'], rows: [['משלוחים', s0.all], ['התקבלו', s0.got], ['בדרך', s0.way], ['באיחור', s0.late], ['צפויים השבוע', s0.week], ['התקבלו היום', s0.today], ['יחידות שהתקבלו', s0.qtyGot], ['יחידות בכל המשלוחים', s0.qtyAll]], style: (ri, ci) => (ci === 0 ? 'bold' : ri === 1 ? 'good' : ri === 3 ? 'bad' : null) },
        { title: 'לפי ספק', header: ['שם ספק', 'משלוחים', 'התקבלו', 'בדרך', 'באיחור'], rows: map2(s0.bySup), style: (ri, ci, v0) => (ci === 4 && v0 ? 'bad' : ci === 2 && v0 ? 'good' : null) },
        ...(p ? [] : [{ title: 'לפי פרויקט', header: ['פרויקט', 'משלוחים', 'התקבלו', 'בדרך', 'באיחור'], rows: map2(s0.byProj), style: (ri, ci, v0) => (ci === 4 && v0 ? 'bad' : null) }]),
      ] });
      const cols = Store.columns('receipts');
      sheets.push({ name: 'משלוחים', title: 'כל המשלוחים', subtitle, header: ['מצב', ...cols.map((c) => c.name)], types: ['text', ...cols.map((c) => (['number', 'date', 'check'].includes(c.type) ? c.type : 'text'))],
        rows: rows.map((r) => [D.RSTATE[D.receiptState(r)].label, ...cols.map((c) => (c.type === 'check' ? (r.c[c.id] === true ? true : '') : r.c[c.id] ?? ''))]),
        style: (ri, ci, v0) => (ci === 0 ? ({ 'התקבל': 'good', 'באיחור': 'bad', 'בדרך': 'info' }[v0]) : ci === 1 ? 'bold' : null) });
      const rb = D.bomReceived(p);
      if (rb.asm.size) sheets.push({ name: 'BOM מול קבלות', title: 'BOM מול קבלות — מה כבר במחסן', subtitle, header: ['מכלול', 'מק"טים', 'מק"טים מלאים', 'יחידות נדרשות', 'יחידות שהתקבלו', 'אחוז'], types: ['text', 'number', 'number', 'number', 'number', 'pct'],
        rows: [...rb.asm.entries()].map(([n, a]) => [n, a.lines, a.full, a.req, a.got, a.req ? pctV(a.got / a.req) : 0]), style: (ri, ci, v0) => (ci === 5 ? (v0 >= 1 ? 'good' : v0 > 0 ? 'warn' : 'bad') : null) });
    };
    let name;
    if (sub === 'odash') { name = 'דשבורד הזמנות'; ordersSheet(Store.rows('orders'), name); }
    else if (sub === 'bdash') { name = 'דשבורד BOM'; bomSheet(); }
    else if (sub === 'rdash' || sub === 'rbom' || sub === 'rbomp') { name = p ? 'קבלת סחורה ' + p.name : 'דשבורד קבלות'; rcvSheet(); }
    else if (sub === 'dashboard' && p) { name = 'דשבורד ' + p.name; ordersSheet(D.projectRows(p), name); bomSheet(); rcvSheet(); }
    else { name = 'דשבורד משולב'; ordersSheet(Store.rows('orders'), name); bomSheet(); rcvSheet(); }
    if (!sheets.length) return UI.toast('אין עדיין נתונים לייצוא בדשבורד הזה.', 'info');
    download(XlsxLite.writeXlsx(sheets), `${name}-${D.today()}.xlsx`);
    UI.toast(`הקובץ ירד — ${sheets.length} גיליונות`, 'ok');
  }

  /* ================= דשבורד ================= */
  const KPI_IC = { all: 'box', notDone: 'cloud', supplied: 'check', closed: 'lock', delayed: 'alert', new: 'plus', lines: 'table', asm: 'layers', done: 'check', ordered: 'cloud', late: 'alert', missing: 'x' };
  function kpiCards(tiles, total, clickable = true) {
    return `<section class="kpis" aria-label="מדדי הזמנות">${tiles.map(([k, l, n, sub], i) => {
      const share = total ? Math.min(1, n / total) : 0;
      const tag = clickable ? 'button' : 'div';
      return `<${tag} class="kpi k-${k}" ${clickable ? `data-cf="${k}" type="button"` : ''} style="--d:${i}">
        <span class="kpi-top"><span class="kpi-ic">${icon(KPI_IC[k], 17)}</span><span class="kpi-l">${l}</span></span>
        <b class="kpi-n" data-count="${n}">${fmtN(n)}</b>
        <span class="kpi-bar" aria-hidden="true"><i style="--w:${(k === 'all' ? 1 : share) * 100}%"></i></span>
        <span class="kpi-s">${esc(sub || '')}</span></${tag}>`;
    }).join('')}</section>`;
  }
  function ring(pctVal, size, color, label, light) {
    const r = size / 2 - 9;
    return `<svg class="ring${light ? ' light' : ''}" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" class="ring-track"/>
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" class="ring-val${Math.round(pctVal * 100) ? '' : ' zero'}" pathLength="100" style="--v:${Math.round(pctVal * 100)};stroke:${color}" transform="rotate(-90 ${size / 2} ${size / 2})"/>
    </svg><span class="ring-c${light ? ' light' : ''}"><b data-count="${Math.round(pctVal * 100)}" data-suffix="%">${Math.round(pctVal * 100)}%</b><em>${label}</em></span>`;
  }
  function renderDashboard(v, p) {
    const m = D.mapping();
    const rows = D.projectRows(p);
    const s = D.stats(rows, S.newDays);
    const bp = D.bomProgress(p);
    const done = s.supplied + s.closed;
    const active = s.total - s.cancelled;
    const delivery = active ? done / active : 0;
    const tiles = [
      ['all', 'הזמנות קיימות', s.total, 'בפרויקט'],
      ['notDone', 'נשארו פתוחות', s.notDone, s.total ? pct(s.notDone / s.total) + ' מההזמנות' : ''],
      ['supplied', 'סופקו', s.supplied, s.total ? pct(s.supplied / s.total) + ' מההזמנות' : ''],
      ['closed', 'סגורות', s.closed, s.total ? pct(s.closed / s.total) + ' מההזמנות' : ''],
      ['delayed', 'בעיכוב / דורש טיפול', s.delayed, m.due ? 'כולל באיחור לפי תאריך' : ''],
      ['new', 'חדשות', s.newer, `ב-${S.newDays} הימים האחרונים`],
    ];
    const headline = !s.total ? 'עוד אין הזמנות בפרויקט' : s.delayed ? `${s.delayed} הזמנות דורשות טיפול` : 'כל ההזמנות בזמן';
    v.innerHTML = `
      ${!m.project || !m.status ? `<div class="banner">${icon('alert', 16)}<span>${!m.project ? 'לא הוגדרה עמודת פרויקט' : 'לא הוגדרה עמודת סטטוס'} — הדשבורד צריך אותה כדי לספור נכון.</span><button class="btn btn-soft sm" id="fixCols">הגדרת עמודות</button></div>` : ''}
      <section class="hero" style="--pc:${p.color}">
        <div class="hero-fan" aria-hidden="true">${fanSvg(420, true)}</div>
        <div class="hero-txt">
          <h2>${esc(headline)}</h2>
          <p>${fmtN(s.total)} הזמנות · ${fmtN(done)} הושלמו · ${fmtN(s.notDone)} פתוחות${bp.count ? ` · ${fmtN(bp.count)} מק"טים ב-BOM` : ''}</p>
          <div class="hero-meter"><span>התקדמות אספקה</span><div class="hm-bar"><i style="--w:${delivery * 100}%"></i></div><b data-count="${Math.round(delivery * 100)}" data-suffix="%">${pct(delivery)}</b></div>
        </div>
        <div class="hero-rings">
          <div class="ring-box">${ring(delivery, 132, 'var(--st-supplied)', 'אספקות הושלמו')}</div>
          <div class="ring-box">${ring(bp.overall, 132, '#8FB3FF', bp.count ? 'השלמת BOM' : 'אין BOM עדיין')}</div>
        </div>
      </section>
      ${kpiCards(tiles, s.total)}
      <div class="dash-grid">
        <section class="card panel span2">
          <header class="ph"><h2>מצב ההזמנות</h2><div class="seg mini">${[7, 14, 30].map((d) => `<button type="button" data-nd="${d}" class="${S.newDays === d ? 'on' : ''}">${d} ימים</button>`).join('')}</div></header>
          ${statusBar(s)}
        </section>
        <section class="card panel span2 bom-panel">
          <header class="ph"><h2>השלמת מכלולים לפי BOM</h2><button class="btn btn-ghost sm" data-go="bom">${icon('layers', 15)}<span>ניהול BOM</span></button></header>
          ${bp.count ? bomOverview(bp) : `<div class="empty-mini">${icon('layers', 22)}<p>עוד אין BOM לפרויקט. ייבא את טבלת ה-BOM כדי לראות את אחוז ההשלמה של כל מכלול.</p><button class="btn btn-soft" data-go="bom">ייבוא BOM</button></div>`}
        </section>
        <section class="card panel">
          <header class="ph"><h2>באיחור</h2><span class="muted">${m.due ? 'לפי תאריך אספקה' : ''}</span></header>
          ${orderList(rows.filter((r) => D.cat(r) === 'delayed').sort((a, b) => String(a.c[m.due] || '9').localeCompare(String(b.c[m.due] || '9'))).slice(0, 8), 'late')}
        </section>
        <section class="card panel">
          <header class="ph"><h2>אספקות קרובות</h2><span class="muted">14 הימים הבאים</span></header>
          ${m.due ? orderList(rows.filter((r) => { const d = String(r.c[m.due] || ''); const c = D.cat(r); return c === 'open' && d >= D.today() && d <= new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10); }).sort((a, b) => String(a.c[m.due]).localeCompare(String(b.c[m.due]))).slice(0, 8), 'soon') : '<p class="muted pad">הגדר עמודת "תאריך אספקה" כדי לראות אספקות קרובות.</p>'}
        </section>
        <section class="card panel span2">
          <header class="ph"><h2>הזמנות פתוחות לפי ספק</h2></header>
          ${supplierBars(rows)}
        </section>
      </div>`;
    v.querySelectorAll('[data-cf]').forEach((b) => (b.onclick = () => { S.route.sub = 'orders'; sessionStorage.setItem('pt.route', JSON.stringify(S.route)); renderMain(); S.catFilter = b.dataset.cf === 'all' ? null : b.dataset.cf; S.grid && (S.grid.refresh(), renderChips(), renderQuick()); }));
    v.querySelectorAll('[data-nd]').forEach((b) => (b.onclick = () => { S.newDays = +b.dataset.nd; renderMain(false); }));
    v.querySelectorAll('[data-go]').forEach((b) => (b.onclick = () => go(p.id, b.dataset.go)));
    v.querySelectorAll('[data-asm]').forEach((b) => (b.onclick = () => asmDialog(bp, b.dataset.asm)));
    const fx = $('#fixCols'); fx && (fx.onclick = () => columnsDialog());
    bindTips(v);
  }
  function statusBar(s) {
    const parts = D.CAT_ORDER.map((k) => [k, s[k]]).filter(([, n]) => n > 0);
    const tot = parts.reduce((a, [, n]) => a + n, 0);
    if (!tot) return '<p class="muted pad">אין עדיין הזמנות בפרויקט.</p>';
    return `<div class="stack" role="img" aria-label="${parts.map(([k, n]) => `${D.CATS[k].label} ${n}`).join(', ')}">${parts.map(([k, n]) => `<span class="seg-b c-${k}" style="flex:${n}" data-tip="${D.CATS[k].label}: ${n} (${pct(n / tot)})"></span>`).join('')}</div>
      <ul class="legend">${D.CAT_ORDER.map((k) => `<li><i class="sw c-${k}"></i><span>${D.CATS[k].label}</span><b>${fmtN(s[k])}</b><em>${tot ? pct(s[k] / tot) : ''}</em></li>`).join('')}${s.cancelled ? `<li><i class="sw c-cancelled"></i><span>בוטלו</span><b>${s.cancelled}</b><em></em></li>` : ''}</ul>`;
  }
  function orderList(rows, kind) {
    const m = D.mapping();
    if (!rows.length) return `<p class="muted pad">${kind === 'late' ? 'אין הזמנות באיחור. ' : 'אין אספקות מתוכננות בטווח הזה.'}</p>`;
    const days = (d) => Math.round((new Date(d) - new Date(D.today())) / 864e5);
    return `<ul class="olist">${rows.map((r) => {
      const d = String(r.c[m.due] || '');
      const dd = /^\d{4}-/.test(d) ? days(d) : null;
      return `<li><div><b>${esc(r.c[m.order] ?? '—')}</b><span>${esc([r.c[m.part], r.c[m.supplier]].filter(Boolean).join(' · '))}</span></div>
        <div class="ol-d ${kind}">${d ? Grid.util.fmtDate(d) : '—'}${dd != null ? `<em>${dd < 0 ? `${-dd} ימי איחור` : dd === 0 ? 'היום' : `בעוד ${dd} ימים`}</em>` : ''}</div></li>`;
    }).join('')}</ul>`;
  }
  function supplierBars(rows) {
    const m = D.mapping();
    if (!m.supplier) return '<p class="muted pad">הגדר עמודת "שם ספק" (בכפתור עמודות) כדי לראות פילוח לפי ספק.</p>';
    const by = new Map();
    for (const r of rows) {
      const c = D.cat(r); if (c !== 'open' && c !== 'delayed') continue;
      const k = String(r.c[m.supplier] || 'ללא ספק').trim();
      const o = by.get(k) || { open: 0, delayed: 0 }; o[c]++; by.set(k, o);
    }
    const list = [...by.entries()].sort((a, b) => (b[1].open + b[1].delayed) - (a[1].open + a[1].delayed)).slice(0, 10);
    if (!list.length) return '<p class="muted pad">אין הזמנות פתוחות.</p>';
    const max = Math.max(...list.map(([, o]) => o.open + o.delayed));
    return `<div class="bars">${list.map(([k, o]) => `<div class="bar-row"><span class="bar-l" title="${esc(k)}">${esc(k)}</span>
      <div class="bar-t"><div class="bar-f" style="width:${((o.open + o.delayed) / max) * 100}%">${o.open ? `<span class="c-open" style="flex:${o.open}" data-tip="${esc(k)} · פתוחות בזמן: ${o.open}"></span>` : ''}${o.delayed ? `<span class="c-delayed" style="flex:${o.delayed}" data-tip="${esc(k)} · בעיכוב: ${o.delayed}"></span>` : ''}</div></div>
      <b class="bar-v">${o.open + o.delayed}</b></div>`).join('')}</div>
      <ul class="legend inline"><li><i class="sw c-open"></i><span>פתוחות בזמן</span></li><li><i class="sw c-delayed"></i><span>בעיכוב</span></li></ul>`;
  }

  /* ---------- מכלולים: מד "מאוורר" ---------- */
  function fanGauge(a, size = 112) {
    const items = a.items; const n = items.length;
    const r = size / 2 - 8, cx = size / 2, cy = size / 2;
    const gap = n > 1 ? Math.min(6, 160 / n) : 0;
    const seg = 360 / n;
    const col = { done: 'var(--st-supplied)', ordered: 'var(--st-open)', late: 'var(--st-delayed)', missing: 'var(--track)' };
    const arc = (a0, a1) => {
      const p = (deg) => { const t = ((deg - 90) * Math.PI) / 180; return [cx + r * Math.cos(t), cy + r * Math.sin(t)]; };
      const [x0, y0] = p(a0), [x1, y1] = p(a1);
      return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
    };
    let paths = '';
    const track = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" class="fan-track" stroke-width="9"/>`;
    if (n === 1) paths = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${col[items[0].state]}" stroke-width="9" pathLength="1" class="seg-arc" style="--i:0" transform="rotate(-90 ${cx} ${cy})"/>`;
    else items.forEach((it, i) => { const a0 = i * seg + gap / 2, a1 = (i + 1) * seg - gap / 2; paths += `<path d="${arc(a0, a1)}" fill="none" stroke="${col[it.state]}" stroke-width="9" stroke-linecap="butt" pathLength="1" class="seg-arc" style="--i:${i}"><title>${esc(String(it.part ?? ''))} · ${D.LINE_STATE[it.state].label}</title></path>`; });
    paths = track + paths;
    return `<svg class="fan" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">${paths}<circle cx="${cx}" cy="${cy}" r="${r - 13}" class="fan-hub"/></svg>`;
  }
  function bomOverview(bp, gkey = '') {
    const asms = [...bp.assemblies].sort((a, b) => a.pct - b.pct);
    const tot = { done: 0, ordered: 0, late: 0, missing: 0 };
    asms.forEach((a) => Object.keys(tot).forEach((k) => (tot[k] += a.cnt[k])));
    return `<div class="bom-head"><div class="bom-overall"><b data-count="${Math.round(bp.overall * 100)}" data-suffix="%">${pct(bp.overall)}</b><span>השלמה כוללת · ${fmtN(bp.count)} מק"טים ב-${asms.length} מכלולים</span></div>
      <ul class="legend inline">${Object.entries(D.LINE_STATE).map(([k, s]) => `<li><i class="sw ${k === 'missing' ? 'c-missing' : 'c-' + s.cls}"></i><span>${s.label}</span><b>${tot[k]}</b></li>`).join('')}</ul></div>
      <div class="asm-grid">${asms.map((a, i) => `
        <button class="asm" type="button" data-asm="${esc(a.name)}" data-g="${esc(gkey)}" style="--d:${i}">
          <div class="asm-g">${fanGauge(a)}<b class="asm-p" data-count="${Math.round(a.pct * 100)}" data-suffix="%">${pct(a.pct)}</b></div>
          <div class="asm-t"><b>${esc(a.name)}</b><span>${a.cnt.done}/${a.items.length} מק"טים סופקו${a.cnt.late ? ` · <em class="t-late">${a.cnt.late} בעיכוב</em>` : ''}${a.cnt.missing ? ` · ${a.cnt.missing} לא הוזמנו` : ''}</span></div>
        </button>`).join('')}</div>`;
  }
  function asmDialog(bp, name, gkey) {
    const src = gkey != null && bp.groups ? bp.groups.find((g) => g.key === gkey) : bp;
    const a = src && src.assemblies.find((x) => x.name === name); if (!a) return;
    const m = D.mapping(); const bm = D.bomMapping();
    UI.modal({
      title: `מכלול ${a.name} · ${pct(a.pct)}`, wide: true,
      body: `<table class="mini-table"><thead><tr><th>מק"ט</th><th>תיאור</th><th>נדרש</th><th>סופק</th><th>מצב</th><th>הזמנות</th></tr></thead><tbody>${a.items.map((i) => `
        <tr><td dir="ltr" class="mono">${esc(i.part ?? '')}</td><td>${esc(i.line.c[bm.desc] ?? '')}</td><td>${fmtN(i.req)}</td><td>${isFinite(i.got) ? fmtN(i.got) : '✓'}</td>
        <td><span class="chip ${i.state === 'missing' ? 'c-missing' : 'c-' + D.LINE_STATE[i.state].cls}">${D.LINE_STATE[i.state].label}</span></td>
        <td>${i.orders.map((o) => esc(o.c[m.order] ?? '')).filter(Boolean).join(', ') || '—'}</td></tr>`).join('')}</tbody></table>`,
      actions: [{ label: 'סגירה' }],
    });
  }
  const inBomP = (r, p) => { const v = D.bomProjOf(r); return v ? v === D.projKey(p) : r.p === p.id; };
  const bomRoleOf = (id) => { const bm = D.bomMapping(); const r = D.BOM_ROLES.find((x) => bm[x.key] === id); return r ? r.label : ''; };

  /* ================= טבלת BOM (כללית או של פרויקט) ================= */
  function renderBom(v, p) {
    const bm = D.bomMapping();
    v.innerHTML = `
      <div id="bomSummary" class="bom-summary"></div>
      <div class="toolbar">
        <label class="search">${icon('search', 15)}<input type="search" id="q" placeholder="חיפוש ב-BOM…"></label>
        <div class="tb-group">
          <button class="btn btn-soft" id="addRow">${icon('plus', 16)}<span>שורה</span></button>
          <button class="btn btn-soft" id="imp">${icon('upload', 16)}<span>ייבוא BOM</span></button>
          <button class="btn btn-soft" id="exp">${icon('download', 16)}<span>ייצוא</span></button>
        </div>
        <div class="tb-group">
          <button class="icon-btn" id="undo" title="ביטול (Ctrl+Z)" aria-label="ביטול">${icon('undo', 17)}</button>
          <button class="icon-btn" id="redo" title="חזרה (Ctrl+Y)" aria-label="חזרה">${icon('redo', 17)}</button>
        </div>
        ${moreButton()}
        <div class="more-tools" id="moreTools" ${S.moreOpen ? '' : 'hidden'}>
          <div class="tb-group mt-i" style="--i:0">
            <button class="icon-btn" id="bulk" title="הזנת ערך לכל המסומנים (Ctrl+Enter)" aria-label="הזנה מרובה">${icon('wand', 17)}</button>
            <button class="icon-btn" id="del" title="מחיקת שורות מסומנות" aria-label="מחיקת שורות">${icon('trash', 17)}</button>
            <button class="btn btn-ghost danger-ghost" id="clearTbl" title="מחיקת כל השורות בטבלה">${icon('trash', 16)}<span>מחיקת הטבלה</span></button>
          </div>
          ${viewControls(1)}
          <div class="tb-group mt-i" style="--i:3"><button class="btn btn-ghost" id="colsBtn">${icon('columns', 16)}<span>עמודות</span></button></div>
        </div>
        <div class="chips" id="chips"><span class="muted sm-note">המצב של כל מק"ט מחושב מהזמנות הפרויקט שלו</span></div>
      </div>
      <div class="grid-area" id="gridArea"></div>`;
    let cache = null;
    const prog = () => (cache ||= p ? D.bomProgress(p) : D.bomProgressAll());
    const virt = [
      { id: '_st', name: 'מצב אספקה', width: 120, type: 'text', virtual: true, get: (r) => { const i = prog().lines.get(r.id); return i ? D.LINE_STATE[i.state].label : ''; } },
      { id: '_got', name: 'סופק', width: 80, type: 'number', virtual: true, get: (r) => { const i = prog().lines.get(r.id); return i && isFinite(i.got) ? i.got : i ? i.req : ''; } },
      { id: '_ord', name: 'הזמנות מקושרות', width: 180, type: 'text', virtual: true, get: (r) => { const i = prog().lines.get(r.id); const m = D.mapping(); return i ? i.orders.map((o) => o.c[m.order]).filter(Boolean).join(', ') : ''; } },
    ];
    const g = new Grid($('#gridArea'), {
      dataset: 'bom', label: p ? 'BOM ' + p.name : 'BOM', rowHeight, wrap: () => S.wrap, onZoom: zoomChanged, cellFont: () => S.view, noFreeze: (c) => D.noFreeze(c), onSearch: () => renderChips(),
      filter: p ? (r) => inBomP(r, p) : null,
      defaults: () => (p ? { [bm.project]: p.name } : {}),
      readOnly: () => !D.can('bom'), colLocked: () => !D.can('bom'),
      canAdd: () => D.can('bom'), canDel: () => D.can('bom'), canAdmin: () => D.can('admin'),
      virtualCols: () => { cache = null; return virt; },
      colRole: bomRoleOf,
      decorate: (row, col, val, txt) => {
        if (col.id === '_st' && txt) { const i = prog().lines.get(row.id); return { cls: 'has-chip', html: `<span class="chip ${i.state === 'missing' ? 'c-missing' : 'c-' + D.LINE_STATE[i.state].cls}">${esc(txt)}</span>` }; }
        if (col.virtual) return { cls: 'virtual' };
        if (!p && col.id === bm.project && txt) { const pc = D.projectColor(txt); if (pc) return { html: `<span class="ptag" style="--pc:${pc}"><i class="pdot"></i>${esc(txt)}</span>` }; }
        return null;
      },
      onStats: (s) => setStatus(statsText(s)),
      onChange: () => { cache = null; const r = D.syncProjects(); r.created.forEach((x) => S.newTabs.add(x.id)); renderTabs(); renderBomSummary(); },
      onFilter: () => renderChips(),
      columnMenuExtra: (col) => [{ label: 'תפקיד העמודה…', icon: 'link', action: () => columnsDialog(col.id, 'bom') }],
      emptyHtml: `<div><b>אין עדיין BOM${p ? ' ל-' + esc(p.name) : ''}</b><p>ייבא את קובץ ה-BOM בכפתור "ייבוא BOM" או בגרירה לחלון. כל שורה צריכה מכלול, מק"ט וכמות${p ? '' : ', ועמודת פרויקט (או שתבחר פרויקט בייבוא)'}.</p></div>`,
    });
    applyCaps({ addRow: 'bom', imp: 'import', del: 'bom', bulk: 'bom', clearTbl: 'admin', colsBtn: 'admin' });
    $('#clearTbl').onclick = () => clearTableDialog('bom', p);
    S.grid = g;
    bindViewControls(g);
    $('#q').addEventListener('input', debounce((e) => g.setSearch(e.target.value), 180));
    $('#addRow').onclick = () => { g.appendRows(1); g.focus(); };
    $('#imp').onclick = () => importFlow('bom', p);
    $('#exp').onclick = () => exportGrid(g, p ? 'BOM ' + p.name : 'BOM');
    $('#undo').onclick = () => g.undo(); $('#redo').onclick = () => g.redo();
    $('#bulk').onclick = () => g.bulkValueDialog(); $('#del').onclick = () => g.deleteSelectedRows();
    $('#colsBtn').onclick = () => columnsDialog(null, 'bom');
    renderBomSummary();
    if (S.bomFilter) { g.filters._st = new Set([S.bomFilter]); S.bomFilter = null; g.refresh(); renderChips(); }
    g.focus();
  }
  function renderBomSummary() {
    const el = $('#bomSummary'); if (!el) return;
    const p = currentProject();
    const bp = p ? D.bomProgress(p) : D.bomProgressAll();
    if (!bp.count) { el.innerHTML = ''; return; }
    if (p) el.innerHTML = `<section class="card panel">${bomOverview(bp)}</section>`;
    else {
      const t = bp.cnt;
      el.innerHTML = `<section class="card panel bom-strip"><div class="bom-overall"><b data-count="${Math.round(bp.overall * 100)}" data-suffix="%">${pct(bp.overall)}</b><span>השלמה כוללת · ${fmtN(bp.count)} מק"טים ב-${bp.groups.length} פרויקטים</span></div>
        <ul class="legend inline">${Object.entries(D.LINE_STATE).map(([k, s]) => `<li><i class="sw ${k === 'missing' ? 'c-missing' : 'c-' + s.cls}"></i><span>${s.label}</span><b>${fmtN(t[k])}</b></li>`).join('')}</ul>
        <button class="btn btn-ghost sm" data-go-bdash>${icon('chart', 15)}<span>לדשבורד BOM</span></button></section>`;
      const b = el.querySelector('[data-go-bdash]'); b && (b.onclick = () => go('bom', 'bdash'));
    }
    el.querySelectorAll('[data-asm]').forEach((b) => (b.onclick = () => asmDialog(bp, b.dataset.asm)));
    countUp(el, true);
  }

  /* ================= השוואת פרויקטים ================= */
  function compareTable() {
    const ps = Store.projects();
    if (!ps.length) return `<div class="empty-mini">${icon('layers', 22)}<p>עוד אין פרויקטים. הם נפתחים לבד מעמודת הפרויקט בטבלת ההזמנות או ב-BOM.</p></div>`;
    return `<div class="table-wrap"><table class="ov-table"><thead><tr><th>פרויקט</th><th>הזמנות</th><th>פתוחות</th><th>סופקו</th><th>סגורות</th><th>בעיכוב</th><th>חדשות</th><th class="w-bar">התפלגות</th><th>השלמת BOM</th></tr></thead><tbody>
      ${ps.map((p, i) => {
        const s = D.stats(D.projectRows(p), S.newDays); const bp = D.bomProgress(p);
        const parts = D.CAT_ORDER.filter((k) => s[k]);
        return `<tr data-p="${p.id}" style="--d:${i}"><td><span class="ptag" style="--pc:${p.color}"><i class="pdot"></i>${esc(p.name)}</span>${Store.isUnlocked(p.id) ? '' : ` <span class="lock">${icon('lock', 12)}</span>`}</td>
        <td>${fmtN(s.total)}</td><td>${fmtN(s.notDone)}</td><td>${fmtN(s.supplied)}</td><td>${fmtN(s.closed)}</td><td class="${s.delayed ? 't-late' : ''}">${fmtN(s.delayed)}</td><td>${fmtN(s.newer)}</td>
        <td class="w-bar"><div class="stack thin">${parts.map((k) => `<span class="seg-b c-${k}" style="flex:${s[k]}" data-tip="${D.CATS[k].label}: ${s[k]}"></span>`).join('') || '<span class="seg-b c-missing" style="flex:1"></span>'}</div></td>
        <td>${bp.count ? `<div class="pbar"><div style="width:${pct(bp.overall)}"></div></div><b class="pnum">${pct(bp.overall)}</b>` : '<span class="muted">—</span>'}</td></tr>`;
      }).join('')}</tbody></table></div>`;
  }
  function bindCommon(v) {
    v.querySelectorAll('[data-p]').forEach((el) => (el.onclick = () => go(el.dataset.p, 'dashboard')));
    v.querySelectorAll('[data-nd]').forEach((b) => (b.onclick = () => { S.newDays = +b.dataset.nd; renderMain(false); }));
    bindTips(v);
  }
  /** לחיצה על מדד פותחת את טבלת ההזמנות מסוננת */
  function bindKpiToOrders(v, tab) {
    v.querySelectorAll('[data-cf]').forEach((b) => (b.onclick = () => {
      S.route = { tab, sub: 'orders' }; sessionStorage.setItem('pt.route', JSON.stringify(S.route));
      renderTabs(); renderMain(); S.catFilter = b.dataset.cf === 'all' ? null : b.dataset.cf; S.grid && (S.grid.refresh(), renderChips(), renderQuick());
    }));
  }
  const ordersKpis = (s) => [
    ['all', 'הזמנות קיימות', s.total, ''],
    ['notDone', 'נשארו פתוחות', s.notDone, s.total ? pct(s.notDone / s.total) + ' מההזמנות' : ''],
    ['supplied', 'סופקו', s.supplied, s.total ? pct(s.supplied / s.total) + ' מההזמנות' : ''],
    ['closed', 'סגורות', s.closed, s.total ? pct(s.closed / s.total) + ' מההזמנות' : ''],
    ['delayed', 'בעיכוב / דורש טיפול', s.delayed, D.mapping().due ? 'כולל באיחור לפי תאריך' : ''],
    ['new', 'חדשות', s.newer, `ב-${S.newDays} הימים האחרונים`],
  ];
  const newDaysSeg = () => `<div class="seg mini">${[7, 14, 30].map((d) => `<button type="button" data-nd="${d}" class="${S.newDays === d ? 'on' : ''}">${d} ימים</button>`).join('')}</div>`;
  function lateAndSoon(rows) {
    const m = D.mapping();
    const soonEnd = new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10);
    return `<section class="card panel">
        <header class="ph"><h2>באיחור</h2><span class="muted">${m.due ? 'לפי תאריך אספקה' : ''}</span></header>
        ${orderList(rows.filter((r) => D.cat(r) === 'delayed').sort((a, b) => String(a.c[m.due] || '9').localeCompare(String(b.c[m.due] || '9'))).slice(0, 8), 'late')}
      </section>
      <section class="card panel">
        <header class="ph"><h2>אספקות קרובות</h2><span class="muted">14 הימים הבאים</span></header>
        ${m.due ? orderList(rows.filter((r) => { const d = String(r.c[m.due] || ''); return D.cat(r) === 'open' && d >= D.today() && d <= soonEnd; }).sort((a, b) => String(a.c[m.due]).localeCompare(String(b.c[m.due]))).slice(0, 8), 'soon') : '<p class="muted pad">הגדר עמודת "תאריך אספקה" כדי לראות אספקות קרובות.</p>'}
      </section>`;
  }
  function hero({ color, headline, meta, meter, rings }) {
    return `<section class="hero" style="--pc:${color}">
      <div class="hero-fan" aria-hidden="true">${fanSvg(420, true)}</div>
      <div class="hero-txt"><h2>${esc(headline)}</h2><p>${meta}</p>
        ${meter ? `<div class="hero-meter"><span>${meter[0]}</span><div class="hm-bar"><i style="--w:${meter[1] * 100}%"></i></div><b data-count="${Math.round(meter[1] * 100)}" data-suffix="%">${pct(meter[1])}</b></div>` : ''}</div>
      <div class="hero-rings">${rings.map(([v, c, l]) => `<div class="ring-box">${ring(v, 132, c, l)}</div>`).join('')}</div>
    </section>`;
  }
  const onboard = (what) => `<div class="onboard">
      <div class="ob-card ${Store.rows('orders').length ? 'ok' : ''}"><span class="ob-n">${Store.rows('orders').length ? icon('check', 18) : '1'}</span><b>טבלת ההזמנות</b><p>כל ההזמנות, המק"טים והסטטוס שלהן. ממנה נפתחות לשוניות הפרויקטים.</p><button class="btn btn-primary" data-imp="orders">${icon('upload', 16)}<span>${Store.rows('orders').length ? 'עדכון מקובץ' : 'ייבוא הזמנות'}</span></button></div>
      <div class="ob-card ${Store.rows('bom').length ? 'ok' : ''}"><span class="ob-n">${Store.rows('bom').length ? icon('check', 18) : '2'}</span><b>טבלת ה-BOM</b><p>מכלולים והמק"טים שמרכיבים אותם. ממנה מחושב אחוז ההשלמה של כל מכלול.</p><button class="btn ${Store.rows('bom').length ? 'btn-soft' : 'btn-primary'}" data-imp="bom">${icon('upload', 16)}<span>${Store.rows('bom').length ? 'עדכון מקובץ' : 'ייבוא BOM'}</span></button></div>
    </div>`;
  function bindOnboard(v) {
    v.querySelectorAll('[data-imp]').forEach((b) => { if (!D.can('import')) { b.disabled = true; b.title = 'רק מנהל רכש יכול לייבא קבצים'; } b.onclick = () => importFlow(b.dataset.imp, null); });
  }

  /* ================= דשבורד הזמנות (כללי) ================= */
  function renderOrdersDash(v) {
    const rows = Store.rows('orders');
    if (!rows.length) { v.innerHTML = onboard(); return bindOnboard(v); }
    const s = D.stats(rows, S.newDays);
    const done = s.supplied + s.closed; const active = s.total - s.cancelled;
    const delivery = active ? done / active : 0;
    v.innerHTML = `
      ${hero({ color: '#2F5BD3', headline: s.delayed ? `${fmtN(s.delayed)} הזמנות דורשות טיפול` : 'כל ההזמנות בזמן', meta: `${fmtN(s.total)} הזמנות ב-${Store.projects().length} פרויקטים · ${fmtN(done)} הושלמו · ${fmtN(s.notDone)} פתוחות`, meter: ['התקדמות אספקה', delivery], rings: [[delivery, 'var(--st-supplied)', 'אספקות הושלמו'], [s.total ? s.delayed / s.total : 0, '#FF9B6A', 'בעיכוב']] })}
      ${kpiCards(ordersKpis(s), s.total)}
      <div class="dash-grid">
        <section class="card panel span2"><header class="ph"><h2>מצב ההזמנות</h2>${newDaysSeg()}</header>${statusBar(s)}</section>
        <section class="card panel span2"><header class="ph"><h2>לפי פרויקט</h2></header>${compareTable()}</section>
        ${lateAndSoon(rows)}
        <section class="card panel span2"><header class="ph"><h2>הזמנות פתוחות לפי ספק</h2></header>${supplierBars(rows)}</section>
      </div>`;
    bindKpiToOrders(v, 'main'); bindCommon(v);
  }

  /* ================= דשבורד BOM (כללי) ================= */
  function renderBomDash(v) {
    const bp = D.bomProgressAll();
    if (!bp.count) { v.innerHTML = onboard(); return bindOnboard(v); }
    const asmCount = bp.groups.reduce((a, g) => a + g.assemblies.length, 0);
    const c = bp.cnt;
    const orderedShare = bp.count ? (c.done + c.ordered + c.late) / bp.count : 0;
    const tiles = [
      ['lines', 'שורות BOM', bp.count, `ב-${bp.groups.length} פרויקטים`],
      ['asm', 'מכלולים', asmCount, `${fmtN(bp.groups.reduce((a, g) => a + g.assemblies.filter((x) => x.pct >= 1).length, 0))} הושלמו`],
      ['done', 'מק"טים סופקו', c.done, pct(c.done / bp.count)],
      ['ordered', 'הוזמנו ובדרך', c.ordered, pct(c.ordered / bp.count)],
      ['late', 'בעיכוב', c.late, pct(c.late / bp.count)],
      ['missing', 'לא הוזמנו', c.missing, pct(c.missing / bp.count)],
    ];
    const bm = D.bomMapping();
    const missing = [];
    for (const gr of bp.groups) for (const a of gr.assemblies) for (const i of a.items) if (i.state === 'missing') missing.push([gr, a, i]);
    v.innerHTML = `
      ${hero({ color: '#27A86E', headline: `${pct(bp.overall)} מה-BOM הושלם`, meta: `${fmtN(bp.count)} מק"טים · ${fmtN(asmCount)} מכלולים · ${fmtN(c.missing)} מק"טים עוד לא הוזמנו`, meter: ['מק"טים שהוזמנו', orderedShare], rings: [[bp.overall, 'var(--st-supplied)', 'השלמת BOM'], [orderedShare, '#8FB3FF', 'הוזמנו']] })}
      ${kpiCards(tiles, bp.count)}
      <div class="dash-grid">
        <section class="card panel span2"><header class="ph"><h2>השלמה לפי פרויקט</h2></header>
          <div class="bars proj-bars">${bp.groups.sort((a, b) => a.overall - b.overall).map((g, i) => `<div class="bar-row" ${g.project ? `data-p="${g.project.id}"` : ''} style="--bi:${i}"><span class="bar-l">${g.project ? `<i class="pdot" style="--pc:${g.project.color}"></i> ` : ''}${esc(g.name)}</span>
            <div class="bar-t"><div class="bar-f" style="width:${Math.max(1, g.overall * 100)}%"><span class="c-supplied" style="flex:1" data-tip="${esc(g.name)} · ${pct(g.overall)} · ${g.count} מק&quot;טים"></span></div></div><b class="bar-v">${pct(g.overall)}</b></div>`).join('')}</div>
        </section>
        ${bp.groups.map((g) => `<section class="card panel span2"><header class="ph"><h2>${g.project ? `<i class="pdot" style="--pc:${g.project.color}"></i> ` : ''}מכלולים · ${esc(g.name)}</h2>${g.project ? `<button class="btn btn-ghost sm" data-p="${g.project.id}">${icon('chart', 15)}<span>לדשבורד הפרויקט</span></button>` : ''}</header>${bomOverview(g, g.key)}</section>`).join('')}
        <section class="card panel span2"><header class="ph"><h2>מק"טים שעוד לא הוזמנו</h2><span class="muted">${fmtN(missing.length)}</span></header>
          ${missing.length ? `<div class="table-wrap"><table class="mini-table"><thead><tr><th>פרויקט</th><th>מכלול</th><th>מק"ט</th><th>תיאור</th><th>נדרש</th></tr></thead><tbody>${missing.slice(0, 30).map(([gr, a, i]) => `<tr><td>${esc(gr.name)}</td><td>${esc(a.name)}</td><td dir="ltr" class="mono">${esc(i.part ?? '')}</td><td>${esc(i.line.c[bm.desc] ?? '')}</td><td>${fmtN(i.req)}</td></tr>`).join('')}</tbody></table></div>${missing.length > 30 ? `<p class="muted pad">ועוד ${fmtN(missing.length - 30)} — כל הרשימה בטבלת ה-BOM בסינון "לא הוזמן".</p>` : ''}` : '<p class="muted pad">כל המק"טים הוזמנו.</p>'}
        </section>
      </div>`;
    v.querySelectorAll('[data-cf]').forEach((b) => (b.onclick = () => {
      const lab = { done: 'סופק', ordered: 'הוזמן', late: 'בעיכוב', missing: 'לא הוזמן' }[b.dataset.cf];
      S.bomFilter = lab || null; go('bom', 'bomtable');
    }));
    v.querySelectorAll('[data-asm]').forEach((b) => (b.onclick = () => asmDialog(bp, b.dataset.asm, b.dataset.g)));
    bindCommon(v);
  }

  /* ================= דשבורד משולב — כל הפרויקטים ================= */
  function renderHome(v) {
    const ps = Store.projects();
    const orders = Store.rows('orders');
    if (!orders.length && !Store.rows('bom').length) {
      v.innerHTML = `<div class="home-empty">${fanSvg(84)}<h2>מתחילים משני קבצים</h2><p>הזמנות ו-BOM נטענים בנפרד, וכל אחד מקבל לשונית ודשבורד משלו. הדשבורד הזה מחבר בין שניהם לכל פרויקט.</p>${onboard()}</div>`;
      return bindOnboard(v);
    }
    const s = D.stats(orders, S.newDays);
    const bpa = D.bomProgressAll();
    const done = s.supplied + s.closed; const active = s.total - s.cancelled;
    const delivery = active ? done / active : 0;
    const rcv = D.receiptStats(Store.rows('receipts'));
    v.innerHTML = `
      ${homeHero(s, rcv)}
      ${hero({ color: '#7E57B0', headline: `${ps.length} פרויקטים · ${fmtN(s.notDone)} הזמנות פתוחות`, meta: `${fmtN(s.total)} הזמנות · ${fmtN(bpa.count)} מק"טים ב-BOM · ${fmtN(s.delayed)} דורשות טיפול`, meter: ['התקדמות אספקה', delivery], rings: [[delivery, 'var(--st-supplied)', 'אספקות הושלמו'], [bpa.overall, '#8FB3FF', bpa.count ? 'השלמת BOM' : 'אין BOM עדיין']] })}
      ${!orders.length || !Store.rows('bom').length ? onboard() : ''}
      ${kpiCards(ordersKpis(s), s.total)}
      <div class="pgrid">${ps.map((p, i) => projectCard(p, i)).join('')}</div>`;
    bindKpiToOrders(v, 'main'); bindOnboard(v); bindCommon(v); bindHomeHero(v);
  }
  /* ---------- פתיחה ברוחב מלא ---------- */
  function homeHero(s, rcv) {
    const u = D.me();
    const hrs = new Date().getHours();
    const hi = hrs < 12 ? 'בוקר טוב' : hrs < 18 ? 'צהריים טובים' : 'ערב טוב';
    return `<section class="home-hero bleed">
      <div class="studio" aria-hidden="true"><span class="key"></span><span class="rim"></span><span class="fill"></span><span class="softbox"></span></div>
      <div class="hh-text">
        <p class="hh-hi">${hi}${u ? ', ' + esc(u.first) : ''}</p>
        <h2 class="hh-title">מעקב הזמנות<br>ושילוח רכש</h2>
        <div class="hh-stats">
          <div><b>${fmtN(s.notDone)}</b><span>הזמנות פתוחות</span></div>
          <div><b>${fmtN(s.delayed)}</b><span>בעיכוב</span></div>
          <div><b>${fmtN(rcv.week)}</b><span>באצ'ים השבוע</span></div>
        </div>
        <div class="hh-act"><button class="btn btn-soft magnetic" data-pal>${icon('palette', 16)}<span>צבעי האפליקציה</span></button><button class="btn btn-primary magnetic" data-go="main">${icon('table', 16)}<span>לטבלת ההזמנות</span></button><button class="btn btn-soft magnetic" data-go="recv">${icon('truck', 16)}<span>SHIP CODE</span></button></div>
      </div>
      <div class="hh-next">${upcomingBatches()}</div>
    </section>`;
  }
  function upcomingBatches() {
    const today = D.today();
    const list = Store.rows('receipts').filter((r) => !D.isReceived(r) && r.c.r_eta).sort((a, b) => String(a.c.r_eta).localeCompare(String(b.c.r_eta))).slice(0, 6);
    return `<header><b>הבאצ'ים הבאים</b><button class="link-btn" data-go="recv">לכל הבאצ'ים</button></header>${list.length ? `<ul>${list.map((r) => `<li class="${String(r.c.r_eta) < today ? 'late' : ''}"><span class="ship">${esc(r.c.r_ship)}</span><span class="hn-m">${esc(r.c.r_sup || '')} · ${fmtN(D.numOf(r.c.r_qty) || 0)} יח'</span><em>${esc(Grid.util.fmtDate(String(r.c.r_eta)))}</em></li>`).join('')}</ul>` : '<p class="muted">אין באצ\'ים פתוחים.</p>'}`;
  }
  function bindHomeHero(v) {
    const h = v.querySelector('.home-hero'); if (!h) return;
    h.querySelectorAll('[data-go]').forEach((b) => (b.onclick = () => go(b.dataset.go)));
    const pb = h.querySelector('[data-pal]'); if (pb) pb.onclick = paletteDialog;
  }
  /** שני גיליונות "40 מנועים" קבועים (מזהה קבוע — לא נוצרים כפולים בין מכשירים) */
  function ensureEngineSheets() {
    if (!(D.can('add') || D.can('admin'))) return;
    const all = Store.db.sheets ||= [];
    const hasEngines = all.some((x) => x.kind === 'engines');
    let ch = false;
    const mk = (id, name, order) => {
      const tid = id + '-t';
      const sh = { id, name, kind: 'engines', order, tables: [{ id: tid, name: 'טבלה 1' }], engines: 40, createdAt: Store.now() };
      Store.touch(sh); all.push(sh);
      Store.db.datasets['x_' + tid] ||= { columns: ENGINE_COLS().map((c, i) => Store.touch(Object.assign({ order: i }, c))), rows: [] };
      ch = true;
    };
    if (!hasEngines) mk('eng-1', '40 מנועים', 1);
    if (!all.some((x) => x.id === 'eng-2')) mk('eng-2', '40 מנועים 2', 2);
    if (ch) { Store.commit(); renderTabs(); }
  }
  function projectCard(p, i) {
    const s = D.stats(D.projectRows(p), S.newDays);
    const bp = D.bomProgress(p);
    const done = s.supplied + s.closed; const active = s.total - s.cancelled;
    const delivery = active ? done / active : 0;
    const worst = [...bp.assemblies].sort((a, b) => a.pct - b.pct).slice(0, 3);
    const locked = !Store.isUnlocked(p.id);
    const st = [['קיימות', s.total, ''], ['פתוחות', s.notDone, 'open'], ['סופקו', s.supplied, 'supplied'], ['סגורות', s.closed, 'closed'], ['בעיכוב', s.delayed, 'delayed'], ['חדשות', s.newer, '']];
    return `<button class="pcard" type="button" data-p="${p.id}" style="--pc:${p.color};--d:${i}">
      <header><i class="pdot lg"></i><b>${esc(p.name)}</b>${locked ? `<span class="lock">${icon('lock', 13)}</span>` : ''}<span class="pc-go">${icon('chevron', 16)}</span></header>
      <div class="pc-body">
        <div class="pc-ring">${ring(bp.overall, 104, 'var(--st-supplied)', bp.count ? 'BOM' : 'אין BOM', true)}</div>
        <ul class="pc-stats">${st.map(([l, n, c]) => `<li>${c ? `<i class="sw c-${c}"></i>` : ''}<span>${l}</span><b class="${c === 'delayed' && n ? 't-late' : ''}">${fmtN(n)}</b></li>`).join('')}</ul>
      </div>
      <div class="pc-del"><span>אספקות</span><div class="hm-bar"><i style="--w:${delivery * 100}%"></i></div><b>${pct(delivery)}</b></div>
      ${worst.length ? `<div class="pc-asm"><span class="pc-asm-t">מכלולים שהכי רחוקים מהשלמה</span>${worst.map((a) => `<div class="pc-a"><span>${esc(a.name)}</span><div class="pbar"><div style="width:${pct(a.pct)}"></div></div><b>${pct(a.pct)}</b></div>`).join('')}</div>` : '<div class="pc-asm muted">עוד אין BOM לפרויקט</div>'}
    </button>`;
  }

  /* ================= מחיקת טבלה ================= */
  function clearTableDialog(ds, p) {
    const isBom = ds === 'bom';
    const rows = p ? (isBom ? D.bomLines(p) : D.projectRows(p)) : Store.rows(ds);
    const what = `${isBom ? 'טבלת ה-BOM' : 'טבלת ההזמנות'}${p ? ' של ' + p.name : ''}`;
    if (!rows.length) return UI.toast(`${what} כבר ריקה.`, 'info');
    const word = 'מחיקה';
    const body = document.createElement('div');
    body.innerHTML = `<div class="danger-box">${icon('alert', 20)}<div><b>${fmtN(rows.length)} שורות יימחקו מ${what}</b><span>המחיקה תעבור לכל המשתמשים ולכל המכשירים.</span></div></div>
      <label class="chk"><input type="checkbox" data-backup checked><span>להוריד קובץ אקסל עם כל השורות לפני המחיקה</span></label>
      ${!p ? `<label class="chk"><input type="checkbox" data-cols><span>למחוק גם את העמודות${isBom ? ' הנוספות' : ''} (כדי לייבא קובץ במבנה אחר)</span></label>` : ''}
      <label class="field"><span>כדי לאשר, הקלד <b>${word}</b></span><input type="text" data-confirm autocomplete="off"></label>`;
    UI.modal({
      title: `מחיקת ${what}`, body,
      actions: [{ label: 'ביטול' }, { label: 'מחיקת הטבלה', danger: true, icon: 'trash', action: async () => {
        if (body.querySelector('[data-confirm]').value.trim() !== word) throw new Error(`כדי לאשר צריך להקליד "${word}".`);
        if (body.querySelector('[data-backup]').checked) {
          const cols = Store.columns(ds);
          const blob = XlsxLite.writeXlsx([{ name: isBom ? 'BOM' : 'הזמנות', header: cols.map((c) => c.name), rows: rows.map((r) => cols.map((c) => { const v = r.c[c.id]; return c.type === 'date' ? Grid.util.fmtDate(String(v ?? '')) : v ?? ''; })), widths: cols.map((c) => c.width) }]);
          download(blob, `גיבוי ${what} ${D.today()}.xlsx`);
        }
        // לשוניות שלא יישאר להן כלום (לא הזמנות ולא BOM) יורדות
        if (!p) for (const pr of Store.projects()) {
          const other = isBom ? D.projectRows(pr).length : D.bomLines(pr).length;
          if (!other) { pr.deleted = true; Store.touch(pr); }
        }
        for (const r of rows) { r.deleted = true; Store.touch(r); }
        const dropCols = !p && body.querySelector('[data-cols]')?.checked;
        if (dropCols) {
          const keep = isBom ? new Set(Object.values(D.bomMapping())) : new Set();
          for (const c of Store.db.datasets[ds].columns) if (!c.deleted && !keep.has(c.id)) { c.deleted = true; Store.touch(c); }
          if (!isBom) { Store.db.settings.mapping = {}; Store.db.settings.updatedAt = Store.now(); }
        }
        Store.commit();
        S.catFilter = null;
        D.syncProjects();
        await Store.flush();
        renderTabs(); renderMain();
        UI.toast(`${what} נמחקה (${fmtN(rows.length)} שורות)${dropCols ? ', כולל העמודות' : ''}.`, 'ok', 5000);
      } }],
    });
  }

  /* ================= תצוגת טבלה: זום וגלישת טקסט ================= */
  function viewControls(i = 1) {
    return `<div class="tb-group view-ctl mt-i" style="--i:${i}" role="group" aria-label="תצוגת הטבלה">
      <button class="icon-btn" data-zoom="-" title="הקטנת הטבלה (Ctrl + −)" aria-label="הקטנה">${icon('zoomOut', 17)}</button>
      <button class="zoom-val" data-zoom="0" title="חזרה ל-100% (Ctrl + 0)">${Math.round(S.zoom * 100)}%</button>
      <button class="icon-btn" data-zoom="+" title="הגדלת הטבלה (Ctrl + +)" aria-label="הגדלה">${icon('zoomIn', 17)}</button>
      <button class="icon-btn${S.wrap ? ' on' : ''}" id="wrapBtn" aria-pressed="${S.wrap}" title="גלישת טקסט בתאים">${icon('wrap', 17)}</button>
    </div>
    <div class="tb-group mt-i" style="--i:${i + 1}"><button class="btn btn-ghost" id="viewBtn" title="גופן, גודל טקסט ויישור">${icon('font', 16)}<span>גופן ויישור</span></button></div>`;
  }
  function moreButton() {
    return `<button class="more-btn${S.moreOpen ? ' open' : ''}" id="moreBtn" type="button" aria-expanded="${!!S.moreOpen}" aria-controls="moreTools" title="כלים נוספים">${icon('more', 18)}<span>${S.moreOpen ? 'פחות' : 'כלים נוספים'}</span></button>`;
  }
  /** פתיחה/סגירה של סרגל הכלים הנוספים, עם אנימציה */
  function bindMore() {
    const btn = $('#moreBtn'), box = $('#moreTools'); if (!btn || !box) return;
    // מסתירים קבוצות שכל הכפתורים בהן מוסתרים (לפי הרשאות)
    box.querySelectorAll('.mt-i').forEach((gr) => { if (![...gr.children].some((c) => !c.hidden)) gr.hidden = true; });
    btn.onclick = () => {
      S.moreOpen = !S.moreOpen; sessionStorage.setItem('pt.more', S.moreOpen ? '1' : '');
      btn.classList.toggle('open', S.moreOpen); btn.setAttribute('aria-expanded', S.moreOpen);
      btn.querySelector('span').textContent = S.moreOpen ? 'פחות' : 'כלים נוספים';
      if (S.moreOpen) { box.hidden = false; box.classList.remove('closing'); box.classList.remove('opening'); void box.offsetWidth; box.classList.add('opening'); }
      else { box.classList.add('closing'); setTimeout(() => { if (!S.moreOpen) { box.hidden = true; box.classList.remove('closing'); } }, 220); }
    };
  }
  /* ---------- גופן, גודל ויישור לטבלה ---------- */
  const FONTS = [
    ['Rubik', 'Rubik — מודרני ועגול'], ['Heebo', 'Heebo — נקי וחד'], ['Assistant', 'Assistant — צר וקריא'],
    ['Noto Sans Hebrew', 'Noto Sans — ניטרלי'], ['Varela Round', 'Varela Round — רך'], ['Secular One', 'Secular One — מודגש'],
    ['Frank Ruhl Libre', 'Frank Ruhl — סריף קלאסי'], ['Arial', 'Arial — מערכת'],
  ];
  const loadedFonts = new Set(['Rubik', 'Arial']);
  function loadFont(f) {
    if (loadedFonts.has(f)) return; loadedFonts.add(f);
    const l = document.createElement('link'); l.rel = 'stylesheet';
    l.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(f).replace(/%20/g, '+')}:wght@300;400;500;600;700&display=swap`;
    document.head.appendChild(l);
  }
  function applyView(g) {
    const v = S.view;
    loadFont(v.font);
    const host = g && g.host.querySelector('.grid-host');
    if (host) { host.style.setProperty('--cell-font', v.size + 'px'); host.style.setProperty('--cell-family', `"${v.font}", "Rubik", system-ui, sans-serif`); host.dataset.align = v.align; }
    if (!g) return;
    const sig = v.font + v.size + v.align;
    const changed = applyView.sig !== undefined && applyView.sig !== sig; applyView.sig = sig;
    if (changed) { g.hCache.clear(); g.refresh(true); }
    // גופן שעוד לא נטען: מחשבים גבהים מחדש פעם אחת אחרי שהוא מגיע
    if (document.fonts && !document.fonts.check(`14px "${v.font}"`)) document.fonts.load(`14px "${v.font}"`).then(() => { if (S.grid === g || g.host.isConnected) { g.hCache.clear(); g.refresh(true); } }).catch(() => {});
  }
  function viewDialog(g) {
    const v = S.view;
    const body = document.createElement('div');
    body.className = 'view-dlg';
    body.innerHTML = `
      <label class="field"><span>גופן</span><select data-font>${FONTS.map(([f, l]) => `<option value="${f}" ${v.font === f ? 'selected' : ''} style="font-family:'${f}'">${l}</option>`).join('')}</select></label>
      <label class="field"><span>גודל טקסט · <b data-sizev>${v.size}px</b></span><input type="range" min="11" max="22" step="1" value="${v.size}" data-size></label>
      <div class="field"><span>יישור הטקסט בתאים</span><div class="seg align-seg">${[['right', 'ימין'], ['center', 'מרכז'], ['left', 'שמאל']].map(([k, l]) => `<button type="button" data-al="${k}" class="${v.align === k ? 'on' : ''}">${icon('align-' + k, 15)}<span>${l}</span></button>`).join('')}</div></div>
      <div class="view-preview" data-prev>מס׳ הזמנה 4500123 · <span class="chip c-delayed">בעיכוב</span> · הספק עדכן שהמשלוח יגיע בעוד שבועיים</div>
      <p class="muted sm-note">ההגדרות נשמרות במכשיר הזה בלבד. יישור לעמודה מסוימת: קליק ימני על הכותרת שלה.</p>`;
    const prev = body.querySelector('[data-prev]');
    const draw = () => { loadFont(v.font); prev.style.fontFamily = `"${v.font}", Rubik, sans-serif`; prev.style.fontSize = v.size + 'px'; prev.style.textAlign = v.align; body.querySelector('[data-sizev]').textContent = v.size + 'px'; };
    const save = () => { localStorage.setItem('pt.view', JSON.stringify(v)); applyView(g); draw(); };
    body.querySelector('[data-font]').onchange = (e) => { v.font = e.target.value; save(); };
    body.querySelector('[data-size]').oninput = (e) => { v.size = +e.target.value; save(); };
    body.querySelectorAll('[data-al]').forEach((b) => (b.onclick = () => { v.align = b.dataset.al; body.querySelectorAll('[data-al]').forEach((x) => x.classList.toggle('on', x === b)); save(); }));
    draw();
    UI.modal({ title: 'גופן, גודל ויישור בטבלה', body, actions: [
      { label: 'ברירת מחדל', action: () => { Object.assign(v, { font: 'Rubik', size: 14, align: 'center' }); save(); } },
      { label: 'סגירה', primary: true },
    ] });
  }
  function bindViewControls(g) {
    g.setZoom(S.zoom);
    // הלוגו מסתובב לאט מאחורי הטבלה, מעורפל
    const gh = g.host.querySelector('.grid-host');
    if (gh && !gh.querySelector('.grid-mark')) gh.insertAdjacentHTML('afterbegin', `<div class="grid-mark" aria-hidden="true"><i>${fanSvg(600, false, true)}</i></div>`);
    applyView(g);
    bindMore();
    const vb = $('#viewBtn'); if (vb) vb.onclick = () => viewDialog(g);
    document.querySelectorAll('[data-zoom]').forEach((b) => (b.onclick = () => {
      const d = b.dataset.zoom;
      g.setZoom(d === '0' ? 1 : g.z + (d === '+' ? 0.1 : -0.1));
    }));
    const w = $('#wrapBtn');
    if (w) w.onclick = () => {
      S.wrap = !S.wrap; localStorage.setItem('pt.wrap', S.wrap ? '1' : '0');
      w.classList.toggle('on', S.wrap); w.setAttribute('aria-pressed', S.wrap);
      g.hCache.clear(); g.refresh(true);
      UI.toast(S.wrap ? 'גלישת טקסט פעילה — שורות ארוכות מתרחבות לגובה' : 'גלישת טקסט כבויה', 'info', 2500);
    };
  }
  function zoomChanged(z) {
    S.zoom = z; localStorage.setItem('pt.zoom', String(z));
    const v = document.querySelector('.zoom-val'); if (v) v.textContent = Math.round(z * 100) + '%';
  }

  /* ================= עזרים ================= */
  /** מסתיר כפתורים שהתפקיד הנוכחי לא מורשה להם */
  function applyCaps(map) { for (const [id, cap] of Object.entries(map)) { const el = document.getElementById(id); if (el && !D.can(cap)) el.hidden = true; } }
  const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** מונים שעולים מ-0 לערך — רק בכניסה לתצוגה */
  function countUp(root, anim) {
    const els = root.querySelectorAll('[data-count]');
    if (!anim || reduceMotion()) return;
    els.forEach((el, i) => {
      const to = +el.dataset.count; const suf = el.dataset.suffix || '';
      if (!to) return;
      const dur = 900, delay = 120 + i * 25, t0 = performance.now() + delay;
      el.textContent = '0' + suf;
      const tick = (t) => {
        const k = Math.min(1, Math.max(0, (t - t0) / dur));
        const e = 1 - Math.pow(1 - k, 3);
        el.textContent = fmtN(Math.round(to * e)) + suf;
        if (k < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }
  /** גל לחיצה על כפתורים וכרטיסים */
  document.addEventListener('pointerdown', (e) => {
    const t = e.target.closest('.btn, .kpi[data-cf], .tab, .asm, .seg button, .user-btn, .menu-item');
    if (!t || reduceMotion()) return;
    const r = t.getBoundingClientRect();
    const d = Math.max(r.width, r.height) * 2;
    const sp = document.createElement('span');
    sp.className = 'ripple';
    sp.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`;
    t.appendChild(sp);
    setTimeout(() => sp.remove(), 650);
  });
  /** גרירת קובץ אקסל לכל מקום במסך */
  let dropBound = false;
  function bindDrop() {
    if (dropBound) return; dropBound = true;
    let depth = 0;
    const hasFiles = (e) => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
    const zone = () => $('#dropZone');
    const canImport = () => { const p = currentProject(); return Store.currentUser() && D.can('import') && $('#main') && (!p || Store.isUnlocked(p.id)); };
    document.addEventListener('dragenter', (e) => { if (!hasFiles(e) || !canImport()) return; depth++; const z = zone(); if (z) { z.hidden = false; requestAnimationFrame(() => z.classList.add('in')); } });
    document.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) { const z = zone(); z && (z.classList.remove('in'), (z.hidden = true)); } });
    document.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
    document.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); depth = 0;
      const z = zone(); z && (z.classList.remove('in'), (z.hidden = true));
      const f = e.dataTransfer.files[0];
      if (!f || !canImport()) return;
      const p = currentProject();
      importFile(S.route.tab === 'bom' || S.route.sub === 'bom' ? 'bom' : 'orders', p, f);
    });
  }
  function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
  let tipEl = null;
  function bindTips(root) {
    root.addEventListener('mousemove', (e) => {
      const t = e.target.closest('[data-tip]');
      if (!t) { if (tipEl) tipEl.hidden = true; return; }
      if (!tipEl) { tipEl = document.createElement('div'); tipEl.className = 'tip'; document.body.appendChild(tipEl); }
      tipEl.hidden = false; tipEl.textContent = t.dataset.tip;
      const w = tipEl.offsetWidth;
      tipEl.style.left = Math.min(innerWidth - w - 8, Math.max(8, e.clientX - w / 2)) + 'px';
      tipEl.style.top = e.clientY - 40 + 'px';
    });
    root.addEventListener('mouseleave', () => { if (tipEl) tipEl.hidden = true; });
  }
  /** סמל המערכת: מאוורר מנוע בקו טכני */
  /** לוגו מנוע (מבט קדמי) באיכות גבוהה — לרקע הטבלה */
  function engineSvg() {
    let blades = '';
    for (let i = 0; i < 26; i++) {
      const a = (i * 360) / 26;
      blades += `<path d="M100 100 C 108 86, 118 66, 117 30 C 113 29, 109 29, 106 30 C 108 62, 103 84, 100 100 Z" transform="rotate(${a.toFixed(2)} 100 100)" fill="url(#gmBlade)"/>`;
    }
    let ticks = '';
    for (let i = 0; i < 72; i++) ticks += `<line x1="100" y1="6.5" x2="100" y2="${i % 6 ? 9.5 : 12}" transform="rotate(${i * 5} 100 100)"/>`;
    return `<svg viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg" shape-rendering="geometricPrecision">
      <defs>
        <linearGradient id="gmBlade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="currentColor" stop-opacity=".95"/><stop offset="1" stop-color="currentColor" stop-opacity=".35"/></linearGradient>
        <radialGradient id="gmHub" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#fff" stop-opacity=".9"/><stop offset=".35" stop-color="currentColor" stop-opacity=".9"/><stop offset="1" stop-color="currentColor"/></radialGradient>
        <radialGradient id="gmGlow" cx=".5" cy=".5" r=".5"><stop offset=".6" stop-color="currentColor" stop-opacity="0"/><stop offset="1" stop-color="currentColor" stop-opacity=".35"/></radialGradient>
      </defs>
      <circle cx="100" cy="100" r="98" fill="url(#gmGlow)"/>
      <circle cx="100" cy="100" r="96" fill="none" stroke="currentColor" stroke-width="3"/>
      <circle cx="100" cy="100" r="90" fill="none" stroke="currentColor" stroke-width=".8" stroke-opacity=".7"/>
      <g stroke="currentColor" stroke-width=".7" stroke-opacity=".75">${ticks}</g>
      <circle cx="100" cy="100" r="72" fill="none" stroke="currentColor" stroke-width=".6" stroke-dasharray="1.5 3" stroke-opacity=".7"/>
      ${blades}
      <circle cx="100" cy="100" r="22" fill="url(#gmHub)"/>
      <circle cx="100" cy="100" r="22" fill="none" stroke="currentColor" stroke-width="1.2"/>
      <path d="M100 86 C 106 92, 106 108, 100 114 C 94 108, 94 92, 100 86 Z" fill="#fff" fill-opacity=".35" transform="rotate(35 100 100)"/>
    </svg>`;
  }
  function fanSvg(size, big, noRing) {
    const blades = big ? 22 : 12; let b = '';
    for (let i = 0; i < blades; i++) {
      const a = (i * 360) / blades;
      b += `<path d="M50 50 C ${big ? '58 38, 62 22, 57 9' : '58 40, 61 26, 56 12'}" transform="rotate(${a} 50 50)"/>`;
    }
    return `<svg class="logo-fan${big ? ' big' : ''}" width="${size}" height="${size}" viewBox="0 0 100 100" fill="none" stroke="currentColor" stroke-width="${big ? 0.7 : 4}" stroke-linecap="round" aria-hidden="true">
      ${noRing ? '' : `<circle cx="50" cy="50" r="${big ? 47 : 44}"/>`}${big ? '<circle cx="50" cy="50" r="41" stroke-dasharray="1 2.2"/>' : ''}${b}<circle cx="50" cy="50" r="${big ? 9 : 11}" fill="currentColor" stroke="none"/></svg>`;
  }

  window.addEventListener('beforeunload', (e) => {
    if (Store.cfg && Store.cfg.mode !== 'local' && (Store.status.status === 'saving')) { e.preventDefault(); e.returnValue = ''; }
  });
  start();
})();
