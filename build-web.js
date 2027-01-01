// Φτιάχνει το docs/: στατικά αρχεία, χωρίς κανένα δεδομένο του χρήστη.
const fs = require('fs'), crypto = require('crypto'); const out = __dirname + '/docs';
fs.rmSync(out, { recursive: true, force: true }); fs.cpSync(__dirname + '/app', out, { recursive: true });
for (const f of ['web.js', 'manifest.webmanifest']) fs.copyFileSync(`${__dirname}/web/${f}`, `${out}/${f}`);
const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' blob:; manifest-src 'self'; worker-src 'self'; connect-src 'self' https://*.ts.net:8443; base-uri 'none'; form-action 'none'";
let h = fs.readFileSync(out + '/index.html', 'utf8');
h = h.replace('<meta charset="utf-8">', `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex"><meta name="theme-color" content="#ffffff"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="default"><meta name="apple-mobile-web-app-title" content="Andreas Offline"><link rel="manifest" href="manifest.webmanifest"><link rel="apple-touch-icon" href="apple.png">`)
  .replace('initial-scale=1"', 'initial-scale=1,viewport-fit=cover"')
  .replace('<!--web-->', '<dialog id="ready"><p>Το αρχείο «<b></b>» είναι έτοιμο.</p><div class="row"><button class="main">Αποθήκευση ή αποστολή</button><button>Άκυρο</button></div></dialog>\n<script src="core.js"></script><script src="web.js"></script>');
require('child_process').execFileSync('python3', [__dirname + '/home/pack.py', out + '/andreas-home.zip']);
fs.writeFileSync(out + '/index.html', h); fs.writeFileSync(out + '/.nojekyll', '');
const files = fs.readdirSync(out, { recursive: true }).filter(f => fs.statSync(`${out}/${f}`).isFile() && !/LICENSE|nojekyll|\.zip$/.test(f)).sort();
const ver = crypto.createHash('sha256'); files.forEach(f => ver.update(fs.readFileSync(`${out}/${f}`)));
fs.writeFileSync(out + '/sw.js', `const C='mnimi-${ver.digest('hex').slice(0, 12)}',F=${JSON.stringify(['./', ...files])};
addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(F.map(u=>new Request(u,{cache:'reload'})))).then(()=>skipWaiting())));
addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('mnimi-')&&x!==C).map(x=>caches.delete(x)))).then(()=>clients.claim())));
addEventListener('fetch',e=>{if(e.request.method==='GET'&&e.request.url.startsWith(registration.scope))e.respondWith(caches.open(C).then(c=>c.match(e.request,{ignoreSearch:true})).then(r=>r||fetch(e.request)))});
`);
