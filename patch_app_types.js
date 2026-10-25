const fs = require('fs');
const file = 'desktop-client/src/renderer/App.tsx';
let content = fs.readFileSync(file, 'utf8');

// Fix e is unknown
content = content.replace(
  `} catch (e) {\\n      alert(e.message);\\n    }`,
  `} catch (e: any) {\\n      alert(e.message);\\n    }`
);

// Fix systemPrinters array type
content = content.replace(
  `const [systemPrinters, setSystemPrinters] = useState([]);`,
  `const [systemPrinters, setSystemPrinters] = useState<any[]>([]);`
);

fs.writeFileSync(file, content);
