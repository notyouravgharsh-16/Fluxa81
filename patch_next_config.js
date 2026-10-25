const fs = require('fs');
const file = 'next.config.ts';
let content = fs.readFileSync(file, 'utf8');

content = content.replace("  outputFileTracing: false,\n", "");
fs.writeFileSync(file, content);
