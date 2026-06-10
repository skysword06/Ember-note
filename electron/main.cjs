const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('node:path');

function createWindow() {
  const win = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1120,
    minHeight: 720,
    icon: path.join(__dirname, '..', 'public', 'icons', 'electron-icon.png'),
    title: 'Ember note',
    backgroundColor: '#1C1710',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://127.0.0.1:5173';
  if (process.env.NODE_ENV === 'production') {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  } else {
    win.loadURL(devUrl);
  }
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.handle('open-external-search', async (_event, engine, text) => {
  const query = encodeURIComponent(String(text || '').trim());
  if (!query) return { ok: false, error: 'empty query' };
  const url =
    engine === 'google'
      ? `https://www.google.com/search?q=${query}`
      : `https://www.baidu.com/s?wd=${query}`;
  await shell.openExternal(url);
  return { ok: true };
});

ipcMain.handle('deepseek-chat', async (_event, payload) => {
  const apiKey = String(payload?.apiKey || '').trim();
  const baseUrl = String(payload?.baseUrl || 'https://api.deepseek.com').replace(/\/$/, '');
  const model = String(payload?.model || 'deepseek-chat');
  const messages = Array.isArray(payload?.messages) ? payload.messages : [];
  if (!apiKey) throw new Error('请先在设置中填写 DeepSeek API Key。');

  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      messages,
      temperature: payload?.temperature ?? 0.3,
      stream: false
    })
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`DeepSeek 请求失败：${response.status} ${detail.slice(0, 240)}`);
  }

  return response.json();
});
