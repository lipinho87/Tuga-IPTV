// O que distingue a TV Hisense das outras: a app VIDAA é uma página web normal, sujeita às regras do browser.
// Os servidores de listas quase nunca autorizam outros sites (CORS), por isso esses pedidos passam pelo /relay.
(root => {
  const PORTAL = 'https://tugaiptv-portal.tugaiptv.workers.dev';
  const LOCAL = /^(localhost|\d+\.\d+\.\d+\.\d+)$/;

  function createHost({ location, fetch, licence = () => '' }) {
    const simulator = /[?&]simulador\b/.test(location.search);
    // A página é HTTP para a TV poder abrir canais HTTP; os pedidos com dados da conta seguem cifrados.
    const relayUrl = `${location.protocol === 'http:' && !LOCAL.test(location.hostname) ? `https://${location.hostname}` : location.origin}/relay`;
    const blocked = new Set(); // servidores que já recusaram um pedido direto

    async function relay(address, { method = 'GET', headers = {}, body, signal, limit } = {}) {
      const response = await fetch(relayUrl, {
        method: 'POST', signal,
        headers: { 'Content-Type': 'application/json', 'X-Tuga-License': licence() },
        body: JSON.stringify({ url: address, method, headers, body, limit }),
      });
      const problem = response.headers.get('X-Tuga-Relay-Error');
      if (problem) throw new Error(decodeURIComponent(problem));
      return response;
    }

    async function tvFetch(address, options = {}) {
      const { limit, ...direct } = options;
      const { origin, protocol } = new URL(address);
      const mixed = location.protocol === 'https:' && protocol === 'http:';
      // Um POST não pode ser tentado duas vezes: o servidor pode tê-lo recebido mesmo sem autorizar a resposta.
      const read = !options.method || options.method === 'GET';
      if (read && origin !== PORTAL && !mixed && !blocked.has(origin)) {
        try {
          return await fetch(address, direct);
        } catch (error) {
          if (options.signal && options.signal.aborted) throw error;
          blocked.add(origin);
        }
      }
      return relay(address, options);
    }

    // No simulador, o /relay faz o papel do leitor da TV, que não está sujeito às regras do browser.
    const media = address => (simulator ? `${location.origin}/relay?url=${encodeURIComponent(address)}` : address);

    function hlsConfig(config, Loader) {
      if (!simulator) return config;
      return { ...config, loader: class extends Loader {
        load(context, settings, callbacks) {
          const address = context.url;
          context.url = media(address);
          super.load(context, settings, { ...callbacks, onSuccess(response, stats, _context, request) {
            // Os endereços relativos da lista HLS contam a partir do servidor original.
            context.url = address;
            response.url = (request && request.getResponseHeader('X-Tuga-Final-Url')) || address;
            callbacks.onSuccess(response, stats, context, request);
          } });
        }
      } };
    }
    return { simulator, fetch: tvFetch, media, hlsConfig };
  }

  const api = { createHost };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  root.TugaHost = createHost({
    location: root.location,
    fetch: (...args) => root.fetch(...args),
    licence() {
      try {
        const { payload, signature } = JSON.parse(root.localStorage.getItem('tugaiptv.vidaa.license')).envelope;
        return `${payload}.${signature}`;
      } catch { return ''; }
    },
  });
})(this);
