const { app, BrowserWindow } = require('electron');
app.whenReady().then(async () => {
  let printWin = new BrowserWindow({ 
    show: true,
    webPreferences: { plugins: true }
  });
  
  printWin.webContents.session.on('will-download', (event, item, webContents) => {
    console.log('[TEST] Download triggered (FAILED: PDF did not render)');
    event.cancel();
  });
  
  printWin.webContents.on('did-finish-load', () => {
    console.log('[TEST] did-finish-load fired');
  });

  await printWin.loadURL('https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf');
  console.log('[TEST] Promise loadURL resolved');
  
  await new Promise(r => setTimeout(r, 2000));
  console.log('[TEST] 2000ms delay completed. PDF should be fully rendered now.');
  
  printWin.webContents.print({ 
    silent: true, 
    deviceName: 'Microsoft Print to PDF', // Explicitly selecting for local test
    copies: 1,
    color: true,
    duplexMode: 'simplex'
  }, (success, failureReason) => {
    console.log('[TEST] Print Callback -> success:', success, 'failureReason:', failureReason);
    setTimeout(() => app.quit(), 500);
  });
});
