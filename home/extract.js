// Διαβάζει το κείμενο ενός αρχείου. Τρέχει σε χωριστό νήμα με όριο χρόνου και μνήμης, ώστε ένα χαλασμένο αρχείο να μη ρίχνει το πρόγραμμα.
'use strict';
const { parentPort, workerData } = require('worker_threads'), fs = require('fs'), path = require('path'), zlib = require('zlib');
const MAX = 400000;

function unzip(b) {
  let i = b.length - 22; while (i >= 0 && b.readUInt32LE(i) !== 0x06054b50) i--; if (i < 0) throw new Error('zip');
  const out = new Map();
  for (let p = b.readUInt32LE(i + 16); p + 46 <= b.length && b.readUInt32LE(p) === 0x02014b50;) {
    const n = b.readUInt16LE(p + 28), name = b.toString('utf8', p + 46, p + 46 + n), how = b.readUInt16LE(p + 10), size = b.readUInt32LE(p + 20), at = b.readUInt32LE(p + 42);
    out.set(name, () => { const s = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28), d = b.subarray(s, s + size); return (how ? zlib.inflateRawSync(d, { maxOutputLength: 60e6 }) : d).toString('utf8'); });
    p += 46 + n + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return out;
}
const plain = x => x.replace(/<[^>]+>/g, '').replace(/&#(x?)([0-9a-f]+);/gi, (_, h, n) => { const c = parseInt(n, h ? 16 : 10); return c < 0x110000 ? String.fromCodePoint(c) : ''; }).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const decode = b => { try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1253').decode(b); } };

async function read(file) {
  const x = path.extname(file).toLowerCase(), b = fs.readFileSync(file);
  if (['.txt', '.csv', '.md', '.json', '.xml', '.ics', '.vcf', '.log'].includes(x)) return decode(b);
  if (x === '.html' || x === '.htm') return plain(decode(b).replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' '));
  if (x === '.docx') return plain(unzip(b).get('word/document.xml')().replace(/<w:tab\/>/g, '\t').replace(/<\/w:p>|<w:br\/>/g, '\n'));
  if (x === '.odt') return plain(unzip(b).get('content.xml')().replace(/<\/text:(p|h)>/g, '\n'));
  if (x === '.pptx') { const z = unzip(b); return [...z.keys()].filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((p, q) => parseInt(p.match(/\d+/)) - parseInt(q.match(/\d+/))).map(n => plain(z.get(n)().replace(/<\/a:p>/g, '\n'))).join('\n\n'); }
  if (x === '.xlsx' || x === '.xlsm') {
    const z = unzip(b), ss = z.has('xl/sharedStrings.xml') ? [...z.get('xl/sharedStrings.xml')().matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map(m => plain(m[1] || '')) : [];
    const names = z.has('xl/workbook.xml') ? [...z.get('xl/workbook.xml')().matchAll(/<sheet [^>]*name="([^"]*)"/g)].map(m => plain(m[1])) : []; let t = names.join(', ') + '\n';
    for (const n of z.keys()) if (/^xl\/worksheets\/sheet\d+\.xml$/.test(n) && t.length < MAX) for (const r of z.get(n)().matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
      t += [...r[1].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/g)].map(c => { const v = /<v>([\s\S]*?)<\/v>/.exec(c[2])?.[1]; return /t="s"/.test(c[1]) ? ss[+v] ?? '' : plain(v ?? c[2]); }).join(' | ') + '\n'; if (t.length > MAX) break;
    }
    return t;
  }
  if (x === '.pdf') {
    const pdf = require('./vendor/pdf.js'); pdf.GlobalWorkerOptions.workerSrc = path.join(__dirname, 'vendor', 'pdf.worker.js');
    const d = await pdf.getDocument({ data: new Uint8Array(b), isEvalSupported: false, verbosity: 0 }).promise; let t = '';
    for (let i = 1; i <= d.numPages && t.length < MAX; i++) t += (await (await d.getPage(i)).getTextContent()).items.map(k => k.str + (k.hasEOL ? '\n' : '')).join('') + '\n\n';
    return t;
  }
  return '';
}
read(workerData).then(t => parentPort.postMessage(t.slice(0, MAX)), () => parentPort.postMessage(''));
