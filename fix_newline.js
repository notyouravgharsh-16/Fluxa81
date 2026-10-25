const fs = require('fs');
const file = 'desktop-client/src/renderer/App.tsx';
let content = fs.readFileSync(file, 'utf8');
content = content.replace('\\\\n', '\n');
fs.writeFileSync(file, content);
