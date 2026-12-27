// SHA-256 e verificação RSA para a licença: numa página HTTP o browser não disponibiliza crypto.subtle.
(root => {
  const PRIMES = [];
  for (let candidate = 2; PRIMES.length < 64; candidate++) if (PRIMES.every(prime => candidate % prime)) PRIMES.push(candidate);
  const fraction = value => Math.floor((value - Math.floor(value)) * 2 ** 32) | 0;
  const START = PRIMES.slice(0, 8).map(prime => fraction(Math.sqrt(prime)));
  const ROUND = PRIMES.map(prime => fraction(Math.cbrt(prime)));
  const rotate = (value, bits) => (value >>> bits) | (value << (32 - bits));

  function sha256(bytes) {
    const padded = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64);
    padded.set(bytes);
    padded[bytes.length] = 0x80;
    const view = new DataView(padded.buffer);
    view.setUint32(padded.length - 8, Math.floor(bytes.length / 2 ** 29));
    view.setUint32(padded.length - 4, (bytes.length * 8) >>> 0);
    const hash = Int32Array.from(START);
    const words = new Int32Array(64);
    for (let offset = 0; offset < padded.length; offset += 64) {
      for (let i = 0; i < 64; i++) {
        if (i < 16) { words[i] = view.getInt32(offset + i * 4); continue; }
        const [early, late] = [words[i - 15], words[i - 2]];
        words[i] = words[i - 16] + words[i - 7] + (rotate(early, 7) ^ rotate(early, 18) ^ (early >>> 3))
          + (rotate(late, 17) ^ rotate(late, 19) ^ (late >>> 10));
      }
      let [a, b, c, d, e, f, g, h] = hash;
      for (let i = 0; i < 64; i++) {
        const first = (h + (rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) + ((e & f) ^ (~e & g)) + ROUND[i] + words[i]) | 0;
        const second = ((rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        [a, b, c, d, e, f, g, h] = [(first + second) | 0, a, b, c, (d + first) | 0, e, f, g];
      }
      [a, b, c, d, e, f, g, h].forEach((value, index) => { hash[index] += value; });
    }
    const result = new DataView(new ArrayBuffer(32));
    hash.forEach((value, index) => result.setInt32(index * 4, value));
    return new Uint8Array(result.buffer);
  }

  const hex = bytes => [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');

  // Lê um elemento ASN.1: devolve o conteúdo e a posição a seguir.
  function element(bytes, start, tag) {
    if (bytes[start] !== tag) throw new Error('Chave pública inválida.');
    let length = bytes[start + 1];
    let from = start + 2;
    if (length & 0x80) {
      const size = length & 0x7f;
      length = bytes.slice(from, from + size).reduce((total, value) => total * 256 + value, 0);
      from += size;
    }
    return { body: bytes.slice(from, from + length), end: from + length };
  }

  function publicNumbers(spki) {
    const outer = element(spki, 0, 0x30).body;
    const bits = element(outer, element(outer, 0, 0x30).end, 0x03).body;
    const key = element(bits.slice(1), 0, 0x30).body; // o primeiro byte diz quantos bits ficam por usar
    const modulus = element(key, 0, 0x02);
    const exponent = element(key, modulus.end, 0x02);
    return [modulus.body, exponent.body].map(bytes => BigInt(`0x${hex(bytes)}`));
  }

  // RSASSA-PKCS1-v1_5 com SHA-256: compara o bloco inteiro, incluindo o preenchimento.
  function verify(spki, signature, message) {
    const [modulus, exponent] = publicNumbers(spki);
    const size = Math.ceil(modulus.toString(16).length / 2);
    let base = BigInt(`0x${hex(signature) || '0'}`);
    if (signature.length !== size || base >= modulus) return false;
    let result = BigInt(1);
    for (let power = exponent; power > 0; power >>= BigInt(1)) {
      if (power & BigInt(1)) result = result * base % modulus;
      base = base * base % modulus;
    }
    const digest = `3031300d060960864801650304020105000420${hex(sha256(message))}`;
    const expected = `0001${'ff'.repeat(size - 3 - digest.length / 2)}00${digest}`;
    return result.toString(16).padStart(size * 2, '0') === expected;
  }

  const api = { sha256, verify };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TugaCrypto = api;
})(this);
