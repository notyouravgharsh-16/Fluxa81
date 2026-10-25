const fs = require('fs');
const file = 'desktop-client/src/main.ts';
let content = fs.readFileSync(file, 'utf8');

const targetError = "throw new Error(`Job ${job.id} has no document URL. Real printing requires a document URL.`);";
const replacementError = "throw new Error('Print failed: documentUrl is missing from the cloud print-job payload.');";

content = content.replace(targetError, replacementError);
fs.writeFileSync(file, content);
