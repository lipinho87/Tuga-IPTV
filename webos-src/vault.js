// Cofre da app: cifra (AES-GCM) as listas e tudo o que as acompanha. As chaves são geradas em cada TV e não são exportáveis.
(root => {
  // Ficam legíveis para o trial e a assinatura, ligados ao MAC, sobreviverem se a TV apagar as chaves.
  const OPEN_SETTINGS = ['mac', 'key', 'trialInstallAt', 'language'];

  const toBase64 = bytes => {
    let text = '';
    for (let index = 0; index < bytes.length; index += 0x8000) text += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    return btoa(text);
  };
  const fromBase64 = text => Uint8Array.from(atob(text), char => char.charCodeAt(0));

  const createKeys = async () => ({
    data: await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
    names: await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, ['sign']),
  });

  // loadKeys(): as chaves guardadas nesta TV, criadas na primeira utilização.
  function createVault(loadKeys) {
    let keysPromise;
    const keys = () => (keysPromise ||= loadKeys());

    async function seal(text) {
      const { data } = await keys();
      const iv = crypto.getRandomValues(new Uint8Array(12));
      return { iv, data: new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, data, new TextEncoder().encode(text))) };
    }

    // null se foi cifrado com chaves que já não existem; se as chaves não abrirem, falha.
    async function open({ iv, data }) {
      const { data: key } = await keys();
      try {
        return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data));
      } catch {
        return null;
      }
    }

    // Identifica um catálogo sem mostrar o endereço nem a palavra-passe da lista.
    async function nameFor(text) {
      const { names } = await keys();
      return toBase64(new Uint8Array(await crypto.subtle.sign('HMAC', names, new TextEncoder().encode(text))));
    }

    async function sealSettings(settings) {
      const shown = {};
      const hidden = {};
      for (const [name, value] of Object.entries(settings)) (OPEN_SETTINGS.includes(name) ? shown : hidden)[name] = value;
      const { iv, data } = await seal(JSON.stringify(hidden));
      return { ...shown, sealed: { iv: toBase64(iv), data: toBase64(data) } };
    }

    async function openSettings({ sealed, ...shown }) {
      if (!sealed) return shown; // guardado antes de existir o cofre
      const text = await open({ iv: fromBase64(sealed.iv), data: fromBase64(sealed.data) });
      return { ...JSON.parse(text || '{}'), ...shown };
    }

    return { seal, open, nameFor, sealSettings, openSettings };
  }

  const api = { createVault, createKeys };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TugaVault = api;
})(this);
