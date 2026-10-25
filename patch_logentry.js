const fs = require('fs');
const file = 'desktop-client/src/main.ts';
let content = fs.readFileSync(file, 'utf8');

const targetType = `interface LogEntry {
  id: string;
  time: string;
  message: string;
  type: string;
  details?: any;
}`;

const replacementType = `interface LogEntry {
  id: string;
  time: string;
  message: string;
  type: string;
  component?: string;
  status?: string;
  details?: any;
}`;

content = content.replace(targetType, replacementType);
fs.writeFileSync(file, content);
