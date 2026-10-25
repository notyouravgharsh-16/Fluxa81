const fs = require('fs');
const file = 'services/storage/supabase-storage.ts';
let content = fs.readFileSync(file, 'utf8');

const targetStr = ".createSignedUrl(storageKey, expiresInSeconds);";
const replacementStr = ".createSignedUrl(storageKey, expiresInSeconds, { download: false });";

content = content.replace(targetStr, replacementStr);
fs.writeFileSync(file, content);
