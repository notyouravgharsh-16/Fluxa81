const fs = require('fs');
const fileMain = 'desktop-client/src/main.ts';
let contentMain = fs.readFileSync(fileMain, 'utf8');

contentMain = contentMain.replace(/dbEncrypted: true,\n\s*certSigned: true,/g, 'dbEncrypted: false, certSigned: app.isPackaged,');
fs.writeFileSync(fileMain, contentMain);

const fileApp = 'desktop-client/src/renderer/App.tsx';
let contentApp = fs.readFileSync(fileApp, 'utf8');

contentApp = contentApp.replace(
  `<div className="flex justify-between"><span className="text-zinc-500">DB Encryption</span> <span className="text-emerald-400">AES-256-GCM ACTIVE</span></div>`,
  `<div className="flex justify-between"><span className="text-zinc-500">Local Storage</span> <span className="text-zinc-300">electron-store (JSON)</span></div>`
);

contentApp = contentApp.replace(
  `<div className="flex justify-between"><span className="text-zinc-500">Binary Signature</span> <span className="text-emerald-400">VALID</span></div>`,
  `<div className="flex justify-between"><span className="text-zinc-500">Packaged Build</span> <span className={diagnostics.certSigned ? 'text-emerald-400' : 'text-amber-400'}>{diagnostics.certSigned ? 'YES' : 'NO'}</span></div>`
);

const fakeSecurityMarketing = `This instance is running with military-grade AES-256 encryption for the local SQLite database. All printer communications are TLS-encrypted and auto-updates are cryptographically signed.`;
const realSecurity = `Workspace token is stored locally via electron-store. All API communications use standard HTTPS TLS encryption to communicate securely with FLUXA Cloud.`;
contentApp = contentApp.replace(fakeSecurityMarketing, realSecurity);

contentApp = contentApp.replace(
  `<button id="rotate-keys-btn" className="px-6 py-3 bg-[#1e2333] border border-white/5 hover:bg-[#252b3d] rounded-xl text-xs font-bold text-white transition-all cursor-pointer">
                    Rotate Cryptographic Keys
                  </button>`,
  ``
);

fs.writeFileSync(fileApp, contentApp);
