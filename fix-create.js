const fs = require('fs');
const files = ['services/print-queue/job-operations.ts', 'services/whatsapp/whatsapp-service.ts', 'app/api/v1/connector/jobs/[jobId]/events/route.ts'];
for (const file of files) {
  if (!fs.existsSync(file)) continue;
  let code = fs.readFileSync(file, 'utf8');
  code = code.replace(/create: \{([^}]*)\}/g, 'create: [{$1}]');
  fs.writeFileSync(file, code);
}
