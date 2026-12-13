(() => {
  const TOKEN_KEY = 'tugaiptv_session_v1';
  let token = sessionStorage.getItem(TOKEN_KEY) || '';
  let type = 'm3u';
  let playlists = [];
  let toastTimer;
  const $ = id => document.getElementById(id);

  function setSignedIn(signedIn) {
    $('login-screen').hidden = signedIn;
    $('portal').hidden = !signedIn;
  }

  function showLoginError(message) {
    $('login-status').textContent = message;
  }

  async function api(url, options = {}) {
    const headers = { 'Content-Type': 'application/json', 'Bypass-Tunnel-Reminder': 'true', ...(options.headers || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(url, { ...options, headers });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(payload.error || `Pedido falhou (${response.status}).`);
      error.status = response.status;
      throw error;
    }
    return payload;
  }

  function setPlaylists(value) {
    playlists = Array.isArray(value) ? value : [];
    render();
  }

  async function loadPlaylists() {
    const result = await api('/api/playlists');
    setPlaylists(result.playlists);
  }

  $('login-mac').addEventListener('input', event => {
    event.target.value = event.target.value.toUpperCase();
  });
  $('login-form').addEventListener('submit', async event => {
    event.preventDefault();
    showLoginError('');
    const mac = $('login-mac').value.trim().toUpperCase().replace(/-/g, ':');
    const key = $('login-key').value.trim();
    if (!/^([A-F\d]{2}:){5}[A-F\d]{2}$/.test(mac)) {
      showLoginError('Introduz o endereço MAC apresentado na app.');
      $('login-mac').focus();
      return;
    }
    if (!/^\d{6}$/.test(key)) {
      showLoginError('A chave do dispositivo tem seis dígitos.');
      $('login-key').focus();
      return;
    }
    const submit = $('login-form').querySelector('button[type="submit"]');
    submit.disabled = true;
    submit.textContent = 'A validar…';
    try {
      const result = await api('/api/auth/login', {
        method: 'POST', body: JSON.stringify({ mac, key }),
      });
      token = result.token;
      sessionStorage.setItem(TOKEN_KEY, token);
      setPlaylists(result.playlists);
      $('login-status').textContent = '';
      setSignedIn(true);
    } catch (error) {
      showLoginError(error.message.includes('Failed to fetch')
        ? 'Não foi possível contactar o serviço. Confirma que está ligado.' : error.message);
    } finally {
      submit.disabled = false;
      submit.textContent = 'Entrar';
    }
  });

  $('logout').addEventListener('click', async () => {
    try { await api('/api/auth/session', { method: 'DELETE' }); } catch { /* local sign-out still works */ }
    token = '';
    sessionStorage.removeItem(TOKEN_KEY);
    $('login-form').reset();
    showLoginError('');
    setSignedIn(false);
  });

  $('show-key').addEventListener('click', () => {
    const input = $('login-key');
    const visible = input.type === 'password';
    input.type = visible ? 'text' : 'password';
    $('show-key').textContent = visible ? 'Ocultar' : 'Mostrar';
  });
  $('show-pass').addEventListener('click', () => {
    const input = $('password');
    const visible = input.type === 'password';
    input.type = visible ? 'text' : 'password';
    $('show-pass').textContent = visible ? 'Ocultar' : 'Mostrar';
  });

  document.querySelectorAll('.tab').forEach(button => button.addEventListener('click', () => {
    type = button.dataset.type;
    document.querySelectorAll('.tab').forEach(tab => {
      const selected = tab === button;
      tab.classList.toggle('active', selected);
      tab.setAttribute('aria-selected', String(selected));
    });
    $('m3u-fields').hidden = type !== 'm3u';
    $('xtream-fields').hidden = type !== 'xtream';
    message('');
  }));

  $('playlist-form').addEventListener('submit', async event => {
    event.preventDefault();
    message('');
    const item = { name: $('name').value.trim(), type };
    if (!item.name) { $('name').focus(); message('Escreve um nome para a lista.', true); return; }
    if (type === 'm3u') {
      item.url = $('url').value.trim();
      if (!/^https?:\/\//i.test(item.url)) {
        $('url').focus(); message('Introduz uma URL M3U iniciada por http:// ou https://.', true); return;
      }
    } else {
      item.server = $('server').value.trim().replace(/\/+$/, '');
      item.username = $('username').value.trim();
      item.password = $('password').value;
      if (!/^https?:\/\//i.test(item.server)) {
        $('server').focus(); message('O servidor deve começar por http:// ou https://.', true); return;
      }
      if (!item.username) { $('username').focus(); message('Introduz o utilizador.', true); return; }
      if (!item.password) { $('password').focus(); message('Introduz a palavra-passe.', true); return; }
    }
    const submit = $('playlist-form').querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      const result = await api('/api/playlists', {
        method: 'POST', body: JSON.stringify(item),
      });
      $('playlist-form').reset();
      document.querySelector('[data-type="m3u"]').click();
      setPlaylists(result.playlists);
      message('Lista guardada no serviço TugaIPTV.');
    } catch (error) {
      message(error.message, true);
      if (error.status === 401) signOutLocally();
    } finally {
      submit.disabled = false;
    }
  });

  $('items').addEventListener('click', async event => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const item = playlists.find(entry => entry.id === button.dataset.id);
    if (!item) return;
    try {
      let result;
      if (button.dataset.action === 'delete') {
        result = await api(`/api/playlists/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
        showToast(`“${item.name}” removida.`);
      } else {
        result = await api(`/api/playlists/${encodeURIComponent(item.id)}/active`, { method: 'PUT' });
        showToast(`“${item.name}” está ativa.`);
      }
      setPlaylists(result.playlists);
    } catch (error) {
      if (error.status === 401) signOutLocally();
      else showToast(error.message);
    }
  });

  function signOutLocally() {
    token = '';
    sessionStorage.removeItem(TOKEN_KEY);
    setSignedIn(false);
    showLoginError('A sessão expirou. Inicia sessão novamente.');
  }

  function message(text, error = false) {
    const status = $('status');
    status.textContent = text;
    status.classList.toggle('error', error);
  }

  function render() {
    const items = $('items');
    $('count').textContent = playlists.length;
    $('list-count').textContent = `${playlists.length} ${playlists.length === 1 ? 'lista' : 'listas'}`;
    items.replaceChildren();
    if (!playlists.length) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = 'Ainda não guardaste nenhuma lista. Usa o formulário para começar.';
      items.append(empty);
      return;
    }
    for (const item of playlists) {
      const row = document.createElement('div');
      row.className = `playlist${item.active ? ' active' : ''}`;
      const icon = document.createElement('div');
      icon.className = 'list-icon';
      icon.textContent = item.type === 'xtream' ? '✦' : '▤';
      const meta = document.createElement('div');
      meta.className = 'list-meta';
      const name = document.createElement('strong');
      name.textContent = item.name;
      const typeLine = document.createElement('small');
      typeLine.textContent = `${item.type === 'xtream' ? 'Xtream Codes' : 'URL M3U'}${item.active ? ' · Ativa' : ''}`;
      if (item.active) typeLine.className = 'badge';
      meta.append(name, typeLine);
      const actions = document.createElement('div');
      actions.className = 'actions';
      if (!item.active) actions.append(actionButton('activate', '✓', `Ativar ${item.name}`, item.id));
      actions.append(actionButton('delete', '×', `Remover ${item.name}`, item.id));
      row.append(icon, meta, actions);
      items.append(row);
    }
  }

  function actionButton(action, text, label, id) {
    const button = document.createElement('button');
    button.className = `icon-btn${action === 'delete' ? ' delete' : ''}`;
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.title = action === 'delete' ? 'Remover' : 'Ativar';
    button.dataset.action = action;
    button.dataset.id = id;
    button.textContent = text;
    return button;
  }

  function showToast(text) {
    const element = $('toast');
    element.textContent = text;
    element.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => element.classList.remove('show'), 2300);
  }

  render();
  if (token) {
    api('/api/playlists').then(result => {
      setPlaylists(result.playlists);
      setSignedIn(true);
    }).catch(() => signOutLocally());
  } else {
    setSignedIn(false);
  }
})();
