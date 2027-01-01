const fs = require('fs'), path = require('path');
// Αποθήκη σε φάκελο. Κάθε εγγραφή μπαίνει πρώτα σε προσωρινό αρχείο, ώστε να μη μείνει ποτέ μισή.
module.exports = dir => {
  const file = n => path.join(dir, n + '.enc');
  for (const d of ['e', 'p']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  return {
    get: async n => { try { return new Uint8Array(fs.readFileSync(file(n))); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } },
    set: async o => {
      for (const [n, b] of Object.entries(o)) {
        if (b === null) { fs.rmSync(file(n), { force: true }); continue; }
        const tmp = file(n) + '.tmp', fd = fs.openSync(tmp, 'w');
        try { fs.writeFileSync(fd, b); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
        fs.renameSync(tmp, file(n));
      }
    },
    names: async p => fs.readdirSync(path.join(dir, p)).filter(f => /^[a-f0-9]{32}\.enc$/.test(f)).map(f => p + f.slice(0, -4))
  };
};
