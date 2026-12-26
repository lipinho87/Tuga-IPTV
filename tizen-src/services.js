  // ----- Serviços da TV Samsung (substitui a mesma secção do bridge.js da LG) -----
  // O DUID identifica a TV; só muda com uma reposição de fábrica.
  const tvId = async () => webapis.productinfo.getDuid() || '';

  async function openExternal(address) {
    if (!/^https?:\/\//i.test(address)) return;
    try {
      await new Promise((resolve, reject) => {
        const view = new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/view', address);
        tizen.application.launchAppControl(view, 'org.tizen.browser', resolve, reject);
      });
    } catch {
      showMessage('Abrir no browser', `Abre este endereço no telemóvel ou no computador:\n\n${address}`);
    }
  }

