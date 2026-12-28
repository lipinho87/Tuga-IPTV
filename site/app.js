(() => {
  const TOKEN_KEY = 'tugaiptv_session_v1';
  let token = sessionStorage.getItem(TOKEN_KEY) || '';
  let type = 'm3u';
  let playlists = [];
  let access = null;
  let paymentsOn = false;
  let toastTimer;
  let loginMode = 'activate';
  let editingPlaylistId = null;
  let currentPage = 'playlists';
  const $ = id => document.getElementById(id);

  function setSignedIn(signedIn) {
    $('login-screen').hidden = signedIn;
    $('activation-panel').hidden = !signedIn;
    $('portal').hidden = !signedIn;
    $('logout').hidden = !signedIn;
    $('top-status').textContent = signedIn ? 'Dispositivo ligado' : 'Portal oficial';
    if (!signedIn) {
      const slot = currentPage === 'activation' ? $('activation-login-slot') : $('playlist-login-slot');
      slot.appendChild($('login-screen'));
      setLoginMode(currentPage === 'activation' ? 'activate' : 'signin');
    }
  }

  function setPage(name) {
    currentPage = name;
    document.querySelectorAll('.site-page').forEach(page => {
      const active = page.id === `page-${name}`;
      page.hidden = !active;
      page.classList.toggle('active', active);
    });
    document.querySelectorAll('.nav-tab').forEach(tab => {
      const active = tab.dataset.page === name;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', String(active));
    });
    if (!token) {
      const slot = name === 'activation' ? $('activation-login-slot') : $('playlist-login-slot');
      slot.appendChild($('login-screen'));
      setLoginMode(name === 'activation' ? 'activate' : 'signin');
    }
    history.replaceState(null, '', `#${name}`);
    if (name === 'app') loadAppRelease();
  }

  function showLoginError(message) {
    $('login-status').textContent = message;
  }

  function setLoginMode(mode) {
    loginMode = mode;
    const activating = mode === 'activate';
    $('login-title').textContent = activating ? 'Ativar aplicação' : 'Entrar para gerir playlists';
    $('login-description').textContent = activating
      ? 'Introduz o MAC e o código do dispositivo para consultar o trial e ativar a aplicação quando terminar.'
      : 'Introduz o MAC e o código do dispositivo para entrares e adicionares as tuas playlists.';
    $('login-note').textContent = activating
      ? 'A ativação paga só é necessária para continuar a usar a aplicação depois do trial. Não é necessária para gerir playlists.'
      : 'Este acesso serve apenas para gerir playlists. Não ativa a aplicação nem inicia qualquer pagamento.';
    $('login-submit').textContent = activating ? 'Consultar ativação' : 'Entrar';
    showLoginError('');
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

  function setAccess(value) {
    access = value || null;
    const card = $('billing-card');
    if (!card || !access) return;
    card.classList.add('show');
    card.classList.toggle('billing-expired', !access.allowed);
    const title = $('billing-title');
    const copy = $('billing-copy');
    const action = $('billing-action');
    // Sem as chaves do PayPal no servidor, ainda não se pode pagar.
    if (value.payments !== undefined) paymentsOn = value.payments;
    action.hidden = access.status === 'subscribed' || !paymentsOn;
    $('billing-terms').hidden = action.hidden;
    if (action.hidden) $('mbway-form').hidden = true;
    $('billing-consent-row').hidden = action.hidden;
    if (access.mbway !== undefined) $('pay-mbway').hidden = !access.mbway;
    if (access.status === 'subscribed') {
      title.textContent = 'Aplicação ativada';
      copy.textContent = 'Este dispositivo está pago e não há mais cobranças. Volta a abrir a aplicação.';
    } else if (access.allowed) {
      title.textContent = `Período de teste gratuito · ${access.days_remaining} dias restantes`;
      copy.textContent = paymentsOn
        ? 'Depois do trial, a aplicação custa 4,99 €, uma só vez. Podes pagar já ou esperar pelo fim do teste.'
        : 'Depois do trial, a aplicação custa 4,99 €, uma só vez. O pagamento ainda não está disponível.';
    } else {
      title.textContent = 'O período de teste terminou';
      copy.textContent = paymentsOn
        ? 'O trial terminou. A gestão das listas continua disponível; para usar a aplicação, paga 4,99 € uma só vez.'
        : 'O pagamento ainda não está disponível. Para ativar a aplicação, escreve para tugaiptv.app@gmail.com.';
    }
    render();
  }

  async function loadAccess() {
    setAccess(await api('/api/app/access'));
  }

  function setPaymentBusy(busy) {
    for (const id of ['pay-paypal', 'pay-mbway', 'mbway-send']) $(id).disabled = busy;
  }

  async function startPayment(details) {
    $('billing-error').textContent = '';
    if (!$('billing-consent').checked) {
      $('billing-error').textContent = 'Para pagar, assinala primeiro a caixa da ativação imediata.';
      return;
    }
    setPaymentBusy(true);
    try {
      const result = await api('/api/billing/checkout', { method: 'POST', body: JSON.stringify({ ...details, consent: true }) });
      if (details.method === 'mbway') {
        await confirmPayment(result.order_id, true);
        setPaymentBusy(false);
      } else {
        if (!result.url) throw new Error('O serviço de pagamentos não devolveu um endereço válido.');
        window.location.assign(result.url);
      }
    } catch (error) {
      $('billing-error').textContent = error.message;
      setPaymentBusy(false);
    }
  }

  // Enquanto o pagamento não se confirma, não mostra os botões para pagar outra vez.
  async function confirmPayment(orderId, mbway) {
    $('billing-action').hidden = true;
    $('billing-consent-row').hidden = true;
    $('mbway-form').hidden = true;
    $('billing-title').textContent = mbway ? 'Aprova o pagamento na app MB WAY' : 'A confirmar o pagamento…';
    $('billing-copy').textContent = mbway
      ? 'Enviámos um pedido de 4,99 € para o teu telemóvel. Deixa esta página aberta.'
      : 'Demora normalmente alguns segundos.';
    // Um pedido MB WAY fica à espera do cliente durante alguns minutos.
    for (let attempt = 0; attempt < (mbway ? 50 : 6); attempt += 1) {
      if (attempt || mbway) await new Promise(resolve => setTimeout(resolve, 6000));
      if (!token) return;
      const latest = await api('/api/billing/confirm', { method: 'POST', body: JSON.stringify({ order_id: orderId }) })
        .catch(() => null);
      if (latest?.status === 'subscribed') {
        setAccess(latest);
        return;
      }
    }
    $('billing-title').textContent = 'Pagamento por confirmar';
    $('billing-copy').textContent = 'Ainda não recebemos a confirmação. Se aprovaste o pagamento, não pagues outra vez: volta a abrir esta página daqui a uns minutos ou contacta-nos. Se não o aprovaste, podes tentar de novo.';
    $('billing-action').hidden = false;
    $('billing-consent-row').hidden = false;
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
    const submit = $('login-submit');
    submit.disabled = true;
    submit.textContent = 'A validar…';
    try {
      const result = await api('/api/auth/login', {
        method: 'POST', body: JSON.stringify({ mac, key }),
      });
      token = result.token;
      sessionStorage.setItem(TOKEN_KEY, token);
      await loadAccess();
      setPlaylists(result.playlists);
      $('login-status').textContent = '';
      setSignedIn(true);
      setPage(loginMode === 'activate' ? 'activation' : 'playlists');
    } catch (error) {
      showLoginError(error.message.includes('Failed to fetch')
        ? 'Não foi possível contactar o serviço. Confirma que está ligado.' : error.message);
    } finally {
      submit.disabled = false;
      submit.textContent = loginMode === 'activate' ? 'Consultar ativação' : 'Entrar';
    }
  });

  document.querySelectorAll('.nav-tab').forEach(tab => {
    tab.addEventListener('click', () => setPage(tab.dataset.page));
  });
  async function loadAppRelease() {
    try {
      const release = await api('/api/app/latest');
      if (!release.version || !release.download_url) throw new Error('Informação da versão incompleta.');
      $('app-version').textContent = release.version;
      $('download-apk').href = release.download_url;
      $('app-date').textContent = release.published_at
        ? new Date(release.published_at).toLocaleDateString('pt-PT') : '';
      $('app-release-notes').textContent = release.notes || 'Melhorias e correções de estabilidade.';
      $('download-help').textContent = '';
    } catch (error) {
      $('download-help').textContent = 'A mostrar a última versão publicada. ' + error.message;
    }
  }

  async function loadWindowsRelease() {
    try {
      const release = await api('/api/app/windows');
      $('windows-version').textContent = release.version;
      $('download-windows').href = release.download_url;
      $('windows-date').textContent = new Date(release.published_at).toLocaleDateString('pt-PT');
    } catch { /* fica a ligação indicada na página */ }
  }

  $('logout').addEventListener('click', async () => {
    try { await api('/api/auth/session', { method: 'DELETE' }); } catch { /* local sign-out still works */ }
    token = '';
    sessionStorage.removeItem(TOKEN_KEY);
    $('login-form').reset();
    showLoginError('');
    access = null;
    setSignedIn(false);
  });

  $('pay-paypal').addEventListener('click', () => startPayment({ method: 'paypal' }));
  $('pay-mbway').addEventListener('click', () => {
    $('mbway-form').hidden = !$('mbway-form').hidden;
    if (!$('mbway-form').hidden) $('mbway-name').focus();
  });
  $('mbway-form').addEventListener('submit', event => {
    event.preventDefault();
    startPayment({ method: 'mbway', name: $('mbway-name').value, phone: $('mbway-phone').value });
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
      const editing = Boolean(editingPlaylistId);
      const route = editing ? `/api/playlists/${encodeURIComponent(editingPlaylistId)}` : '/api/playlists';
      const result = await api(route, {
        method: editing ? 'PUT' : 'POST', body: JSON.stringify(item),
      });
      resetPlaylistEditor();
      setPlaylists(result.playlists);
      message(editing ? 'Alterações guardadas no serviço TugaIPTV.' : 'Lista guardada no serviço TugaIPTV.');
    } catch (error) {
      message(error.message, true);
      if (error.status === 401) signOutLocally();
    } finally {
      submit.disabled = false;
    }
  });

  $('cancel-edit').addEventListener('click', resetPlaylistEditor);

  $('items').addEventListener('click', async event => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const item = playlists.find(entry => entry.id === button.dataset.id);
    if (!item) return;
    if (button.dataset.action === 'edit') {
      beginPlaylistEdit(item);
      return;
    }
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
      actions.append(actionButton('edit', '✎', `Editar ${item.name}`, item.id));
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
    button.title = action === 'delete' ? 'Remover' : action === 'edit' ? 'Editar' : 'Ativar';
    button.dataset.action = action;
    button.dataset.id = id;
    button.textContent = text;
    return button;
  }

  function beginPlaylistEdit(item) {
    editingPlaylistId = item.id;
    $('name').value = item.name || '';
    document.querySelector(`[data-type="${item.type === 'xtream' ? 'xtream' : 'm3u'}"]`).click();
    $('url').value = item.url || '';
    $('server').value = item.server || '';
    $('username').value = item.username || '';
    $('password').value = item.password || '';
    $('playlist-form-title').textContent = 'Editar lista';
    $('playlist-form-description').textContent = 'Atualiza o nome, o endereço ou as credenciais desta lista.';
    $('playlist-submit').textContent = 'Guardar alterações';
    $('cancel-edit').hidden = false;
    message(`A editar “${item.name}”.`);
    $('playlist-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('name').focus();
  }

  function resetPlaylistEditor() {
    editingPlaylistId = null;
    $('playlist-form').reset();
    document.querySelector('[data-type="m3u"]').click();
    $('playlist-form-title').textContent = 'Adicionar lista';
    $('playlist-form-description').textContent = 'Escolhe o formato e preenche os dados do teu fornecedor.';
    $('playlist-submit').textContent = 'Guardar lista';
    $('cancel-edit').hidden = true;
    message('');
  }

  function showToast(text) {
    const element = $('toast');
    element.textContent = text;
    element.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => element.classList.remove('show'), 2300);
  }

  render();
  // O PayPal devolve o cliente a /?billing=success&token=<encomenda> ou /?billing=cancelled.
  const returned = new URLSearchParams(location.search);
  const billingResult = returned.get('billing');
  const billingOrder = returned.get('token');
  if (billingResult) {
    history.replaceState(null, '', '/#activation');
    if (billingResult === 'cancelled') showToast('Pagamento cancelado. Nada foi cobrado.');
  }
  const requestedPage = location.hash.slice(1);
  setPage(['playlists', 'activation', 'app'].includes(requestedPage) ? requestedPage : 'playlists');
  loadAppRelease();
  loadWindowsRelease();
  if (token) {
    Promise.all([api('/api/playlists'), api('/api/app/access')]).then(([result, currentAccess]) => {
      setAccess(currentAccess);
      setPlaylists(result.playlists);
      setSignedIn(true);
      if (billingResult === 'success' && billingOrder && currentAccess.status !== 'subscribed') confirmPayment(billingOrder, false);
    }).catch(() => signOutLocally());
  } else {
    setSignedIn(false);
    if (billingResult === 'success') showToast('Volta a abrir a aplicação para confirmar o pagamento.');
  }
})();
