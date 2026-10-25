const fs = require('fs');
let code = fs.readFileSync('desktop-client/src/main.ts', 'utf8');
if (!code.includes('import.meta.url')) {
  const importRegex = /import .* from '.*';/g;
  let lastImportIndex = 0;
  let match;
  while ((match = importRegex.exec(code)) !== null) {
      lastImportIndex = match.index + match[0].length;
  }
  const injection = `
import { fileURLToPath } from 'url';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
`;
  code = code.slice(0, lastImportIndex) + '\n' + injection + code.slice(lastImportIndex);
  fs.writeFileSync('desktop-client/src/main.ts', code);
}
