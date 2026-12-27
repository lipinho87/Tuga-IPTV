// POST /relay: faz pela TV os pedidos que o browser dela não deixa fazer a outros servidores.
// Funciona igual no Node (simulador) e num Cloudflare Worker (TVs).
export const PORTAL = 'https://tugaiptv-portal.tugaiptv.workers.dev';
const MAX_REQUEST = 256 * 1024;
const MAX_REDIRECTS = 5;
const LICENSE_AGE_MS = 7 * 24 * 60 * 60 * 1000; // a app renova a licença de hora a hora
const FORWARDED = ['accept', 'authorization', 'content-type', 'range', 'referer', 'user-agent'];

const bytesFrom = text => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0));

export function failure(status, message, headers = {}) {
  return new Response(message, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Tuga-Relay-Error': encodeURIComponent(message), ...headers } });
}

// A app envia a última resposta de licença, assinada pelo portal: só dispositivos com licença ativa usam o serviço.
export async function licensed(header, publicKey, now = Date.now()) {
  try {
    const [payload, signature] = String(header).split('.').map(bytesFrom);
    const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
    const key = await crypto.subtle.importKey('spki', bytesFrom(publicKey), algorithm, false, ['verify']);
    if (!await crypto.subtle.verify(algorithm, key, signature, payload)) return false;
    const license = JSON.parse(new TextDecoder().decode(payload));
    const expires = Number(license.expires_at) || 0;
    return license.status === 'active' && Math.abs(now - Number(license.server_time)) < LICENSE_AGE_MS && (!expires || expires > now);
  } catch {
    return false;
  }
}

function target(address) {
  let url;
  try { url = new URL(address); } catch { throw new Error('Endereço inválido.'); }
  if (!/^https?:$/.test(url.protocol)) throw new Error('Só são aceites endereços HTTP ou HTTPS.');
  // Num pedido feito pelo servidor, utilizador e palavra-passe no endereço têm de ir no cabeçalho.
  const { username, password } = url;
  url.username = url.password = '';
  const headers = username ? { authorization: `Basic ${btoa(`${decodeURIComponent(username)}:${decodeURIComponent(password)}`)}` } : {};
  return { url, headers };
}

// Os redirecionamentos são seguidos aqui para as credenciais não irem para outro servidor.
export async function fetchTarget(address, { method = 'GET', headers = {}, body, signal } = {}) {
  let { url, headers: login } = target(address);
  const sent = new Headers(login);
  for (const [name, value] of Object.entries(headers)) if (FORWARDED.includes(name.toLowerCase())) sent.set(name, String(value));
  for (let step = 0; step <= MAX_REDIRECTS; step++) {
    const response = await fetch(url, { method, headers: sent, body, signal, redirect: 'manual' });
    const location = response.headers.get('location');
    if (response.status < 300 || response.status > 399 || !location) return { response, url: url.href };
    await response.body?.cancel();
    const next = target(new URL(location, url).href);
    if (next.url.origin !== url.origin) sent.delete('authorization');
    if (response.status === 303 || (method === 'POST' && response.status < 303)) {
      method = 'GET';
      body = undefined;
      sent.delete('content-type');
    }
    for (const [name, value] of Object.entries(next.headers)) sent.set(name, value);
    url = next.url;
  }
  throw new Error('Demasiados redirecionamentos.');
}

export function passHeaders(response, url) {
  const headers = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Tuga-Final-Url': url });
  for (const name of ['content-type', 'content-range', 'accept-ranges']) if (response.headers.has(name)) headers.set(name, response.headers.get(name));
  // O corpo já vem descomprimido: nesse caso o tamanho anunciado não serve.
  if (response.headers.has('content-length') && !response.headers.has('content-encoding')) headers.set('Content-Length', response.headers.get('content-length'));
  return headers;
}

// Só os primeiros bytes: chega para saber porque é que um vídeo não abriu.
function firstBytes(body, limit) {
  let left = limit;
  return body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      controller.enqueue(chunk.subarray(0, left));
      left -= chunk.length;
      if (left <= 0) controller.terminate();
    },
  }));
}

export async function relay(request, { allow }) {
  const text = await request.text();
  if (text.length > MAX_REQUEST) return failure(413, 'O pedido é demasiado grande.');
  let wanted;
  try { wanted = JSON.parse(text); } catch { return failure(400, 'Pedido inválido.'); }
  const { url: address, method = 'GET', headers = {}, body, limit = 0 } = wanted || {};
  if (!['GET', 'POST'].includes(method)) return failure(405, 'Método não suportado.');
  let host;
  try { host = target(address).url.origin; } catch (error) { return failure(400, error.message); }
  if (host !== PORTAL && !await allow(request)) return failure(403, 'Este dispositivo não tem uma licença ativa.');
  let answer;
  try {
    answer = await fetchTarget(address, { method, headers, body, signal: request.signal });
  } catch {
    return failure(502, 'Não foi possível ligar ao servidor.');
  }
  const { response, url } = answer;
  const type = response.headers.get('content-type') || '';
  if (!limit && /^(video|audio)\//i.test(type) && !/mpegurl/i.test(type)) {
    await response.body?.cancel();
    return failure(415, 'O vídeo é aberto diretamente pela TV.');
  }
  const passed = passHeaders(response, url);
  if (limit) passed.delete('Content-Length');
  const content = limit && response.body ? firstBytes(response.body, Math.min(limit, MAX_REQUEST)) : response.body;
  return new Response(content, { status: response.status, headers: passed });
}
