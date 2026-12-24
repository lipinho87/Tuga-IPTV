// Atualizações e notificações: réplica do MainActivity do Android.
const NOTIFICATION_LIMIT = 30;
let checkingUpdates = false;

function updateDialog(title, message, buttons, progress = false) {
  document.querySelector('.update-dialog')?.remove();
  const modal = document.createElement('div');
  modal.className = 'modal-backdrop update-dialog';
  modal.innerHTML = `<div class="modal"><h2>${esc(title)}</h2><p class="modal-text">${esc(message)}</p>${progress ? '<div class="loading-bar"><i></i></div>' : ''}
    <div class="modal-actions">${buttons.map(([label], index) => `<button class="${index === buttons.length - 1 ? 'primary' : 'secondary'}">${esc(label)}</button>`).join('')}</div></div>`;
  modal.querySelectorAll('button').forEach((button, index) => {
    button.onclick = () => { modal.remove(); buttons[index][1]?.(); };
  });
  (document.fullscreenElement || document.body).append(modal);
  modal.querySelector('.primary')?.focus();
  return modal;
}

const updateMessage = message => updateDialog('Atualizações', message, [['OK']]);

async function checkForUpdates(manual) {
  if (checkingUpdates) return;
  checkingUpdates = true;
  const progress = manual && updateDialog('Atualizações', 'A verificar atualizações…', []);
  const { update, error } = await window.tuga.checkUpdate();
  checkingUpdates = false;
  if (progress) progress.remove();
  if (error) { if (manual) updateMessage(error); return; }
  if (!update) { if (manual) updateMessage(`Já tens a versão ${await window.tuga.version()}.`); return; }
  if (state.settings.lastNotifiedVersion !== update.version) {
    state.settings.lastNotifiedVersion = update.version;
    await addNotification('Nova versão disponível: ' + update.version, update.title, true);
  }
  const notes = update.notes.length > 1800 ? `${update.notes.slice(0, 1800)}…` : update.notes || 'Melhorias e correções.';
  updateDialog('Nova versão disponível', `Versão ${update.version}\n\n${update.title}\n\n${notes}`,
    [['Mais tarde'], ['Transferir e instalar', () => downloadUpdate(update)]]);
}

async function downloadUpdate(update) {
  const modal = updateDialog('Atualizações', `A descarregar a versão ${update.version}…`, [], true);
  const bar = modal.querySelector('.loading-bar i');
  window.tuga.onUpdateProgress(({ received, total }) => { if (total) bar.style.width = `${received / total * 100}%`; });
  state.settings.pendingUpdate = update.version;
  await saveSettings();
  const { error } = await window.tuga.installUpdate();
  if (!error) return; // a aplicação fecha e o instalador volta a abri-la
  delete state.settings.pendingUpdate;
  await saveSettings();
  modal.remove();
  updateMessage(error);
}

async function confirmCompletedUpdate() {
  const version = await window.tuga.version();
  if (!state.settings.pendingUpdate) return;
  const completed = state.settings.pendingUpdate === version;
  delete state.settings.pendingUpdate;
  if (!completed) { await saveSettings(); return; }
  await addNotification('Instalação completa', `Versão ${version}`, false);
  showToast('Instalação completa');
}

function addNotification(title, message, hasUpdate) {
  state.settings.notifications = [{ title, message, hasUpdate }, ...(state.settings.notifications || [])].slice(0, NOTIFICATION_LIMIT);
  return saveSettings();
}

function showNotifications() {
  const items = state.settings.notifications || [];
  if (!items.length) { showMessage('Notificações', 'Sem notificações.'); return; }
  const modal = playerDialog('Notificações', items.map(item => ({
    label: item.title, detail: item.message, action: () => { if (item.hasUpdate) checkForUpdates(true); },
  })));
  const clear = document.createElement('button');
  clear.className = 'secondary';
  clear.textContent = 'Limpar notificações';
  clear.onclick = () => {
    delete state.settings.notifications;
    delete state.settings.lastNotifiedVersion;
    saveSettings();
    modal.remove();
  };
  modal.querySelector('.modal-actions').prepend(clear);
}
