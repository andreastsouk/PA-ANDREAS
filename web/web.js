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
const TYPES = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', txt: 'text/plain', csv: 'text/csv', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav' };
async function readPack(f) { // το αρχείο από το Online: json ή ασυμπίεστο zip, που διαβάζεται κομμάτι κομμάτι
  const part = async (a, b) => new DataView(await f.slice(a, b).arrayBuffer()), none = { json: null, blob: async () => null }, td = new TextDecoder();
  if (f.size < 22 || (await part(0, 4)).getUint32(0, true) !== 0x04034b50) try { return { ...none, json: JSON.parse(await f.text()) }; } catch { return none; }
  const from = Math.max(0, f.size - 65557), end = await part(from, f.size); let i = end.byteLength - 22; while (i >= 0 && end.getUint32(i, true) !== 0x06054b50) i--; if (i < 0) return none;
  const d0 = end.getUint32(i + 16, true), dir = await part(d0, d0 + end.getUint32(i + 12, true)), at = new Map();
  for (let p = 0; p + 46 <= dir.byteLength && dir.getUint32(p, true) === 0x02014b50;) { const n = dir.getUint16(p + 28, true); if (!dir.getUint16(p + 10, true)) at.set(td.decode(new Uint8Array(dir.buffer, p + 46, n)), [dir.getUint32(p + 42, true), dir.getUint32(p + 24, true)]); p += 46 + n + dir.getUint16(p + 30, true) + dir.getUint16(p + 32, true); }
  const blob = async n => { const r = at.get(n); if (!r) return null; const h = await part(r[0], r[0] + 30), s = r[0] + 30 + h.getUint16(26, true) + h.getUint16(28, true); return new Uint8Array(await f.slice(s, s + r[1]).arrayBuffer()); };
  const j = await blob('data.json'); try { return { json: j && JSON.parse(td.decode(j)), blob }; } catch { return none; }
}
// Ο υπολογιστής του σπιτιού, μέσα από το ιδιωτικό δίκτυο. Χωρίς αυτόν η εφαρμογή δουλεύει κανονικά.
const home = {
  async q(h, p, o = {}) { const c = new AbortController(), t = setTimeout(() => c.abort(), o.ms || 20000); try { const r = await fetch(h.url + p, { method: o.method || (o.json ? 'POST' : 'GET'), body: o.json ? JSON.stringify(o.json) : o.body, headers: { ...(h.token && { authorization: 'Bearer ' + h.token }), ...(o.json && { 'content-type': 'application/json' }) }, signal: c.signal, credentials: 'omit' }); if (r.status === 404 || r.status === 413 || r.status === 204) return null; if (!r.ok) throw Object.assign(new Error('home'), { http: r.status }); return o.raw ? new Uint8Array(await r.arrayBuffer()) : await r.json(); } finally { clearTimeout(t); } },
  async pair(addr, code) { const m = /^(?:https:\/\/)?([a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net)(?::8443)?\/?$/i.exec(addr.trim()); if (!m) throw Object.assign(new Error('addr'), { http: 400 }); const url = 'https://' + m[1].toLowerCase() + ':8443', r = await home.q({ url }, '/pair', { json: { code, name: apple ? 'iPhone ή iPad' : 'Υπολογιστής' } }); if (!r?.token) throw new Error('home'); return { url, token: r.token }; },
  small: async b => { // μεγάλες φωτογραφίες μικραίνουν για να χωράνε στη συσκευή, το πρωτότυπο μένει στον υπολογιστή
    if (b.length < 12e5 || !(b[0] === 0xff && b[1] === 0xd8 || b[0] === 0x89 && b[1] === 0x50)) return b; try { const m = await createImageBitmap(new Blob([b]), { imageOrientation: 'from-image' }), k = Math.min(1, 2000 / Math.max(m.width, m.height)), c = document.createElement('canvas'); c.width = m.width * k; c.height = m.height * k; c.getContext('2d').drawImage(m, 0, 0, c.width, c.height); const o = await new Promise(r => c.toBlob(r, 'image/jpeg', .86)); return new Uint8Array(await o.arrayBuffer()); } catch { return b; } },
  async sync(h, tell) {
    let changed = 0; const { entries, bad } = await v.notes(), by = new Map(entries.map(e => [e.id, e]));
    if (bad) throw new Error('bad');
    if (!(await home.q(h, '/sync', { json: { digest: await v.digest(entries) } })).same) {
      const r = await home.q(h, '/sync', { json: { have: Object.fromEntries(entries.map(e => [e.id, e.mod])) }, ms: 60000 }); let n = 0;
      for (let i = 0; i < r.need.length; i += 40) {
        const l = r.need.slice(i, i + 40).map(x => by.get(x)).filter(Boolean);
        for (const e of l) { for (const p of e.photos || []) await home.put(h, p, `${String(e.at).slice(0, 10)} φωτογραφία`); for (const f of e.files || []) await home.put(h, f.id, f.name); tell(`Στέλνω ${++n} από ${r.need.length}`); }
        await home.q(h, '/sync', { json: { entries: l }, ms: 60000 });
      }
      for (let i = 0; i < r.newer.length; i += 40) { tell(`Παίρνω ${i + 1} από ${r.newer.length}`); changed += await v.mergePlain((await home.q(h, '/sync', { json: { want: r.newer.slice(i, i + 40) }, ms: 60000 })).entries, p => home.q(h, '/photo/' + p, { raw: 1, ms: 120000 })); }
    }
    const o = await home.q(h, '/online/' + (h.hash || ''), { ms: 60000 }); let contacts, hash = h.hash, missed = 0;
    if (o?.data?.mnimi === 'helper') { const r = await v.importPlain(o.data.entries, async n => { const b = await home.q(h, `/file/${n}?max=40000000`, { raw: 1, ms: 120000 }); return b && home.small(b); }, (a, b) => tell(`Φέρνω από το Online ${a} από ${b}`)); changed += r.added + r.updated; missed = r.missed; contacts = o.data.contacts; if (!missed) hash = o.hash; }
    return { changed, contacts, hash, missed };
  },
  async put(h, p, name) { let b; try { b = await v.photo(p); } catch { return; } if (!/\.\w{1,8}$/.test(name)) name += b[0] === 0x89 ? '.png' : '.jpg'; await home.q(h, `/photo/${p}?name=${encodeURIComponent(name)}`, { method: 'PUT', body: b, ms: 180000 }); },
  search: (h, words) => home.q(h, '/search', { json: { words, limit: 30 } }),
  async open(h, f) { const b = await home.q(h, '/file/' + f.id, { raw: 1, ms: 300000 }); if (!b) throw new Error('home'); const x = f.name.split('.').pop().toLowerCase(); if (/^(jpe?g|png|webp|gif)$/.test(x)) return URL.createObjectURL(new Blob([b], { type: 'image/' + x.replace('jpg', 'jpeg') })); await give(f.name, [b], TYPES[x] || 'application/octet-stream'); },
};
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
  home, helperRead: readPack, helperIn: (l, blob, tell) => v.importPlain(l, blob, tell),
  helperOut: async o => { // με εικόνες ή αρχεία γίνεται zip, αλλιώς απλό json
    const files = [];
    for (const e of o.entries) for (const r of [...e.photos || [], ...e.files || []]) try { files.push({ name: 'b/' + r.id, data: await v.photo(r.id) }); } catch {}
    if (!files.length) return give(`Για το Andreas Online ${day()}.json`, [JSON.stringify(o)], 'application/json');
    return give(`Για το Andreas Online ${day()}.zip`, zip([{ name: 'data.json', data: new TextEncoder().encode(JSON.stringify(o)) }, ...files]), 'application/zip');
  },
  file: async (id, name) => give(name, [await v.photo(id)], TYPES[name.split('.').pop().toLowerCase()] || 'application/octet-stream'),
  restore: b => v.restore(b), merge: (b, pw) => v.merge(b, pw),
  onLock: f => { let t = 0; document.addEventListener('visibilitychange', () => { if (document.hidden) t = Date.now(); else if (t && Date.now() - t > 60000) f(); }); }
};
navigator.serviceWorker?.register('sw.js').catch(() => {});
}
