const fs = require('fs');

function fix(file) {
  if (!fs.existsSync(file)) return;
  let code = fs.readFileSync(file, 'utf8');

  // Fix print-queue/job-operations.ts
  code = code.replace(/description: note \|\| `Employee updated job to \$\{toStatus\}\]`,/g, 'description: note || `Employee updated job to ${toStatus}`,');
  code = code.replace(/message: note \|\| `Your print job is now \$\{toStatus\.replaceAll\("_", " "\)\.toLowerCase\(\)\}\]\.`,/g, 'message: note || `Your print job is now ${toStatus.replaceAll("_", " ").toLowerCase()}.`,');
  
  code = code.replace(/description: note \|\| `Employee updated job to \$\{toStatus\}\]`,/, 'description: note || `Employee updated job to ${toStatus}`,');

  // Fix the missing closing brackets
  // The structure is:
  // create: [{
  //   organizationId: organization.id,
  //   userId: current.customerUserId,
  //   action,
  //   description: note || `Employee updated job to ${toStatus}`,
  // },
  // } : undefined,
  // It should be:
  // }],
  code = code.replace(/},\n      } : undefined/g, '}],\n      } : undefined');

  fs.writeFileSync(file, code);
}

fix('services/print-queue/job-operations.ts');
fix('services/whatsapp/whatsapp-service.ts');
