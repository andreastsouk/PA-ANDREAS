// Η αποθήκη: κανονικά αρχεία σε κανονικούς φακέλους, και ένα ευρετήριο για γρήγορη αναζήτηση. Δεν έχει καμία εντολή διαγραφής.
'use strict';
const fs = require('fs'), fsp = fs.promises, path = require('path'), crypto = require('crypto'), { Worker } = require('worker_threads');
const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ς/g, 'σ');
const day = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const stamp = d => `${day(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const IMG = /\.(jpe?g|png|webp|gif|heic|avif|tiff?|bmp)$/i, READS = /\.(txt|csv|md|json|xml|ics|vcf|log|html?|docx|odt|pptx|xlsx|xlsm|pdf)$/i;

function safeName(s) { // ένα όνομα που δέχονται τα Windows και που δεν μπορεί να βγει από τον φάκελο
  let n = String(s ?? '').normalize('NFC').replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g, '_').replace(/^[. ]+|[. ]+$/g, '') || 'αρχείο';
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n)) n = '_' + n;
  const x = path.extname(n).slice(0, 12); return n.slice(0, n.length - path.extname(n).length).slice(0, 110).replace(/[. ]+$/, '') + x;
}

class Store {
  constructor(root, { backup = '', log = () => {} } = {}) { this.root = path.resolve(root); this.sys = path.join(this.root, '.andreas'); this.backup = backup; this.log = log; this.files = new Map(); this.meta = new Map(); this.text = new Map(); this.ups = new Map(); this.busy = null; }
  async open() {
    for (const d of ['meta', 'text', 'tmp', 'app']) await fsp.mkdir(path.join(this.sys, d), { recursive: true });
    for (const n of await fsp.readdir(path.join(this.sys, 'tmp'))) await fsp.rm(path.join(this.sys, 'tmp', n), { force: true }); // μισές μεταφορές που δεν ολοκληρώθηκαν
    try { for (const [p, v] of JSON.parse(await fsp.readFile(path.join(this.sys, 'index.json'), 'utf8'))) this.files.set(p, v); } catch {}
    for (const n of await fsp.readdir(path.join(this.sys, 'meta'))) if (n.endsWith('.json')) try { this.meta.set(n.slice(0, -5), JSON.parse(await fsp.readFile(path.join(this.sys, 'meta', n), 'utf8'))); } catch {}
    this.notes = new Map(); this.seq = 0; this.pics = {};
    const app = async n => { const p = path.join(this.sys, 'app', n); let t; try { t = await fsp.readFile(p, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } try { return JSON.parse(t); } catch { await fsp.rename(p, p + '.χαλασμένο-' + Date.now()); return null; } };
    const o = await app('notes.json'); if (o) { this.notes = new Map(o.notes); this.seq = o.seq; } this.pics = await app('pics.json') || {};
    for (const n of await fsp.readdir(path.join(this.sys, 'text'))) if (n.endsWith('.txt')) try { this.keep(n.slice(0, -4), await fsp.readFile(path.join(this.sys, 'text', n), 'utf8')); } catch {}
  }
  keep(id, t) { this.text.set(id, t); }
  async write(file, data) { const t = path.join(this.sys, 'tmp', crypto.randomUUID()); await fsp.writeFile(t, data); await fsp.rename(t, file); }
  hash(file) { return new Promise((ok, no) => { const h = crypto.createHash('sha256'); fs.createReadStream(file).on('error', no).on('data', d => h.update(d)).on('end', () => ok(h.digest('hex').slice(0, 24))); }); }
  read(file) { return new Promise(ok => { const w = new Worker(path.join(__dirname, 'extract.js'), { workerData: file, resourceLimits: { maxOldGenerationSizeMb: 700 } }), t = setTimeout(() => { w.terminate(); ok(''); }, 90000), end = x => { clearTimeout(t); ok(x); w.terminate(); }; w.once('message', end); w.once('error', () => end('')); w.once('exit', () => end('')); }); }

  scan() { return this.busy ??= this.scan1().finally(() => { this.busy = null; }); }
  async scan1() { // βρίσκει και όσα έβαλες με το χέρι στους φακέλους
    const seen = new Set(); let changed = 0;
    const walk = async dir => {
      let l; try { l = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
      for (const e of l) {
        const p = path.join(dir, e.name), rel = path.relative(this.root, p).split(path.sep).join('/');
        if (e.name.startsWith('.') || e.name.startsWith('~$') || /^(desktop\.ini|thumbs\.db|\$recycle\.bin|system volume information)$/i.test(e.name)) continue;
        if (e.isDirectory()) { await walk(p); continue; } if (!e.isFile()) continue; // συντομεύσεις και σύνδεσμοι δεν ακολουθούνται
        try {
          const s = await fsp.stat(p), old = this.files.get(rel); seen.add(rel); if (old && old.size === s.size && old.mtime === Math.round(s.mtimeMs)) continue;
          if (Date.now() - s.mtimeMs < 3000) { if (!old) seen.delete(rel); continue; } // ακόμη γράφεται
          await this.add(rel, p, s); changed++;
        } catch (x) { this.log('σάρωση: ' + x.code); }
      }
    };
    try { await fsp.access(this.root); } catch { return 0; }
    await walk(this.root);
    for (const p of [...this.files.keys()]) if (!seen.has(p)) { try { await fsp.access(path.join(this.root, p)); } catch (x) { if (x.code === 'ENOENT') { this.files.delete(p); changed++; } } }
    if (changed) await this.saveIndex(); return changed;
  }
  saveIndex() { return this.saving = (this.saving || Promise.resolve()).catch(() => {}).then(() => this.write(path.join(this.sys, 'index.json'), JSON.stringify([...this.files]))); }
  async add(rel, p, s, text) {
    const id = await this.hash(p), at = stamp(new Date(Math.min(s.birthtimeMs || s.mtimeMs, s.mtimeMs)));
    if (!this.text.has(id)) { const t = text || (READS.test(rel) && s.size < 80e6 ? await this.read(p) : ''); if (t) { await this.write(path.join(this.sys, 'text', id + '.txt'), t); } this.keep(id, t); }
    this.files.set(rel, { id, size: s.size, mtime: Math.round(s.mtimeMs), at }); return id;
  }

  /* ---- παραλαβή από το Online, σε κομμάτια ---- */
  async begin({ name, size, at }) {
    size = Number(size); if (!Number.isInteger(size) || size < 1 || size > 500e6) throw new Error('Λάθος μέγεθος αρχείου'); for (const [k, u] of this.ups) if (Date.now() - u.t > 36e5) { this.ups.delete(k); await fsp.rm(u.tmp, { force: true }); }
    if (this.ups.size >= 20) throw new Error('Πολλές μεταφορές μαζί'); const free = await fsp.statfs(this.root); if (free.bavail * free.bsize < size + 1e9) throw new Error('Ο δίσκος γέμισε');
    const up = crypto.randomUUID(); this.ups.set(up, { name: safeName(name), size, got: 0, at: okAt(at), tmp: path.join(this.sys, 'tmp', up), t: Date.now() }); return up;
  }
  async part({ upload, offset, data }) {
    const u = this.ups.get(String(upload)); if (!u) throw new Error('Άγνωστη μεταφορά'); if (u.w) throw new Error('Το προηγούμενο κομμάτι γράφεται ακόμη'); const b = Buffer.from(String(data), 'base64');
    if (Number(offset) < u.got) return u.got; if (Number(offset) !== u.got || !b.length || u.got + b.length > u.size) throw new Error('Λάθος σειρά κομματιών'); // ίδιο κομμάτι δεύτερη φορά: δεν ξαναγράφεται
    u.w = true; try { await fsp.appendFile(u.tmp, b); u.got += b.length; u.t = Date.now(); } finally { u.w = false; } return u.got;
  }
  async finish({ upload, about, text, folder }) {
    const u = this.ups.get(String(upload)); if (!u) throw new Error('Άγνωστη μεταφορά'); if (u.got !== u.size) throw new Error('Λείπουν κομμάτια'); this.ups.delete(String(upload));
    if (folder === 'online') { const b = await fsp.readFile(u.tmp); try { if (JSON.parse(b).mnimi !== 'helper') throw 0; } catch { await fsp.rm(u.tmp, { force: true }); throw new Error('Λάθος αντίγραφο'); } await this.write(path.join(this.sys, 'app', 'online.json'), b); const dir = path.join(this.root, 'Αντίγραφα μνήμης'), f = path.join(dir, `Andreas Online ${day(new Date())}.json`); await fsp.mkdir(dir, { recursive: true }); await fsp.copyFile(u.tmp, f, fs.constants.COPYFILE_EXCL).catch(() => {}); await fsp.rm(u.tmp, { force: true }); return { ok: true }; }
    const id = await this.hash(u.tmp), have = this.find(id); let rel = have;
    if (!have) {
      const dir = [folder === 'memory' ? 'Αντίγραφα μνήμης' : IMG.test(u.name) ? 'Φωτογραφίες' : 'Έγγραφα', u.at.slice(0, 4), u.at.slice(0, 7)], d = path.join(this.root, ...dir); await fsp.mkdir(d, { recursive: true });
      const x = path.extname(u.name), b = u.name.slice(0, u.name.length - x.length);
      for (let i = 1; ; i++) { const n = i > 1 ? `${b} (${i})${x}` : u.name, to = path.join(d, n); try { await fsp.link(u.tmp, to); } catch (e) { if (e.code === 'EEXIST') continue; if (!['EPERM', 'ENOTSUP', 'ENOSYS', 'EOPNOTSUPP', 'EXDEV'].includes(e.code)) throw e; try { await fsp.copyFile(u.tmp, to, fs.constants.COPYFILE_EXCL); } catch (e2) { if (e2.code === 'EEXIST') continue; throw e2; } } rel = [...dir, n].join('/'); break; }
      await this.add(rel, path.join(this.root, rel), await fsp.stat(path.join(this.root, rel)), String(text || '').slice(0, 400000)); this.files.get(rel).at = u.at; await this.saveIndex();
    }
    await fsp.rm(u.tmp, { force: true }); if (about || !this.meta.has(id)) await this.note({ id, about, at: u.at }); return { id, path: rel, already: !!have };
  }
  async note({ id, about, at }) { if (!this.find(String(id))) throw new Error('Δεν υπάρχει αυτό το αρχείο'); const m = { ...this.meta.get(id), ...(about !== undefined && { about: String(about || '').slice(0, 4000) }), ...(at && { at: okAt(at) }) }; this.meta.set(id, m); await this.write(path.join(this.sys, 'meta', id + '.json'), JSON.stringify(m)); }

  async save(name, buf, at) { const upload = await this.begin({ name, size: buf.length, at }); const u = this.ups.get(upload); await fsp.writeFile(u.tmp, buf); u.got = buf.length; return (await this.finish({ upload })).id; }

  /* ---- σημειώσεις του Offline: η πιο πρόσφατη αλλαγή κερδίζει ---- */
  digest() { const h = crypto.createHash('sha256'); for (const k of [...this.notes.keys()].sort()) h.update(k + ':' + this.notes.get(k).e.mod + '\n'); return h.digest('hex'); }
  compare(have) { const need = [], newer = []; for (const [id, mod] of Object.entries(have)) { const n = this.notes.get(id); if (!n || n.e.mod < mod) need.push(id); } for (const [id, n] of this.notes) if (!(have[id] >= n.e.mod)) newer.push(id); return { need, newer }; }
  async putNotes(l) {
    let n = 0; for (const x of (Array.isArray(l) ? l : []).slice(0, 200)) {
      if (!/^[a-f0-9]{32}$/.test(x?.id) || !/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(x.mod) || !x.deleted && (typeof x.text !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(x.at))) continue;
      const old = this.notes.get(x.id); if (old && old.e.mod >= x.mod) continue; this.notes.set(x.id, { s: ++this.seq, e: x }); n++;
    }
    if (n) await (this.nsave = (this.nsave || Promise.resolve()).catch(() => {}).then(() => this.write(path.join(this.sys, 'app', 'notes.json'), JSON.stringify({ seq: this.seq, notes: [...this.notes] })))); return n;
  }
  async putPic(pid, name, buf) { if (this.pics[pid] && this.find(this.pics[pid])) return; this.pics[pid] = await this.save(name, buf); await (this.psave = (this.psave || Promise.resolve()).catch(() => {}).then(() => this.write(path.join(this.sys, 'app', 'pics.json'), JSON.stringify(this.pics)))); }
  notesAfter(after) { const l = [...this.notes.values()].filter(n => n.s > (+after || 0)).sort((a, b) => a.s - b.s), out = []; let size = 0; for (const n of l) { const { files, from, ...e } = n.e, x = e.deleted ? { id: e.id, deleted: true } : { ...e, photos: (e.photos || []).map(p => this.pics[p]).filter(Boolean) }; size += JSON.stringify(x).length; if (out.length && (size > 200000 || out.length >= 40)) break; out.push(x); after = n.s; } return { after: +after || 0, more: l.length > out.length, entries: out }; }

  /* ---- αναζήτηση και ανάγνωση ---- */
  find(id) { for (const [p, f] of this.files) if (f.id === id) return p; return null; }
  row(p, f, near) { const m = this.meta.get(f.id) || {}; return { id: f.id, name: path.posix.basename(p), folder: path.posix.dirname(p), at: m.at || f.at, size: f.size, ...(m.about && { about: m.about }), ...(this.text.get(f.id) && { text: this.text.get(f.id).length }), ...(near && { near }) }; }
  search({ words = '', from = '', to = '', kind = '', limit = 30 }) {
    const w = norm(words).split(/[^\p{L}\p{N}]+/u).filter(x => x.length > 1).map(x => x.length > 5 ? x.slice(0, -2) : x.length > 3 ? x.slice(0, -1) : x), seen = new Set(), out = [];
    for (const [p, f] of this.files) {
      if (seen.has(f.id)) continue; const r = this.row(p, f), d = r.at.slice(0, 10); if (from && d < from || to && d > to || kind === 'photo' && !IMG.test(p) || kind === 'file' && IMG.test(p) || p.startsWith('Αντίγραφα μνήμης/') && !w.length) continue;
      const head = norm(p + ' ' + (r.about || '')); let score = 0; const t = w.length ? this.normText(f.id) : '';
      let hit = ''; for (const x of w) { if (head.includes(x)) score += 110; else if (t.includes(x)) { score += 104; hit ||= x; } } if (w.length && !score) continue;
      if (hit) { const i = t.indexOf(hit), s = this.text.get(f.id); r.near = s.slice(Math.max(0, i - 120), i + 280).replace(/\s+/g, ' ').trim(); } seen.add(f.id); out.push([score, r]);
    }
    return { total: out.length, files: out.sort((a, b) => b[0] - a[0] || (a[1].at < b[1].at ? 1 : -1)).slice(0, Math.min(100, Math.max(1, +limit || 30))).map(x => x[1]) };
  }
  normText(id) { const t = this.text.get(id); if (!t) return ''; this.nt ??= new Map(); let n = this.nt.get(id); if (n === undefined) { n = [...t].map(c => norm(c)[0] ?? ' ').join(''); if (n.length !== t.length) n = norm(t); this.nt.set(id, n); } return n; }
  info(id) { const p = this.find(String(id)); if (!p) throw new Error('Δεν υπάρχει αυτό το αρχείο'); return this.row(p, this.files.get(p)); }
  readText({ id, start = 0 }) { const r = this.info(id), t = this.text.get(r.id) || '', s = Math.max(0, +start || 0); return { ...r, start: s, total: t.length, content: t.slice(s, s + 20000) }; }
  async bytes({ id, offset = 0, length = 600000 }) {
    const r = this.info(id), full = path.join(this.root, this.find(r.id)), o = Math.max(0, +offset || 0), n = Math.min(3e6, Math.max(1, +length || 600000), r.size - o); if (n <= 0) return { name: r.name, size: r.size, offset: o, data: '' };
    const h = await fsp.open(full, 'r'); try { const b = Buffer.alloc(n), { bytesRead } = await h.read(b, 0, n, o); return { name: r.name, size: r.size, offset: o, data: b.subarray(0, bytesRead).toString('base64') }; } finally { await h.close(); }
  }
  status() { let size = 0; for (const f of this.files.values()) size += f.size; const s = fs.statfsSync(this.root); return { files: this.files.size, bytes: size, free: s.bavail * s.bsize, lastBackup: this.lastBackup || '', backup: this.backup ? this.backupState || 'ok' : 'none' }; }

  /* ---- αντίγραφο στον δεύτερο δίσκο: προσθέτει και κρατά τις παλιές εκδόσεις, δεν σβήνει ποτέ ---- */
  async copyAll() {
    if (!this.backup) return 0; let n = 0;
    try {
      await fsp.access(path.parse(path.resolve(this.backup)).root); await fsp.mkdir(this.backup, { recursive: true });
      const list = [...this.files.keys()]; for (const d of ['meta', 'app']) for (const f of await fsp.readdir(path.join(this.sys, d))) list.push(`.andreas/${d}/${f}`);
      for (const rel of list) {
        const a = path.join(this.root, rel), b = path.join(this.backup, rel), s = await fsp.stat(a).catch(() => null); if (!s) continue; const t = await fsp.stat(b).catch(() => null);
        if (t && t.size === s.size && Math.abs(t.mtimeMs - s.mtimeMs) < 2500) continue; await fsp.mkdir(path.dirname(b), { recursive: true });
        const tmp = b + '.μισό'; await fsp.copyFile(a, tmp); await fsp.utimes(tmp, s.atime, s.mtime);
        if (t) { const x = path.extname(rel), old = path.join(this.backup, 'Παλιές εκδόσεις', rel.slice(0, rel.length - x.length) + ' ' + stamp(new Date(t.mtimeMs)).replace(':', '-') + '-' + Math.round(t.mtimeMs % 60000) + x); await fsp.mkdir(path.dirname(old), { recursive: true }); await fsp.rename(b, old); }
        await fsp.rename(tmp, b); n++;
      }
      this.lastBackup = stamp(new Date()); this.backupState = 'ok'; await this.write(path.join(this.sys, 'backup.json'), JSON.stringify({ at: this.lastBackup }));
    } catch (x) { this.backupState = 'error'; this.log('αντίγραφο: ' + (x.code || x.message)); throw x; }
    return n;
  }
}
const okAt = a => /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d/.test(String(a)) ? String(a).slice(0, 16) : stamp(new Date());
module.exports = { Store, safeName, norm, stamp };
