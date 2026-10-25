const fs = require('fs');
const file = 'desktop-client/src/renderer/App.tsx';
let content = fs.readFileSync(file, 'utf8');

const targetEnabled = `{p.enabled ? 'ACTIVE' : 'DISABLED'}`;
const replacementEnabled = `{p.enabled ? p.status || 'UNKNOWN' : 'DISABLED'}`;
content = content.replace(targetEnabled, replacementEnabled);

fs.writeFileSync(file, content);
