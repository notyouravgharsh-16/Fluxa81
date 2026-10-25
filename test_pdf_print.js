const { app, BrowserWindow } = require('electron');
app.whenReady().then(async () => {
  let win = new BrowserWindow({ show: true });
  win.webContents.session.on('will-download', (event, item, webContents) => {
    console.log('Download triggered:', item.getFilename());
  });
  await win.loadURL('https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf');
  console.log('Loaded');
  setTimeout(() => app.quit(), 2000);
});
