# Φτιάχνει το andreas-home.zip για τα Windows. Μόνο πρόγραμμα, κανένα κλειδί και κανένα προσωπικό στοιχείο.
import sys, zipfile, pathlib
here = pathlib.Path(__file__).parent
run = lambda f, admin: ('@echo off\r\npowershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process powershell -Verb RunAs -ArgumentList \'-NoProfile -ExecutionPolicy Bypass -File \\"%~dp0' + f + '\\"\'"\r\n').encode('ascii')
items = {'Εγκατάσταση.cmd': run('install.ps1', 1), 'Σύνδεση συσκευής.cmd': run('pair.ps1', 1)}
for f in ('install.ps1', 'pair.ps1', 'ΔΙΑΒΑΣΕ.txt'): items[f] = b'\xef\xbb\xbf' + (here / f).read_text('utf-8').replace('\n', '\r\n').encode()  # με BOM, αλλιώς τα Windows χαλάνε τα ελληνικά
for f in ('server.js', 'store.js', 'extract.js', 'vendor/pdf.js', 'vendor/pdf.worker.js', 'vendor/LICENSE'): items[f] = (here / f).read_bytes()
with zipfile.ZipFile(sys.argv[1], 'w', zipfile.ZIP_DEFLATED) as z:
    for n, d in items.items():
        i = zipfile.ZipInfo('Andreas Home/' + n, (2027, 1, 1, 0, 0, 0)); i.compress_type = zipfile.ZIP_DEFLATED; z.writestr(i, d)
