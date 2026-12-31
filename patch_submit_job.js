const fs = require('fs');
const file = 'desktop-client/src/main.ts';
let content = fs.readFileSync(file, 'utf8');

const targetCatch = `    } catch (e: any) { 
       job.status = 'Failed';
       addLog(\`Job \${job.id} failed to print on \${targetPrinter.name}: \${e.message}\`, 'error');
    }`;

const replacementCatch = `    } catch (e: any) { 
       job.status = 'Failed';
       addLog(\`Job \${job.id} failed to print on \${targetPrinter.name}: \${e.message}\`, 'error');
       
       const token = store.get('workspaceToken', '') as string;
       const backendUrl = store.get('backendUrl', process.env.FLUXA_API_URL || 'https://fluxa16.vercel.app') as string;
       if (token) {
         fetch(\`\${backendUrl}/api/v1/connector/jobs/\${job.id}/status\`, {
           method: 'POST',
           headers: { 'Content-Type': 'application/json', 'x-api-key': token },
           body: JSON.stringify({ status: 'FAILED', reason: e.message })
         }).catch(e => console.error("Cloud status update failed:", e));
       }
    }`;

content = content.replace(targetCatch, replacementCatch);
fs.writeFileSync(file, content);
