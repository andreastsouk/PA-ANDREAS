const { app, BrowserWindow, Tray, Menu, Notification, ipcMain, dialog, protocol, session, powerMonitor, nativeImage } = require('electron');
const fs = require('fs'), path = require('path');
const { Vault } = require('./app/core.js'), store = require('./store-fs');

if (!app.requestSingleInstanceLock()) app.quit();
app.setAppUserModelId('gr.mnimi.app');
for (const f of ['disable-background-networking', 'disable-component-update', 'disable-domain-reliability']) app.commandLine.appendSwitch(f);
protocol.registerSchemesAsPrivileged([{ scheme: 'mnimi', privileges: { standard: true, secure: true } }]);
const DIR = path.join(app.getPath('userData'), 'arxeio'), vault = new Vault(store(DIR)), APP = path.join(__dirname, 'app');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png' };
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
let win, tray, quitting = false, timer;
let reminders = []; // μόνο στη μνήμη. Μετά το κλείδωμα μένουν οι ώρες, όχι τα κείμενα.

const pad = n => String(n).padStart(2, '0');
const local = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
function show() { if (!win) return createWindow(); win.show(); if (win.isMinimized()) win.restore(); win.focus(); }
async function plan() {
  const now = local(new Date()), old = new Set(reminders.filter(r => r.fired).map(r => r.k));
  reminders = (await vault.list()).entries.filter(e => e.remind && !e.done).map(e => {
    const k = e.id + e.remind; return { k, at: e.remind, title: (e.text || 'Υπενθύμιση').split('\n')[0].slice(0, 120), fired: old.has(k) || e.remind < now };
  });
}
function tick() {
  const now = local(new Date());
  for (const r of reminders) if (!r.fired && r.at <= now) {
    r.fired = true; if (!Notification.isSupported()) continue;
    const n = new Notification({ title: 'Η μνήμη μου', body: vault.key ? r.title : 'Έχεις μια υπενθύμιση. Άνοιξε την εφαρμογή για να τη δεις.', icon: path.join(APP, 'icon.png') });
    n.on('click', show); n.show();
  }
}
function lock() { clearTimeout(timer); vault.lock(); reminders.forEach(r => { r.title = ''; }); }
function askLock() { // ζήτα από το παράθυρο να σώσει το πρόχειρο και μετά κλείδωσε
  if (!vault.key) return; win?.webContents.send('please-lock');
  clearTimeout(timer); timer = setTimeout(() => { if (vault.key) { lock(); win?.webContents.reload(); } }, 2000);
}

function createWindow() {
  win = new BrowserWindow({ width: 1120, height: 860, minWidth: 380, minHeight: 500, title: 'Η μνήμη μου', backgroundColor: '#46194f', icon: path.join(APP, 'icon.png'), autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, devTools: !app.isPackaged } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (url !== 'mnimi://app/index.html') e.preventDefault(); }); // μόνο η ανανέωση μετά το κλείδωμα
  win.on('close', e => { if (!quitting) { e.preventDefault(); win.hide(); askLock(); } });
  win.loadURL('mnimi://app/index.html');
}

async function pickFolder(title, button) {
  const r = await dialog.showOpenDialog(win, { title, buttonLabel: button, properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
}
async function saveFile(name, text, filter) {
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('documents'), name), filters: [filter] });
  if (r.canceled) return null; fs.writeFileSync(r.filePath, text); return r.filePath;
}
function fresh(parent, name) { let p = path.join(parent, name), i = 2; while (fs.existsSync(p)) p = path.join(parent, `${name} (${i++})`); return p; }
const day = () => local(new Date()).slice(0, 10);

const api = {
  status: async () => ({ exists: await vault.exists(), open: !!vault.key }),
  create: pw => vault.create(pw),
  unlock: async pw => { const ok = await vault.unlock(pw); if (ok) await plan(); return ok; },
  recover: async (c, pw) => { const ok = await vault.recover(c, pw); if (ok) await plan(); return ok; },
  change: (a, b) => vault.change(a, b),
  lock: () => lock(),
  list: () => vault.list(),
  put: async e => { const r = await vault.put(e); await plan(); return r; },
  del: async id => { await vault.del(id); await plan(); },
  photo: buf => vault.addPhoto(buf),
  sweep: () => vault.sweep(),
  settings: async d => { if (d) await vault.setDoc('settings', d); return vault.getDoc('settings'); },
  draft: async d => { if (d) await vault.setDoc('draft', d); return vault.getDoc('draft'); },
  text: text => saveFile(`Η μνήμη μου ${day()}.txt`, text, { name: 'Κείμενο', extensions: ['txt'] }),
  ics: text => saveFile('υπενθύμιση.ics', text, { name: 'Ημερολόγιο', extensions: ['ics'] }),
  folder: async files => { // files: [{name, text} | {name, photo}]
    vault.need(); const to = await pickFolder('Πού να μπει ο φάκελος με τα κείμενα και τις φωτογραφίες;', 'Εξαγωγή εδώ'); if (!to) return null;
    const root = fresh(to, `Η μνήμη μου ${day()}`); let miss = 0;
    for (const f of files) {
      const p = path.resolve(root, f.name); if (!p.startsWith(root + path.sep)) throw new Error('bad path');
      fs.mkdirSync(path.dirname(p), { recursive: true });
      if (f.photo) { try { fs.writeFileSync(p, await vault.photo(f.photo)); } catch (e) { if (e.code) throw e; miss++; } } else fs.writeFileSync(p, f.text);
    }
    return { path: root, miss };
  },
  backup: async () => saveFile(`Αντίγραφο ${day()}.mnimi`, Buffer.concat(await vault.pack()), { name: 'Κλειδωμένο αντίγραφο', extensions: ['mnimi'] }),
  restore: buf => vault.restore(buf),
  merge: async (buf, pw) => { const r = await vault.merge(buf, pw); await plan(); return r; },
  startup: v => { if (typeof v === 'boolean') app.setLoginItemSettings({ openAtLogin: v }); return app.getLoginItemSettings().openAtLogin; }
};

app.on('second-instance', show);
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => app.quit());
app.whenReady().then(() => {
  protocol.handle('mnimi', async req => {
    const u = new URL(req.url), head = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
    try {
      if (u.pathname.startsWith('/photo/')) {
        const b = await vault.photo(u.pathname.slice(7));
        return new Response(b, { headers: { ...head, 'Content-Type': b[0] === 0x89 ? 'image/png' : b[0] === 0x47 ? 'image/gif' : b[0] === 0x52 ? 'image/webp' : 'image/jpeg' } });
      }
      const p = path.resolve(APP, '.' + decodeURIComponent(u.pathname)); if (!p.startsWith(APP + path.sep)) throw 0;
      return new Response(fs.readFileSync(p), { headers: { ...head, 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream', 'Content-Security-Policy': CSP } });
    } catch { return new Response('', { status: 404 }); }
  });
  const s = session.defaultSession; // καμία έξοδος στο διαδίκτυο, καμία άδεια
  s.setSpellCheckerEnabled(false); s.setSpellCheckerLanguages([]);
  s.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !/^(mnimi|blob|devtools):/.test(d.url) }));
  s.setPermissionRequestHandler((w, p, cb) => cb(false)); s.setPermissionCheckHandler(() => false);
  for (const [n, f] of Object.entries(api)) ipcMain.handle(n, (ev, ...a) => {
    if (!ev.senderFrame?.url.startsWith('mnimi://app/')) throw new Error('denied'); return f(...a);
  });
  Menu.setApplicationMenu(process.platform === 'darwin' ? undefined : null);
  createWindow();
  tray = new Tray(nativeImage.createFromPath(path.join(APP, 'icon.png')).resize({ width: 32, height: 32 }));
  tray.setToolTip('Η μνήμη μου'); tray.on('click', show);
  tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Άνοιγμα', click: show }, { label: 'Κλείδωμα', click: askLock }, { type: 'separator' }, { label: 'Έξοδος', click: () => app.quit() }]));
  setInterval(tick, 15000); powerMonitor.on('lock-screen', askLock); powerMonitor.on('suspend', askLock); powerMonitor.on('resume', tick);
});
