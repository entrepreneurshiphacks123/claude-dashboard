const { app, BrowserWindow, Menu, shell } = require('electron');

// Start the backend server (self-initializing on require)
require('./server');

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 600,
    minHeight: 400,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 12, y: 12 },
    backgroundColor: '#08080f',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  mainWindow.loadURL('http://localhost:3333');

  // Open external links in the default browser (Chrome), not inside the app
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http') && !url.includes('localhost:3333')) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.includes('localhost:3333')) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Run JS in the renderer safely
function runInRenderer(js) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.executeJavaScript(js).catch(() => {});
  }
}

// ── Custom menu ─────────────────────────────

const isMac = process.platform === 'darwin';

const template = [
  ...(isMac ? [{
    label: app.name,
    submenu: [
      { role: 'about' },
      { type: 'separator' },
      { role: 'hide' },
      { role: 'hideOthers' },
      { role: 'unhide' },
      { type: 'separator' },
      { role: 'quit' },
    ],
  }] : []),
  {
    label: 'Session',
    submenu: [
      {
        label: 'New Session',
        accelerator: 'CmdOrCtrl+N',
        click: () => runInRenderer('window.dashboard.createTile()'),
      },
      {
        label: 'Close Session',
        accelerator: 'CmdOrCtrl+W',
        click: () => runInRenderer(
          'window.dashboard.activeTileId && window.dashboard.closeTile(window.dashboard.activeTileId)'
        ),
      },
      { type: 'separator' },
      {
        label: 'Next Session',
        accelerator: 'CmdOrCtrl+]',
        click: () => runInRenderer('window.dashboard.cycleActive(1)'),
      },
      {
        label: 'Previous Session',
        accelerator: 'CmdOrCtrl+[',
        click: () => runInRenderer('window.dashboard.cycleActive(-1)'),
      },
      { type: 'separator' },
      // Cmd+1 through Cmd+9
      ...Array.from({ length: 9 }, (_, i) => ({
        label: `Session ${i + 1}`,
        accelerator: `CmdOrCtrl+${i + 1}`,
        click: () => runInRenderer(
          `window.dashboard.tileOrder[${i}] && window.dashboard.setActive(window.dashboard.tileOrder[${i}])`
        ),
      })),
    ],
  },
  {
    label: 'Edit',
    submenu: [
      { role: 'undo' },
      { role: 'redo' },
      { type: 'separator' },
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      { role: 'selectAll' },
    ],
  },
  {
    label: 'View',
    submenu: [
      { role: 'reload' },
      { role: 'forceReload' },
      { role: 'toggleDevTools' },
      { type: 'separator' },
      { role: 'resetZoom' },
      { role: 'zoomIn' },
      { role: 'zoomOut' },
      { type: 'separator' },
      { role: 'togglefullscreen' },
    ],
  },
  {
    label: 'Window',
    submenu: [
      { role: 'minimize' },
      { role: 'zoom' },
      ...(isMac ? [
        { type: 'separator' },
        { role: 'front' },
      ] : [
        { role: 'close' },
      ]),
    ],
  },
];

// ── App lifecycle ───────────────────────────

app.whenReady().then(() => {
  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  app.quit();
});
