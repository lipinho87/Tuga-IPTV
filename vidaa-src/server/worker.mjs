// Cloudflare Worker que entrega a app às TVs Hisense. Ver "Publicar" em vidaa-src/README.md.
import { failure, licensed, relay } from './relay.mjs';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/relay') return env.ASSETS.fetch(request);
    // A app abre em http:// e chama este endereço em https://, no mesmo domínio.
    const origin = request.headers.get('Origin') || '';
    if (![`http://${url.hostname}`, `https://${url.hostname}`].includes(origin)) return failure(403, 'Origem não autorizada.');
    const cors = {
      'Access-Control-Allow-Origin': origin, Vary: 'Origin',
      'Access-Control-Allow-Headers': 'Content-Type, X-Tuga-License', 'Access-Control-Allow-Methods': 'POST',
      'Access-Control-Expose-Headers': 'X-Tuga-Relay-Error, X-Tuga-Final-Url, Content-Length', 'Access-Control-Max-Age': '86400',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'POST') return failure(405, 'Método não suportado.', cors);
    const response = await relay(request, { allow: ({ headers }) => licensed(headers.get('X-Tuga-License'), env.LICENSE_PUBLIC_KEY) });
    const headers = new Headers(response.headers);
    Object.entries(cors).forEach(([name, value]) => headers.set(name, value));
    return new Response(response.body, { status: response.status, headers });
  },
};
