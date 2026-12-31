const fs = require('fs');
const file = 'desktop-client/src/renderer/App.tsx';
let content = fs.readFileSync(file, 'utf8');

content = content.replace(/https:\/\/api\.fluxa\.cloud/g, 'https://fluxa16.vercel.app');

fs.writeFileSync(file, content);
