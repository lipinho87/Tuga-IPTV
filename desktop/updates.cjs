// Atualizações: como o AppUpdateManager do Android, a partir das versões publicadas no GitHub.
// As do Windows têm etiquetas próprias (windows-v1.2.3): "latest" pertence ao APK do Android e do portal.
const { createHash } = require('node:crypto');
const { createWriteStream } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');

const FEED = 'https://api.github.com/repos/lipinho87/Tuga-IPTV/releases?per_page=100';
const TAG = /^windows-v(\d+\.\d+\.\d+)$/;
const INSTALLER = 'TugaIPTV-Setup.exe';
const MAX_SIZE = 400 * 1024 * 1024;
const HEADERS = { 'User-Agent': 'TugaIPTV-Windows', Accept: 'application/vnd.github+json' };

function compareVersions(first, second) {
  const [left, right] = [first, second].map(version => version.split('.').map(Number));
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return left[i] - right[i];
  return 0;
}

function createUpdater({ version, directory, feed = FEED }) {
  let found = null; // só se descarrega o que a verificação encontrou
  let installer = null;
  let downloading = null;

  async function check() {
    let response;
    try {
      response = await fetch(feed, { headers: HEADERS, signal: AbortSignal.timeout(20000) });
    } catch {
      throw new Error('Não foi possível verificar atualizações.');
    }
    if (!response.ok) throw new Error(`O GitHub respondeu com o erro HTTP ${response.status}.`);
    const [newest] = (await response.json())
      .filter(release => !release.draft && !release.prerelease && TAG.test(release.tag_name))
      .map(release => ({ release, version: TAG.exec(release.tag_name)[1] }))
      .sort((a, b) => compareVersions(b.version, a.version));
    found = null;
    if (!newest || compareVersions(newest.version, version) <= 0) return null;
    const asset = newest.release.assets.find(item => item.name === INSTALLER);
    const sha256 = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest || '')?.[1];
    if (!sha256) throw new Error('A nova versão ainda não tem um instalador disponível.');
    found = { version: newest.version, url: asset.browser_download_url, sha256 };
    return { version: newest.version, title: newest.release.name || `TugaIPTV ${newest.version}`, notes: (newest.release.body || '').trim() };
  }

  async function fetchInstaller(report) {
    if (!found) throw new Error('Não foi possível descarregar a atualização.');
    const { url, sha256 } = found;
    const file = path.join(directory, INSTALLER);
    installer = null;
    await clean();
    await fs.mkdir(directory, { recursive: true });
    const output = createWriteStream(file);
    try {
      const stalled = new AbortController();
      let timer;
      const alive = () => { clearTimeout(timer); timer = setTimeout(() => stalled.abort(), 60000); };
      alive();
      try {
        const response = await fetch(url, { headers: { 'User-Agent': HEADERS['User-Agent'] }, signal: stalled.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const total = Number(response.headers.get('content-length')) || 0;
        const hash = createHash('sha256');
        let received = 0;
        let last = 0;
        for await (const chunk of response.body) {
          alive();
          received += chunk.length;
          if (received > MAX_SIZE) throw new Error('ficheiro demasiado grande');
          hash.update(chunk);
          await new Promise((resolve, reject) => { output.write(chunk, error => (error ? reject(error) : resolve())); });
          if (Date.now() - last > 150) { last = Date.now(); report({ received, total }); }
        }
        if (hash.digest('hex') !== sha256) throw new Error('o ficheiro chegou incompleto ou alterado');
      } finally {
        clearTimeout(timer);
      }
      await new Promise((resolve, reject) => { output.on('error', reject); output.end(resolve); });
    } catch (error) {
      output.destroy();
      await clean();
      if (error.code === 'ENOSPC') throw new Error('Não há espaço livre suficiente no disco para a atualização.');
      throw new Error('Não foi possível descarregar a atualização.');
    }
    installer = file;
  }

  function download(report) {
    downloading ||= fetchInstaller(report).finally(() => { downloading = null; });
    return downloading;
  }

  // O instalador substitui a versão anterior e volta a abrir a aplicação.
  async function install() {
    if (!installer) throw new Error('Não foi possível abrir o instalador.');
    const child = spawn(installer, ['--updated'], { detached: true, stdio: 'ignore' });
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', () => reject(new Error('Não foi possível abrir o instalador.')));
    });
    child.unref();
  }

  const clean = () => fs.rm(directory, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  return { check, download, install, clean };
}

module.exports = { createUpdater };
