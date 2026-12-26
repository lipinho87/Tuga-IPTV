// Funções que o Chromium das TVs mais antigas (webOS 5, 2020) ainda não tem.
(() => {
  const define = (target, name, value) => {
    if (!target[name]) Object.defineProperty(target, name, { value, configurable: true, writable: true });
  };
  define(String.prototype, 'replaceAll', function replaceAll(search, replacement) { return this.split(search).join(replacement); });
  define(Array.prototype, 'flat', function flat() { return [].concat(...this); });
  define(Element.prototype, 'replaceChildren', function replaceChildren(...nodes) {
    while (this.firstChild) this.removeChild(this.firstChild);
    this.append(...nodes);
  });
  define(crypto, 'randomUUID', () => {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    return [...bytes].map(value => value.toString(16).padStart(2, '0')).join('')
      .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  });
  // Antes do Chromium 84, "gap" não funciona em flexbox: styles.css tem margens para esse caso.
  const probe = document.createElement('div');
  probe.style.cssText = 'display:flex;flex-direction:column;row-gap:1px;position:absolute';
  probe.append(document.createElement('div'), document.createElement('div'));
  document.documentElement.append(probe);
  if (probe.scrollHeight !== 1) document.documentElement.classList.add('no-flex-gap');
  probe.remove();
})();
