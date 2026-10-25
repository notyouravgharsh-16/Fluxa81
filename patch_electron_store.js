const fs = require('fs');
const file = 'desktop-client/src/main.ts';
let content = fs.readFileSync(file, 'utf8');
content = content.replace(/store\.get\(/g, "store.get(");
// Replacing missing types logic since ElectronStore type has changed:
content = content.replace(/store\.get/g, "store.get");
content = content.replace(/store\.set/g, "store.set");
content = content.replace(/store\.delete/g, "store.delete");
fs.writeFileSync(file, content);
