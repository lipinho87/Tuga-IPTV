// Comando da TV LG: foco por posição no ecrã, tecla Voltar, teclado virtual e teclas do leitor.
(() => {
  const KEY = { back: [461, 10009, 27], channelUp: 33, channelDown: 34, play: 415, pause: 19, playPause: 179, stop: 413, rewind: 412, forward: 417 };
  const ARROWS = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
  const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex="0"]';
  const SCROLLABLE = '#detail-synopsis, .live-guide-scroll, .settings-content, .modal-text';
  const DEFAULTS = {
    modal: ['.selected:not([disabled])', '[data-type]', 'input', '.primary', '[data-close]'],
    page: ['[data-open="live"]', '#pair-continue', '#activation-retry', '#live-channels .selected', '#live-add', '[data-value].selected', '[data-setting]',
      '#library-grid [data-index]', '#library-categories .selected', '#catchup-categories .selected', '#detail-play', '#saved-rows [data-index]',
      '.saved-tabs .selected', '.playlist-row.active [data-use]', '[data-use]', '#add-playlist', '#live-guide-back'],
  };
  const overlay = $('#player-overlay');
  const memory = new Map(); // último foco de cada ecrã
  let lastScope = null;
  let editing = null;
  let pointer = false;

  const isText = element => element.tagName === 'INPUT' && element.type !== 'range';
  const lastModal = () => { const all = document.querySelectorAll('.modal-backdrop'); return all[all.length - 1] || null; };
  const scope = () => lastModal() || (playerOpen() ? overlay : app);
  const visible = element => element.offsetParent !== null && element.getBoundingClientRect().width > 0;
  const pageKey = () => `${state.route} ${app.querySelector('h1')?.textContent || ''}`;

  // Seletor que volta a encontrar o elemento depois de o ecrã ser redesenhado.
  function describe(element) {
    if (element.id) return `#${CSS.escape(element.id)}`;
    const data = [...element.attributes].find(attribute => attribute.name.startsWith('data-'));
    const row = !data?.value && element.parentElement?.closest('[data-id], [data-index]');
    if (row) return `${describe(row)} [${data?.name || 'button'}]`;
    if (!data) return '';
    const list = element.closest('.live-scroll[id]');
    return `${list ? `#${list.id} ` : ''}[${data.name}="${CSS.escape(data.value)}"]`;
  }

  const find = (root, selector) => {
    const element = selector && root.querySelector(selector);
    return element && !element.disabled && visible(element) ? element : null;
  };

  function focusDefault(root) {
    const selectors = root === app ? [memory.get(pageKey()), ...DEFAULTS.page] : DEFAULTS.modal;
    for (const selector of selectors) {
      const element = find(root, selector);
      if (element) { element.focus(); return; }
    }
    const any = [...root.querySelectorAll(FOCUSABLE)].filter(visible);
    (any.find(element => !/^(page|live)-back$/.test(element.id)) || any[0])?.focus();
  }

  // Os ecrãs são redesenhados com innerHTML; se o foco se perder, volta ao sítio onde estava.
  function ensureFocus() {
    const root = scope();
    const changed = root !== lastScope;
    const fromModal = Boolean(lastScope?.classList?.contains('modal-backdrop'));
    lastScope = root;
    const active = document.activeElement;
    if (root.contains(active) && active !== document.body) return;
    if (root === overlay) {
      if (active !== document.body) active.blur();
      if (changed && fromModal && !overlay.classList.contains('idle')) (find(overlay, memory.get('player')) || $('#player-play-pause')).focus();
      return;
    }
    focusDefault(root);
  }
  let scheduled = false;
  new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => { scheduled = false; ensureFocus(); }, 0);
  }).observe(document.body, { childList: true, subtree: true });
  // Abrir ou fechar o leitor só muda a classe.
  new MutationObserver(ensureFocus).observe(overlay, { attributes: true, attributeFilter: ['class'] });

  document.addEventListener('focusin', ({ target }) => {
    // Sem isto, passar por uma caixa de pesquisa abria logo o teclado da TV.
    if (isText(target) && target !== editing) { if (pointer) startEditing(target); else target.readOnly = true; }
    if (app.contains(target)) memory.set(pageKey(), describe(target));
    else if (overlay.contains(target)) memory.set('player', describe(target));
  });
  document.addEventListener('focusout', ({ target }) => {
    if (target !== editing || target.dataset.reopening) return;
    editing = null;
    target.readOnly = true;
  });
  document.addEventListener('mousedown', event => {
    const { target } = event;
    if (target.tagName === 'SELECT') { event.preventDefault(); openSelect(target); return; }
    if (!isText(target)) return;
    pointer = true;
    if (document.activeElement === target) startEditing(target);
    setTimeout(() => { pointer = false; }, 0);
  }, true);

  function startEditing(input) {
    editing = input;
    input.readOnly = false;
    input.dataset.reopening = '1'; // a TV só abre o teclado quando a caixa ganha o foco já editável
    input.blur();
    input.focus();
    delete input.dataset.reopening;
  }
  function stopEditing() {
    if (editing) editing.readOnly = true;
    editing = null;
  }

  // As listas pendentes do browser não respondem bem ao comando: usa a janela de opções da app.
  function openSelect(select) {
    if (select.disabled) return;
    const title = select.closest('label')?.firstChild?.textContent || '';
    playerDialog(title, [...select.options].map((option, index) => ({
      label: option.textContent, selected: index === select.selectedIndex,
      action: () => { select.selectedIndex = index; select.dispatchEvent(new Event('change', { bubbles: true })); },
    })));
  }

  // ----- Mover o foco -----
  const listOf = element => element.closest('.live-scroll, .playlists-rows, .player-options, .playlist-form');
  function shownIn(element, list) { // parte visível de uma linha dentro da sua lista
    const box = element.getBoundingClientRect();
    const frame = list.getBoundingClientRect();
    return box.bottom > frame.top + 2 && box.top < frame.bottom - 2;
  }

  function scrollInside(element, direction) {
    if (!element.matches(SCROLLABLE) || (direction !== 'up' && direction !== 'down')) return false;
    const before = element.scrollTop;
    element.scrollTop += (direction === 'down' ? 1 : -1) * Math.max(40, element.clientHeight * 0.4);
    return element.scrollTop !== before;
  }

  function move(direction) {
    const root = scope();
    const current = document.activeElement;
    if (!root.contains(current) || current === document.body) { ensureFocus(); return; }
    if (scrollInside(current, direction)) return;
    // O botão de remover fica dentro da própria linha dos favoritos.
    const inner = direction === 'right' ? current.matches('.saved-row') && current.querySelector('button')
      : direction === 'left' && current.parentElement.closest('.saved-row');
    if (inner) { inner.focus(); return; }
    const list = listOf(current);
    const vertical = direction === 'up' || direction === 'down';
    if (vertical && current.matches('.live-row, .catchup-program, .saved-row')) { // listas longas: não medir milhares de linhas
      let next = direction === 'down' ? current.nextElementSibling : current.previousElementSibling;
      while (next && !next.matches(FOCUSABLE)) next = direction === 'down' ? next.nextElementSibling : next.previousElementSibling;
      if (next) { next.focus(); next.scrollIntoView({ block: 'nearest' }); return; }
    }
    const choose = elements => {
      const index = TugaNavigation.nextIndex([current, ...elements].map(element => element.getBoundingClientRect()), 0, direction);
      return index > 0 ? elements[index - 1] : null;
    };
    const scrollables = [...root.querySelectorAll(SCROLLABLE)].filter(element => element.scrollHeight > element.clientHeight + 2);
    scrollables.forEach(element => { element.tabIndex = -1; });
    const all = [...root.querySelectorAll(FOCUSABLE), ...scrollables].filter(element => element !== current && visible(element));
    let next = list && choose(all.filter(element => listOf(element) === list));
    if (!next) next = choose(all.filter(element => { const own = listOf(element); return !own || (own !== list && shownIn(element, own)); }));
    if (!next) return;
    // Ao entrar numa lista vinda do lado, começa na linha escolhida.
    const target = listOf(next);
    if (!vertical && target && target !== list) next = find(target, '.live-row.selected') || next;
    next.focus();
    next.scrollIntoView({ block: 'nearest' });
  }

  // ----- Voltar -----
  function goBack() {
    const modal = lastModal();
    if (modal) { if (modal.querySelector('.modal-actions button')) modal.remove(); return; }
    if (playerOpen()) { closePlayer(); return; }
    if (state.route === 'splash') return;
    if (state.route === 'pairing' && state.settings.setupDone) { $('#pair-cancel').click(); return; }
    const button = $('#live-guide-back') || $('#page-back') || $('#live-back');
    if (button) button.click();
    else if (state.route === 'home' || state.route === 'activation' || state.route === 'pairing') showExit();
  }

  // ----- Leitor -----
  function adjust(range, direction) {
    if (range.id === 'player-seek') {
      if (direction !== 'left' && direction !== 'right') return false;
      seekPlayer(playerPosition() + (direction === 'right' ? 15 : -15));
      return true;
    }
    if (direction !== 'up' && direction !== 'down') return false;
    range.value = Number(range.value) + (direction === 'up' ? 5 : -5);
    range.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  function playerKey(event) {
    const code = event.keyCode;
    const video = playerVideo();
    const live = state.playback?.isLive;
    const direction = ARROWS[event.key];
    const media = {
      [KEY.channelUp]: () => moveLiveChannel(1),
      [KEY.channelDown]: () => moveLiveChannel(-1),
      [KEY.play]: () => video.play().catch(() => {}),
      [KEY.pause]: () => video.pause(),
      [KEY.playPause]: togglePlayback,
      [KEY.stop]: closePlayer,
      [KEY.rewind]: () => { if (!live) seekPlayer(playerPosition() - 15); },
      [KEY.forward]: () => { if (!live) seekPlayer(playerPosition() + 15); },
    }[code];
    if (media) { showPlayerControls(); media(); return true; }
    if (!direction && event.key !== 'Enter') return false;
    const active = document.activeElement;
    const focused = !overlay.classList.contains('idle') && overlay.contains(active);
    if (!focused) {
      // Com os botões escondidos, esquerda e direita mudam de canal ou avançam, como no Windows.
      if (direction === 'left' || direction === 'right') { if (overlay.contains(active)) active.blur(); return false; }
      showPlayerControls();
      $('#player-play-pause').focus();
      return true;
    }
    showPlayerControls();
    if (!direction) return false; // OK carrega no botão
    if (active.type !== 'range' || !adjust(active, direction)) move(direction);
    return true;
  }

  window.addEventListener('keydown', event => {
    const { target } = event;
    const done = () => { event.preventDefault(); event.stopImmediatePropagation(); };
    const isBack = KEY.back.includes(event.keyCode) || event.key === 'GoBack' || (event.key === 'Backspace' && !editing);
    if (isBack) {
      done();
      if (event.repeat) return;
      if (editing) { stopEditing(); return; }
      goBack();
      return;
    }
    if (editing && target === editing) {
      if (event.key === 'Enter') { stopEditing(); if (target.id !== 'activation-code') event.preventDefault(); return; }
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') { stopEditing(); done(); move(ARROWS[event.key]); }
      return;
    }
    if (!lastModal() && playerOpen()) { if (playerKey(event)) done(); return; }
    if (ARROWS[event.key]) { done(); move(ARROWS[event.key]); return; }
    if (event.key === 'Enter' && target.tagName === 'SELECT') { done(); openSelect(target); return; }
    if (isText(target) && (event.key === 'Enter' || event.key.length === 1)) {
      startEditing(target);
      if (event.key === 'Enter') done();
    }
  }, true);
})();
