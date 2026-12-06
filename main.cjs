const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  shell
} = require('electron');

const path = require('node:path');
const fs = require('node:fs');
const engine = require('./engine.cjs');

// Preserve the original application's history location.
const data = path.join(
  app.getPath('appData'),
  'rehearsal'
);

fs.mkdirSync(data, { recursive: true });
app.setPath('userData', data);

let window;
let folder = null;
let plan = null;
let busy = false;

const journal = () => path.join(data, 'history');

function progress(value) {
  if (window && !window.isDestroyed()) {
    window.webContents.send('progress', value);
  }
}

function publicPlan(value) {
  return {
    ...value,
    files: value.files.map((file, index) => ({
      index,
      name: file.name,
      destination: file.destination,
      size: file.size
    }))
  };
}

function register(name, handler) {
  ipcMain.handle(name, async (event, ...args) => {
    if (
      event.sender !== window.webContents ||
      event.senderFrame !== window.webContents.mainFrame
    ) {
      throw new Error('Untrusted request.');
    }

    if (busy) {
      throw new Error(
        'Please wait for the current operation.'
      );
    }

    busy = true;

    try {
      return await handler(...args);
    } catch (error) {
      throw new Error(
        error.name === 'TimeoutError'
          ? 'Ollama timed out. Retry or use CPU mode.'
          : error.message
      );
    } finally {
      busy = false;
    }
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    window?.show();
    window?.focus();
  });

  app.whenReady().then(() => {
    window = new BrowserWindow({
      width: 1180,
      height: 840,
      minWidth: 850,
      minHeight: 650,
      backgroundColor: '#101318',
      icon: path.join(__dirname, 'assets/icon.png'),

      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });

    window.setMenu(null);

    window.webContents.setWindowOpenHandler(() => ({
      action: 'deny'
    }));

    window.webContents.on('will-navigate', event => {
      event.preventDefault();
    });

    window.on('close', event => {
      if (busy) {
        event.preventDefault();

        dialog.showMessageBox(window, {
          message:
            'Please wait for the current operation to finish.'
        });
      }
    });

    register('health', engine.checkOllama);

    register('choose', async () => {
      const selected = await dialog.showOpenDialog(
        window,
        {
          properties: ['openDirectory'],
          title: 'Choose a folder to organize'
        }
      );

      if (selected.canceled) return null;

      const root = await fs.promises.realpath(
        selected.filePaths[0]
      );

      if (root === path.parse(root).root) {
        throw new Error(
          'Choose a folder, not an entire drive.'
        );
      }

      const relative = path.relative(data, root);

      const insideSettings =
        !relative ||
        (
          !relative.startsWith('..' + path.sep) &&
          relative !== '..' &&
          !path.isAbsolute(relative)
        );

      if (insideSettings) {
        throw new Error(
          'Choose a personal folder, not Rehearsal’s settings folder.'
        );
      }

      folder = root;
      plan = null;

      return folder;
    });

    register('plan', async ({ prompt, cpu } = {}) => {
      plan = null;

      if (!folder) {
        throw new Error('Choose a folder first.');
      }

      const health = await engine.checkOllama();

      if (!health.ready) {
        throw new Error(health.message);
      }

      const snapshot = await engine.scan(
        folder,
        progress
      );

      if (!snapshot.files.length) {
        return {
          empty: true,
          skippedEntries: snapshot.skippedEntries
        };
      }

      progress({
        phase: 'Asking local AI',
        current: 0,
        total: 0,
        name: 'Allow up to two minutes.'
      });

      try {
        const answer = await engine.chooseStrategy(
          prompt,
          snapshot.files,
          cpu === true
        );

        plan = engine.makePlan(snapshot, answer);

        return publicPlan(plan);
      } catch (error) {
        return {
          error: error.message,
          skippedEntries: snapshot.skippedEntries
        };
      }
    });

    register('apply', async ({ id, indexes } = {}) => {
      if (!plan || plan.id !== id) {
        throw new Error('Generate a fresh preview.');
      }

      const selected = engine.selectFiles(
        plan,
        indexes
      );

      const answer = await dialog.showMessageBox(
        window,
        {
          type: 'question',
          buttons: [
            'Cancel',
            'Apply selected moves'
          ],
          defaultId: 0,
          cancelId: 0,

          message:
            `Move ${selected.files.length} selected files?`,

          detail:
            `Destination: ${path.join(
              selected.root,
              selected.output
            )}\nUnchecked files remain in place. ` +
            'Close programs editing these files first.'
        }
      );

      if (answer.response !== 1) {
        return { canceled: true };
      }

      plan = null;

      const result = await engine.apply(
        selected,
        journal(),
        progress
      );

      return {
        id: result.id,
        state: result.state,
        error: result.error
      };
    });

    register('history', async () => {
      const records = await engine.history(journal());

      return records.map(record => ({
        id: record.id,
        root: record.root,
        created: record.created,
        state: record.state,
        count: record.files.length,
        error: record.error
      }));
    });

    register('undo', async id => {
      const record = (
        await engine.history(journal())
      ).find(item => item.id === id);

      if (!record || record.state === 'undone') {
        throw new Error('No undoable entry found.');
      }

      const answer = await dialog.showMessageBox(
        window,
        {
          type: 'question',
          buttons: [
            'Cancel',
            'Restore original locations'
          ],
          defaultId: 0,
          cancelId: 0,

          message:
            `Restore ${record.files.length} file locations?`,

          detail:
            record.root +
            '\nChanged files or occupied original names ' +
            'block undo. Empty folders are kept.'
        }
      );

      if (answer.response !== 1) {
        return { canceled: true };
      }

      plan = null;

      const result = await engine.undo(
        record,
        journal(),
        progress
      );

      return {
        state: result.state,
        error: result.error
      };
    });

    register('open-output', async id => {
      const record = (
        await engine.history(journal())
      ).find(item => item.id === id);

      if (!record) {
        throw new Error('History entry not found.');
      }

      const root = await fs.promises.realpath(
        record.root
      );

      if (
        root !== record.root ||
        typeof record.output !== 'string' ||
        !/^Rehearsal-[a-f0-9]{8}$/.test(record.output)
      ) {
        throw new Error('Folder location changed.');
      }

      const target = path.join(root, record.output);
      const info = await fs.promises.lstat(target);

      if (!info.isDirectory() || info.isSymbolicLink()) {
        throw new Error(
          'Output folder is missing or was replaced.'
        );
      }

      const error = await shell.openPath(target);

      if (error) throw new Error(error);
    });

    window.loadFile(
      path.join(__dirname, 'index.html')
    );
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}