(() => {
  const $ = id => document.getElementById(id);
  const TOKEN_KEY = 'tugaiptv_admin_token';
  let token = sessionStorage.getItem(TOKEN_KEY) || '';

  async function api(path, options = {}) {
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(`/api/admin${path}`, { ...options, headers });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401) signOut();
      throw new Error(data.error || `Pedido falhou (${response.status}).`);
    }
    return data;
  }

  function showDashboard(signedIn) {
    $('login-panel').hidden = signedIn;
    $('dashboard').hidden = !signedIn;
    if (signedIn) refresh();
  }

  function signOut() {
    token = '';
    sessionStorage.removeItem(TOKEN_KEY);
    showDashboard(false);
  }

  async function refresh() {
    $('dashboard-error').textContent = '';
    try {
      const [activationData, licenseData, deviceData] = await Promise.all([api('/activations'), api('/licenses'), api('/devices')]);
      renderActivations(activationData.activations || []);
      renderLicenses(licenseData.licenses || []);
      renderDevices(deviceData.devices || []);
    } catch (error) { $('dashboard-error').textContent = error.message; }
  }

  async function setActivation(mac, active) {
    const status = $('activate-status');
    status.className = ''; status.textContent = '';
    try {
      const result = await api('/activations', { method: 'PUT', body: JSON.stringify({ mac, active }) });
      status.className = 'success';
      status.textContent = `${result.mac} ${active ? 'ficou ativado. Basta voltar a abrir a aplicação nesse aparelho.' : 'foi desativado.'}`;
      if (active) $('activate-form').reset();
      await refresh();
    } catch (error) { status.className = 'error'; status.textContent = error.message; }
  }

  function renderActivations(items) {
    const body = $('activations'); body.replaceChildren();
    for (const item of items) {
      const row = document.createElement('tr');
      row.innerHTML = `<td><code>${escapeHtml(item.mac)}</code></td><td>${date(item.paid_at)}</td>`;
      const actions = document.createElement('td'); actions.className = 'actions';
      const remove = button('Desativar', 'danger');
      remove.onclick = () => setActivation(item.mac, false);
      actions.append(remove); row.append(actions); body.append(row);
    }
  }

  function renderLicenses(items) {
    const body = $('licenses'); body.replaceChildren();
    for (const license of items) {
      const row = document.createElement('tr');
      row.innerHTML = `<td><code>${escapeHtml(license.id)}</code></td><td>${escapeHtml(license.status)}</td><td>${date(license.expires_at)}</td><td><code>${escapeHtml(license.device_id || '—')}</code></td>`;
      const actions = document.createElement('td'); actions.className = 'actions';
      const transfer = button('Transferir', 'secondary');
      transfer.onclick = async () => {
        const deviceId = prompt('UUID completo do novo dispositivo:');
        if (!deviceId) return;
        try { await api(`/licenses/${license.id}/transfer`, { method: 'POST', body: JSON.stringify({ device_id: deviceId.trim() }) }); await refresh(); }
        catch (error) { alert(error.message); }
      };
      const status = button(license.status === 'revoked' ? 'Reativar' : 'Revogar', license.status === 'revoked' ? 'secondary' : 'danger');
      status.onclick = async () => {
        const next = license.status === 'revoked' ? 'active' : 'revoked';
        try { await api(`/licenses/${license.id}/status`, { method: 'PUT', body: JSON.stringify({ status: next }) }); await refresh(); }
        catch (error) { alert(error.message); }
      };
      actions.append(transfer, status); row.append(actions); body.append(row);
    }
  }

  function renderDevices(items) {
    const body = $('devices'); body.replaceChildren();
    for (const device of items) {
      const row = document.createElement('tr');
      row.innerHTML = `<td style="white-space:nowrap"><code>${escapeHtml(device.mac || '—')}</code></td><td><code>${escapeHtml(device.device_id)}</code></td><td>${escapeHtml(device.status)}</td><td>${date(device.last_seen)}</td><td>${device.paid_at ? 'Ativado para sempre' : escapeHtml(device.license_status || 'Trial / sem licença')}</td>`;
      const actions = document.createElement('td'); actions.className = 'actions';
      const change = button(device.status === 'blocked' ? 'Ativar' : 'Desativar', device.status === 'blocked' ? 'secondary' : 'danger');
      change.onclick = async () => {
        const next = device.status === 'blocked' ? 'active' : 'blocked';
        try { await api(`/devices/${encodeURIComponent(device.device_id)}/status`, { method: 'PUT', body: JSON.stringify({ status: next }) }); await refresh(); }
        catch (error) { alert(error.message); }
      };
      if (device.mac && !device.paid_at) {
        const activate = button('Ativar sem pagamento', 'secondary');
        activate.onclick = () => setActivation(device.mac, true);
        actions.append(activate);
      }
      actions.append(change); row.append(actions); body.append(row);
    }
  }

  function button(text, cls) { const result = document.createElement('button'); result.textContent = text; result.className = cls; return result; }
  function date(value) { return value ? new Date(Number(value)).toLocaleString('pt-PT') : 'Sem validade'; }
  function escapeHtml(value) { return String(value).replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[char]); }

  $('login-form').addEventListener('submit', async event => {
    event.preventDefault(); $('login-error').textContent = '';
    try {
      const result = await fetch('/api/admin/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: $('admin-password').value }),
      }).then(async response => { const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Falha no acesso.'); return data; });
      token = result.token; sessionStorage.setItem(TOKEN_KEY, token); showDashboard(true);
    } catch (error) { $('login-error').textContent = error.message; }
  });

  $('create-form').addEventListener('submit', async event => {
    event.preventDefault(); $('create-error').textContent = ''; $('created-codes').hidden = true;
    const expires = $('license-expiry').value ? new Date($('license-expiry').value).toISOString() : null;
    try {
      const result = await api('/licenses', { method: 'POST', body: JSON.stringify({ count: Number($('license-count').value), expires_at: expires }) });
      $('created-codes').textContent = result.licenses.map(item => item.activation_code).join('\n');
      $('created-codes').hidden = false; await refresh();
    } catch (error) { $('create-error').textContent = error.message; }
  });
  $('activate-form').addEventListener('submit', event => { event.preventDefault(); setActivation($('activate-mac').value, true); });
  $('reload').onclick = refresh;
  $('logout').onclick = signOut;
  showDashboard(Boolean(token));
})();
