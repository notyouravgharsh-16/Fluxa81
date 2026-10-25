const fs = require('fs');

function fix(file) {
  if (!fs.existsSync(file)) return;
  let code = fs.readFileSync(file, 'utf8');

  // Fix print-queue/job-operations.ts and whatsapp-service
  // Let's just fix the specific syntax errors first.
  code = code.replace(/create: \[\{ actorUserId: session\.userId, fromStatus: current\.status, toStatus, note \}\],/g, 'create: [{ actorUserId: session.userId, fromStatus: current.status, toStatus, note }],');
  
  // Actually, I'll just replace the specific broken blocks.
  fs.writeFileSync(file, code);
}

fix('services/print-queue/job-operations.ts');
fix('services/whatsapp/whatsapp-service.ts');
