const api = window.rehearsal;
const el = id => document.getElementById(id);

let folder = null;
let preview = null;
let busy = false;
let ready = false;

const selected = new Set();

function message(text, error = false) {
  el('message').textContent = text;
  el('message').classList.toggle('error', error);
}

function controls() {
  document
    .querySelectorAll('button,input,textarea')
    .forEach(element => {
      element.disabled = busy;
    });

  el('plan').disabled =
    busy ||
    !ready ||
    !folder ||
    !el('prompt').value.trim();

  el('apply').disabled =
    busy ||
    !preview ||
    !selected.size;

  el('count').textContent =
    selected.size + ' selected';

  el('all').checked =
    !!preview &&
    selected.size === preview.files.length;

  el('all').indeterminate =
    !!preview &&
    selected.size > 0 &&
    selected.size < preview.files.length;
}

function clearPreview() {
  preview = null;
  selected.clear();
  el('preview').hidden = true;
  controls();
}

function report(entries = []) {
  el('skipSection').hidden = !entries.length;

  el('skipCount').textContent =
    entries.length + ' skipped entries';

  el('skipList').replaceChildren();

  for (const entry of entries) {
    const item = document.createElement('li');

    item.textContent =
      entry.name + ' — ' + entry.reason;

    el('skipList').append(item);
  }
}

async function run(text, job) {
  if (busy) return;

  busy = true;
  controls();
  message(text);
  el('work').hidden = true;

  try {
    await job();
  } catch (error) {
    message(
      error.message.replace(
        /^Error invoking remote method '[^']+': Error: /,
        ''
      ),
      true
    );
  } finally {
    busy = false;
    controls();
    el('work').hidden = true;
  }
}

api.onProgress(progress => {
  el('work').hidden = false;

  el('progressText').textContent =
    progress.phase +
    (
      progress.total
        ? ` · ${progress.current} of ${progress.total}`
        : ''
    ) +
    (
      progress.name
        ? ' · ' + progress.name
        : ''
    );

  if (progress.total) {
    el('progress').max = progress.total;
    el('progress').value = progress.current;
  } else {
    el('progress').removeAttribute('value');
  }
});

async function checkAI() {
  const result = await api.health();

  ready = result.ready;

  el('health').textContent = result.message;
  el('health').classList.toggle('error', !ready);
}

function renderPreview(plan) {
  preview = plan;
  selected.clear();

  el('preview').hidden = false;
  el('explanation').textContent = plan.explanation;

  el('output').textContent =
    plan.root + ' / ' + plan.output;

  el('moves').replaceChildren();

  for (const file of plan.files) {
    selected.add(file.index);

    const row = document.createElement('tr');
    const cell = document.createElement('td');
    const input = document.createElement('input');

    input.type = 'checkbox';
    input.checked = true;
    input.dataset.index = file.index;

    input.setAttribute(
      'aria-label',
      'Move ' + file.name
    );

    input.onchange = () => {
      if (input.checked) {
        selected.add(file.index);
      } else {
        selected.delete(file.index);
      }

      controls();
    };

    cell.append(input);
    row.append(cell);

    const values = [
      file.name,
      file.destination,
      (file.size / 1024 ** 2).toFixed(2) + ' MB'
    ];

    for (const value of values) {
      const dataCell = document.createElement('td');
      dataCell.textContent = value;
      row.append(dataCell);
    }

    el('moves').append(row);
  }
}

async function refreshHistory() {
  const records = await api.history();

  el('history').replaceChildren();

  if (!records.length) {
    const paragraph = document.createElement('p');
    paragraph.textContent = 'No operations yet.';
    el('history').append(paragraph);
  }

  for (const record of records) {
    const row = document.createElement('div');
    row.className = 'history-entry';

    const title = document.createElement('strong');
    const details = document.createElement('p');
    const actions = document.createElement('div');

    actions.className = 'actions';

    title.textContent =
      `${record.count} files · ${record.state} · ` +
      new Date(record.created).toLocaleString();

    details.textContent =
      record.root +
      (record.error ? ' — ' + record.error : '');

    row.append(title, details, actions);

    const open = document.createElement('button');

    open.className = 'secondary';
    open.textContent = 'Open output folder';

    open.onclick = () => {
      run('Opening output folder…', async () => {
        await api.openOutput(record.id);
        message('Output folder opened.');
      });
    };

    actions.append(open);

    if (record.state !== 'undone') {
      const undo = document.createElement('button');

      undo.className = 'secondary';
      undo.textContent = 'Undo / recover';

      undo.onclick = () => {
        run('Checking undo…', async () => {
          const result = await api.undo(record.id);

          if (result.canceled) {
            message('Undo canceled.');
            return;
          }

          clearPreview();
          await refreshHistory();

          message(
            result.state === 'undone'
              ? 'Original locations restored. Empty output folders were kept.'
              : 'Recovery needs review: ' + result.error,
            result.state !== 'undone'
          );
        });
      };

      actions.append(undo);
    }

    el('history').append(row);
  }
}

el('all').onchange = () => {
  if (!preview) return;

  selected.clear();

  const checked = el('all').checked;

  for (const file of preview.files) {
    if (checked) selected.add(file.index);
  }

  el('moves')
    .querySelectorAll('input')
    .forEach(input => {
      input.checked = checked;
    });

  controls();
};

el('choose').onclick = () => {
  run('Choosing folder…', async () => {
    const value = await api.choose();

    if (value) {
      folder = value;
      el('folder').textContent = value;

      clearPreview();
      report();
    }

    message(
      value
        ? 'Folder selected. Describe the organization you want.'
        : 'Selection canceled.'
    );
  });
};

el('prompt').oninput = clearPreview;
el('cpu').onchange = clearPreview;

document
  .querySelectorAll('[data-prompt]')
  .forEach(button => {
    button.onclick = () => {
      el('prompt').value = button.dataset.prompt;
      clearPreview();
    };
  });

el('check').onclick = () => {
  run('Checking local Ollama…', async () => {
    await checkAI();

    message(
      ready
        ? 'AI is available. You can generate a preview.'
        : 'Follow the instructions in Local AI.',
      !ready
    );
  });
};

el('plan').onclick = () => {
  run('Preparing preview…', async () => {
    clearPreview();
    report();

    const result = await api.plan({
      prompt: el('prompt').value,
      cpu: el('cpu').checked
    });

    report(result.skippedEntries);

    if (result.empty) {
      message(
        'No eligible files. Review the skipped-entry report.',
        true
      );

      return;
    }

    if (result.error) {
      message(result.error, true);
      return;
    }

    renderPreview(result);

    message(
      'Preview ready. Uncheck any files you want to keep in place.'
    );
  });
};

el('apply').onclick = () => {
  run('Waiting for approval…', async () => {
    try {
      const result = await api.apply({
        id: preview.id,
        indexes: [...selected]
      });

      if (result.canceled) {
        message('Canceled. Files are unchanged.');
        return;
      }

      clearPreview();
      await refreshHistory();

      message(
        result.state === 'complete'
          ? 'Selected moves completed. Open the output below or undo them.'
          : 'Some moves may have completed. Use Undo / recover. ' +
            result.error,
        result.state !== 'complete'
      );
    } catch (error) {
      clearPreview();
      await refreshHistory();
      throw error;
    }
  });
};

el('refresh').onclick = () => {
  run('Loading history…', async () => {
    await refreshHistory();
    message('History refreshed.');
  });
};

run('Opening workspace…', async () => {
  await refreshHistory();
  await checkAI();
  message('Choose a folder to begin.');
});