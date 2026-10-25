const fs = require('fs');
const file = 'desktop-client/src/renderer/App.tsx';
let content = fs.readFileSync(file, 'utf8');

// Fix analytics crash
content = content.replace(
  `{analytics.revenue.toFixed(2)}`,
  `{(analytics.revenue || 0).toFixed(2)}`
);

content = content.replace(
  `{analytics.pages}`,
  `{analytics.pages || 0}`
);

content = content.replace(
  `{analytics.color}`,
  `{analytics.color || 0}`
);

content = content.replace(
  `{analytics.bw}`,
  `{analytics.bw || 0}`
);

content = content.replace(
  `{(analytics.bw / (analytics.totalPrints||1))*100}%`,
  `{((analytics.bw || 0) / (analytics.totalPrints || 1)) * 100}%`
);

content = content.replace(
  `{(analytics.color / (analytics.totalPrints||1))*100}%`,
  `{((analytics.color || 0) / (analytics.totalPrints || 1)) * 100}%`
);

fs.writeFileSync(file, content);
