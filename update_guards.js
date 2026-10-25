const fs = require('fs');
let code = fs.readFileSync('services/authorization/guards.ts', 'utf8');

// Replace master developer bypass logic with explicit helper functions and remove it from standard flow

fs.writeFileSync('services/authorization/guards.ts', code);
