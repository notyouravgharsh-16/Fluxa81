const fs = require('fs');
const files = [
  'components/brand/fluxa-logo.tsx',
  'components/customer/customer-dashboard-client.tsx',
  'components/developer/connector-installer-client.tsx',
  'components/developer/master-dashboard-client.tsx',
  'components/employee/employee-printers-client.tsx',
  'components/feedback/route-loading-state.tsx',
  'components/landing/cinematic-landing-page.tsx',
  'components/navigation/top-navigation.tsx',
  'components/organization/organization-settings-client.tsx',
  'components/organization/printer-inventory-client.tsx',
  'components/ui/avatar.tsx',
  'app/(auth)/login/login-form.tsx',
  'app/customer/jobs/[jobId]/page.tsx',
  'app/developer/login/page.tsx',
  'app/layout.tsx',
  'app/profile/page.tsx'
];

files.forEach(file => {
  let content = fs.readFileSync(file, 'utf8');
  content = content.replace(/FLUXA/g, 'FLUXA8');
  fs.writeFileSync(file, content);
});
console.log('Rebranded FLUXA to FLUXA8.');
