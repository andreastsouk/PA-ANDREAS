// Κοινός πυρήνας για Windows και iPhone/iPad. Κάθε καταγραφή και φωτογραφία είναι ξεχωριστό κομμάτι AES-256-GCM.
// Ένα τυχαίο κλειδί κλειδώνει τα δεδομένα. Το ίδιο κλειδώνεται με τον κωδικό και, χωριστά, με τον κωδικό ανάκτησης.
// store: {get(name), set({name:bytes|null}), names(prefix)} και γράφει μόνο κρυπτογραφημένα bytes.
(function (root) {
  const S = root.crypto.subtle, te = new TextEncoder(), td = new TextDecoder(), ITER = 1000000;
  const ID = /^[a-f0-9]{32}$/, NAME = /^[ep]\/[a-f0-9]{32}$/, ABC = 'ABCDEFGHJKMNPQRSTVWXYZ23456789', MAGIC = 'MNIMI1\n';
  const rnd = n => root.crypto.getRandomValues(new Uint8Array(n));
  const hex = b => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  const b64 = b => btoa(String.fromCharCode(...b)), un64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const aes = raw => S.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  async function seal(key, name, data) {
    const iv = rnd(12), c = new Uint8Array(await S.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(name) }, key, data));
    const out = new Uint8Array(12 + c.length); out.set(iv); out.set(c, 12); return out;
  }
  const open = async (key, name, b) => new Uint8Array(await S.decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12), additionalData: te.encode(name) }, key, b.subarray(12)));
  const js = (key, name, o) => seal(key, name, te.encode(JSON.stringify(o)));
  const unjs = async (key, name, b) => JSON.parse(td.decode(await open(key, name, b)));
  async function derive(secret, salt, iterations) {
    if (!(iterations >= 100000 && iterations <= 1e7)) throw new Error('bad file');
    const k = await S.importKey('raw', te.encode(secret.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
    return S.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, k, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function slot(secret, name, dek) { const salt = rnd(16); return { iter: ITER, salt: b64(salt), box: b64(await seal(await derive(secret, salt, ITER), name, dek)) }; }
  async function unslot(head, secret, name) { const s = head[name], k = await derive(secret, un64(s.salt), s.iter); try { return await open(k, name, un64(s.box)); } catch { return null; } }
  const clean = s => String(s).toUpperCase().replace(/[^A-Z0-9]/g, '');
  function code() { let s = ''; while (clean(s).length < 24) { const b = rnd(1)[0]; if (b < 240) s += (clean(s).length % 4 === 0 && s ? '-' : '') + ABC[b % ABC.length]; } return s; }
  const min = pw => { if (String(pw).length < 8) throw new Error('short'); return String(pw); };

  function parse(buf) { // αντίγραφο .mnimi
    const b = new Uint8Array(buf); if (b.length < 11 || td.decode(b.subarray(0, 7)) !== MAGIC) return null;
    try {
      const n = new DataView(b.buffer, b.byteOffset).getUint32(7, true), h = JSON.parse(td.decode(b.subarray(11, 11 + n)));
      let at = 11 + n; const files = new Map();
      for (const [name, size] of h.files) { if (!(NAME.test(name) || name === 'settings') || at + size > b.length) return null; files.set(name, b.slice(at, at += size)); }
      return h.head.password && h.head.recovery ? { head: h.head, files } : null;
    } catch { return null; }
  }

  const blobs = e => [...e.photos || [], ...(e.files || []).map(f => f.id)];

  class Vault {
    constructor(store) { this.s = store; this.key = null; }
    need() { if (!this.key) throw new Error('locked'); return this.key; }
    async exists() { return !!await this.s.get('vault'); }
    async head() { return JSON.parse(td.decode(await this.s.get('vault'))); }
    setHead(h) { return this.s.set({ vault: te.encode(JSON.stringify(h)) }); }
    async create(pw) {
      min(pw); if (await this.exists()) throw new Error('exists');
      const dek = rnd(32), c = code();
      await this.setHead({ version: 1, password: await slot(pw, 'password', dek), recovery: await slot(clean(c), 'recovery', dek) });
      this.key = await aes(dek); return c;
    }
    async unlock(pw) { const d = await unslot(await this.head(), String(pw), 'password'); if (d) this.key = await aes(d); return !!d; }
    async recover(c, pw) {
      min(pw); const h = await this.head(), d = await unslot(h, clean(c), 'recovery'); if (!d) return false;
      await this.setHead({ ...h, password: await slot(pw, 'password', d) }); this.key = await aes(d); return true;
    }
    async change(old, pw) {
      min(pw); const h = await this.head(), d = await unslot(h, String(old), 'password'); if (!d) return false;
      await this.setHead({ ...h, password: await slot(pw, 'password', d) }); return true;
    }
    lock() { this.key = null; }
    async all() { // μαζί με τα ίχνη των διαγραμμένων, που χρειάζονται στην ένωση αντιγράφων
      const k = this.need(), entries = []; let bad = 0;
      for (const n of await this.s.names('e/')) try { entries.push({ ...await unjs(k, n, await this.s.get(n)), id: n.slice(2) }); } catch { bad++; }
      return { entries, bad };
    }
    async list() { const { entries, bad } = await this.all(); return { entries: entries.filter(e => !e.deleted), bad }; }
    async put(e) {
      const { id = hex(rnd(16)), ...d } = e; if (!ID.test(id)) throw new Error('bad id'); d.mod = new Date().toISOString();
      await this.s.set({ ['e/' + id]: await js(this.need(), 'e/' + id, d) }); return { ...d, id };
    }
    async del(id) { if (!ID.test(id)) throw new Error('bad id'); await this.s.set({ ['e/' + id]: await js(this.need(), 'e/' + id, { deleted: true, mod: new Date().toISOString() }) }); }
    async addPhoto(buf) { const id = hex(rnd(16)); await this.s.set({ ['p/' + id]: await seal(this.need(), 'p/' + id, new Uint8Array(buf)) }); return id; }
    async photo(id) { if (!ID.test(id)) throw new Error('bad id'); return open(this.need(), 'p/' + id, await this.s.get('p/' + id)); }
    async sweep() { // φωτογραφίες που δεν ανήκουν πουθενά, μόνο αν διαβάστηκαν όλες οι καταγραφές
      const { entries, bad } = await this.all(); if (bad) return; const used = new Set(entries.flatMap(blobs));
      for (const n of await this.s.names('p/')) if (!used.has(n.slice(2))) await this.s.set({ [n]: null });
    }
    async getDoc(n) { const k = this.need(), b = await this.s.get(n); if (!b) return {}; try { return await unjs(k, n, b); } catch { return {}; } }
    async setDoc(n, d) { await this.s.set({ [n]: await js(this.need(), n, d) }); }

    async notes() { // όσα γράφτηκαν ή άλλαξαν στις συσκευές, όχι όσα ήρθαν έτοιμα από το Online
      const { entries, bad } = await this.all(); return { entries: entries.filter(e => e.mod && (!e.src || e.edited)), bad };
    }
    async digest(l) { return hex(new Uint8Array(await S.digest('SHA-256', te.encode(l.map(e => e.id + ':' + e.mod + '\n').sort().join(''))))); }
    async mergePlain(list, photo) { // από τον υπολογιστή του σπιτιού: κερδίζει η πιο πρόσφατη αλλαγή
      let n = 0; for (const e of list) {
        if (!ID.test(e?.id) || typeof e.mod !== 'string') continue; const k = this.need(), name = 'e/' + e.id, raw = await this.s.get(name), old = raw && await unjs(k, name, raw); if (old && (!old.src || old.edited || old.deleted) && old.mod >= e.mod) continue;
        for (const p of blobs(e)) if (ID.test(p) && !await this.s.get('p/' + p)) { const b = await photo(p); if (b) await this.s.set({ ['p/' + p]: await seal(k, 'p/' + p, b) }); }
        const { id, ...d } = e; await this.s.set({ [name]: await js(k, name, d) }); n++;
      }
      return n;
    }
    async importPlain(list, blob = async () => null, tell = () => {}) { // από τον βοηθό: σταθερό id ανά εγγραφή, δεν πειράζει ό,τι άλλαξες ή έσβησες εδώ
      const have = new Map((await this.all()).entries.map(e => [e.id, e])); let added = 0, updated = 0, kept = 0, missed = 0, at = 0;
      for (const x of list) {
        if (++at % 20 === 0) tell(at, list.length);
        if (!x || typeof x.key !== 'string' || typeof x.text !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(x.at)) continue;
        const own = /^app-([a-f0-9]{32})$/.exec(x.key), id = own ? own[1] : hex(new Uint8Array(await S.digest('SHA-256', te.encode(x.key)))).slice(0, 32), old = have.get(id);
        const d = { text: x.text, folder: String(x.folder || 'Αναμνήσεις').slice(0, 60), at: x.at.slice(0, 16), created: String(x.created || x.at), photos: [], ...(x.remind && { remind: String(x.remind), repeat: String(x.repeat || ''), done: !!x.done }) };
        const src = hex(new Uint8Array(await S.digest('SHA-256', te.encode(JSON.stringify(d))))).slice(0, 16);
        const refs = l => (Array.isArray(l) ? l : []).filter(r => r && typeof r.k === 'string' && typeof r.n === 'string'), from = { ...old?.from }, was = new Set(Object.keys(from));
        const fresh = [...refs(x.photos), ...refs(x.files)].some(r => !was.has(r.k));
        if (old && (own || old.deleted || !fresh && (old.edited || old.src === src))) { kept++; continue; }
        for (const r of [...refs(x.photos), ...refs(x.files)]) if (!from[r.k]) { const b = await blob(r.n).catch(() => null); if (b) from[r.k] = await this.addPhoto(b); else missed++; } // εικόνες και αρχεία, μία φορά το καθένα
        const add = l => refs(l).filter(r => from[r.k] && (!old?.edited || !was.has(r.k))), photos = add(x.photos).map(r => from[r.k]), files = add(x.files).map(r => ({ id: from[r.k], name: String(r.name || 'αρχείο').slice(0, 200) }));
        if (old?.edited) { if (!photos.length && !files.length) { kept++; continue; } await this.put({ ...old, photos: [...old.photos || [], ...photos], files: [...old.files || [], ...files], from }); }
        else await this.put({ ...d, photos, ...(files.length && { files }), ...(Object.keys(from).length && { from }), src, id });
        old ? updated++ : added++;
      }
      return { added, updated, kept, missed };
    }
    async pack() { // κλειδωμένο αντίγραφο σε ένα αρχείο: επικεφαλίδα και μετά τα κρυπτογραφημένα κομμάτια
      this.need(); const names = [...await this.s.names('e/'), ...await this.s.names('p/')], parts = [], files = [];
      if (await this.s.get('settings')) names.push('settings');
      for (const n of names) { const b = await this.s.get(n); if (b) { files.push([n, b.length]); parts.push(b); } }
      const h = te.encode(JSON.stringify({ head: await this.head(), files })), len = new Uint8Array(4);
      new DataView(len.buffer).setUint32(0, h.length, true); return [te.encode(MAGIC), len, h, ...parts];
    }
    async restore(buf) { // μόνο σε άδεια συσκευή
      if (await this.exists()) throw new Error('exists'); const p = parse(buf); if (!p) return false;
      for (const [n, b] of p.files) await this.s.set({ [n]: b });
      await this.setHead(p.head); return true;
    }
    async merge(buf, pw) { // ένωση: για κάθε καταγραφή κρατιέται η πιο πρόσφατη αλλαγή
      const mine = this.need(), p = parse(buf); if (!p) return { error: 'file' };
      const d = await unslot(p.head, String(pw), 'password'); if (!d) return { error: 'password' };
      const k = await aes(d), have = new Map((await this.all()).entries.map(e => [e.id, e])); let added = 0, updated = 0, removed = 0, bad = 0;
      for (const [n, b] of p.files) {
        if (!n.startsWith('e/')) continue;
        try {
          const id = n.slice(2), e = await unjs(k, n, b), old = have.get(id); if (old && old.mod >= e.mod) continue;
          const w = {};
          for (const ph of blobs(e)) { const q = 'p/' + ph; if (p.files.has(q) && !await this.s.get(q)) w[q] = await seal(mine, q, await open(k, q, p.files.get(q))); }
          w[n] = await js(mine, n, e); await this.s.set(w);
          if (e.deleted) { if (old && !old.deleted) removed++; } else if (old && !old.deleted) updated++; else added++;
        } catch (x) { if (x?.name !== 'OperationError' && !(x instanceof SyntaxError)) throw x; bad++; }
      }
      if (p.files.has('settings')) { const o = await unjs(k, 'settings', p.files.get('settings')).catch(() => ({})), m = await this.getDoc('settings'); await this.setDoc('settings', { ...m, folders: [...new Set([...(m.folders || []), ...(o.folders || [])])], ...((m.contacts || o.contacts) && { contacts: people(m.contacts, o.contacts) }) }); }
      return { added, updated, removed, bad };
    }
  }
  // Επαφές: {n: όνομα, t: [τηλέφωνα], e: [email]}
  const plain = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ς/g, 'σ').trim(), tel = s => String(s).replace(/[^\d+]/g, '').replace(/^(\+|00)30(?=\d{10}$)/, '');
  function vcard(bytes) {
    let s; try { s = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { s = new TextDecoder('windows-1253').decode(bytes); }
    const out = [], clean = v => v.replace(/\\n/gi, ' ').replace(/\\([,;:\\])/g, '$1').replace(/\s+/g, ' ').trim(); let c = null, qp = '';
    for (let l of s.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n')) {
      if (qp) { l = qp + l; qp = ''; }
      const i = l.search(/:(?=(?:[^"]*"[^"]*")*[^"]*$)/); if (i < 0) continue;
      const head = l.slice(0, i).toUpperCase(), key = head.split(';')[0].replace(/^.*\./, ''); let v = l.slice(i + 1);
      if (/QUOTED-PRINTABLE/.test(head)) { if (v.endsWith('=')) { qp = l.slice(0, -1); continue; } try { v = decodeURIComponent(v.replace(/%/g, '%25').replace(/=([0-9A-F]{2})/gi, '%$1')); } catch {} }
      if (key === 'BEGIN') c = { n: '', t: [], e: [], alt: '', org: '' };
      else if (!c) continue;
      else if (key === 'FN') c.n = clean(v);
      else if (key === 'N') { const p = v.replace(/\\;/g, ',').split(';').map(clean); c.alt = [p[1], p[2], p[0]].filter(Boolean).join(' '); }
      else if (key === 'ORG') c.org = clean(v.replace(/;/g, ' '));
      else if (key === 'TEL') { const t = clean(v.replace(/^tel:/i, '')); if (/\d/.test(t)) c.t.push(t); }
      else if (key === 'EMAIL') { const e = clean(v); if (/^[^\s@]+@[^\s@]+$/.test(e)) c.e.push(e); }
      else if (key === 'END') { const n = c.n || c.alt || c.org || c.t[0] || c.e[0]; if (n && (c.t.length || c.e.length)) out.push({ n, t: c.t, e: c.e }); c = null; }
    }
    return people([], out);
  }
  function people(a, b) { // ένωση με το όνομα, χωρίς διπλά τηλέφωνα
    const m = new Map(), strs = l => (Array.isArray(l) ? l : []).filter(x => typeof x === 'string').map(x => x.slice(0, 200));
    for (const x of [...a || [], ...b || []]) {
      if (!x || typeof x.n !== 'string' || !x.n.trim()) continue; const k = plain(x.n); if (!m.has(k)) m.set(k, { n: x.n.slice(0, 200), t: [], e: [] }); const c = m.get(k);
      for (const t of strs(x.t)) if (!c.t.some(y => tel(y) === tel(t))) c.t.push(t);
      for (const e of strs(x.e)) if (!c.e.some(y => y.toLowerCase() === e.toLowerCase())) c.e.push(e);
    }
    return [...m.values()].sort((x, y) => x.n.localeCompare(y.n, 'el'));
  }
  function findPeople(l, q) { const w = plain(q).split(/\s+/).filter(Boolean), d = tel(q); return l.filter(c => { const n = plain(c.n + ' ' + c.e.join(' ')).split(/[\s@.,-]+/); return w.every(x => n.some(y => y.startsWith(x))) || d.length > 3 && c.t.some(t => tel(t).includes(d)); }); }
  Object.assign(Vault, { vcard, people, findPeople, tel });
  root.MnimiVault = Vault; if (typeof module !== 'undefined') module.exports = { Vault };
})(globalThis);
