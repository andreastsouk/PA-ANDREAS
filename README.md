# Andreas Offline

Προσωπικό αρχείο αναμνήσεων, κρυπτογραφημένο στη συσκευή. Εδώ υπάρχει μόνο το πρόγραμμα, κανένα δεδομένο χρήστη.

- `app/`: οθόνες και `core.js`, ο κοινός πυρήνας κρυπτογράφησης (AES-256-GCM, PBKDF2)
- `main.js`, `preload.js`, `store-fs.js`: η εφαρμογή για Windows (Electron). `npm run dist`
- `web/`, `build-web.js`: η έκδοση για iPhone και iPad. `node build-web.js` γράφει το `docs/`, που σερβίρει το GitHub Pages
