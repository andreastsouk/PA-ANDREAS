// Η ίδια εφαρμογή μέσα σε iPhone/iPad: αποθήκη IndexedDB, ίδιος κρυπτογραφημένος πυρήνας, καμία αποστολή δεδομένων.
{
const dbp = new Promise((ok, no) => { const r = indexedDB.open('mnimi', 1); r.onupgradeneeded = () => r.result.createObjectStore('f'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
dbp.catch(() => {});
const ask = async f => { const s = (await dbp).transaction('f').objectStore('f'); return new Promise((ok, no) => { const r = f(s); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); };
const store = {
  get: async n => await ask(s => s.get(n)) || null,
  set: async o => { const t = (await dbp).transaction('f', 'readwrite', { durability: 'strict' }), s = t.objectStore('f'); return new Promise((ok, no) => { t.oncomplete = ok; t.onerror = t.onabort = () => no(t.error); for (const [n, b] of Object.entries(o)) b === null ? s.delete(n) : s.put(b, n); }); },
  names: p => ask(s => s.getAllKeys(IDBKeyRange.bound(p, p + '\uffff')))
};
const v = new MnimiVault(store), urls = new Map();
const day = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
// Το iPhone ανοίγει την Κοινή χρήση μόνο αμέσως μετά από πάτημα, γι' αυτό υπάρχει ξεχωριστό κουμπί όταν το αρχείο είναι έτοιμο.
function give(name, parts, type) {
  const file = new File(parts, name, { type }), d = document.getElementById('ready'), [go, no] = d.querySelectorAll('button');
  d.querySelector('b').textContent = name; d.showModal();
  return new Promise(ok => {
    const end = r => { d.close(); ok(r); };
    d.oncancel = () => ok(null); no.onclick = () => end(null);
    go.onclick = async () => {
      if (type !== 'text/calendar' && navigator.canShare?.({ files: [file] })) try { await navigator.share({ files: [file] }); return end(name); } catch (e) { if (e.name === 'AbortError') return; }
      const a = document.createElement('a'), u = URL.createObjectURL(file); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 60000); end(name);
    };
  });
}
const T = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ n >>> 1 : n >>> 1; return n >>> 0; });
const crc = b => { let c = ~0; for (let i = 0; i < b.length; i++) c = T[(c ^ b[i]) & 255] ^ c >>> 8; return ~c >>> 0; };
function zip(files) { // χωρίς συμπίεση: οι φωτογραφίες είναι ήδη συμπιεσμένες
  const out = [], dir = []; let at = 0, n = 0; const te = new TextEncoder();
  const rec = (sig, f) => { const b = new Uint8Array(f.reduce((s, x) => s + x[0], 4)), d = new DataView(b.buffer); d.setUint32(0, sig, true); let i = 4; for (const [w, x] of f) { w === 2 ? d.setUint16(i, x, true) : d.setUint32(i, x, true); i += w; } return b; };
  const t = new Date(), dt = [[2, t.getHours() << 11 | t.getMinutes() << 5], [2, t.getFullYear() - 1980 << 9 | t.getMonth() + 1 << 5 | t.getDate()]];
  for (const { name, data } of files) {
    const nm = te.encode(name), c = [...dt, [4, crc(data)], [4, data.length], [4, data.length], [2, nm.length], [2, 0]];
    const h = rec(0x04034b50, [[2, 20], [2, 0x800], [2, 0], ...c]); out.push(h, nm, data);
    dir.push(rec(0x02014b50, [[2, 20], [2, 20], [2, 0x800], [2, 0], ...c, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]]), nm); at += h.length + nm.length + data.length; n++;
  }
  const size = dir.reduce((s, x) => s + x.length, 0);
  return [...out, ...dir, rec(0x06054b50, [[2, 0], [2, 0], [2, n], [2, n], [4, size], [4, at], [2, 0]])];
}
const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
window.mnimi = {
  web: true, install: apple && !navigator.standalone && !matchMedia('(display-mode: standalone)').matches,
  status: async () => ({ exists: await v.exists(), open: false }),
  create: async pw => { navigator.storage?.persist?.().catch(() => {}); return v.create(pw); },
  unlock: pw => v.unlock(pw), recover: (c, pw) => v.recover(c, pw), change: (a, b) => v.change(a, b),
  lock: async () => v.lock(), list: () => v.list(), put: e => v.put(e), del: id => v.del(id), photo: b => v.addPhoto(b), sweep: () => v.sweep(),
  settings: async d => { if (d) await v.setDoc('settings', d); return v.getDoc('settings'); },
  draft: async d => { if (d) await v.setDoc('draft', d); return v.getDoc('draft'); },
  photoUrl: async id => { if (!urls.has(id)) { const b = await v.photo(id); urls.set(id, URL.createObjectURL(new Blob([b], { type: b[0] === 0x89 ? 'image/png' : 'image/jpeg' }))); } return urls.get(id); },
  text: t => give(`Andreas Offline ${day()}.txt`, [t], 'text/plain'),
  ics: t => give('υπενθύμιση.ics', [t], 'text/calendar'),
  backup: async () => give(`Αντίγραφο ${day()}.mnimi`, await v.pack(), 'application/octet-stream'),
  folder: async files => {
    const out = []; let miss = 0;
    for (const f of files) try { out.push({ name: f.name, data: f.photo ? await v.photo(f.photo) : new TextEncoder().encode(f.text) }); } catch { miss++; }
    const r = await give(`Andreas Offline ${day()}.zip`, zip(out), 'application/zip'); return r && { path: r, miss };
  },
  helperIn: l => v.importPlain(l), helperOut: o => give(`Για το Andreas Online ${day()}.json`, [JSON.stringify(o)], 'application/json'),
  restore: b => v.restore(b), merge: (b, pw) => v.merge(b, pw),
  onLock: f => { let t = 0; document.addEventListener('visibilitychange', () => { if (document.hidden) t = Date.now(); else if (t && Date.now() - t > 60000) f(); }); }
};
navigator.serviceWorker?.register('sw.js').catch(() => {});
}
