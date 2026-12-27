  // ----- Serviços da TV Hisense (substitui a mesma secção do bridge.js da LG) -----
  // Fora da TV a função não existe: license.js cria e guarda um identificador próprio.
  const tvId = async () => (typeof window.Hisense_GetDeviceID === 'function' && window.Hisense_GetDeviceID()) || '';

  // Abrir outro endereço faria a TV sair da app.
  async function openExternal(address) {
    if (!/^https?:\/\//i.test(address)) return;
    showMessage('Abrir no browser', `Abre este endereço no telemóvel ou no computador:\n\n${address}`);
  }

