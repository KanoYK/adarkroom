const ResourceTools = (() => {
  const windowMs = 10000;
  const samples = [];
  let previous = new Map();
  let resource;
  let amount;
  let rate;
  let subtract;
  let add;
  let step;
  let panel;
  let toggle;
  let backpack;

  function inventory() {
    return new Map(Object.entries($SM.get('stores') || {}).filter(([, value]) => Number.isFinite(value)));
  }

  function collect() {
    const current = inventory();
    const now = performance.now();
    const keys = new Set([...previous.keys(), ...current.keys()]);
    for (const key of keys) {
      const change = (current.get(key) ?? 0) - (previous.get(key) ?? 0);
      if (change) samples.push({ key, change, at: now });
    }
    previous = current;
    render();
  }

  function render() {
    const cutoff = performance.now() - windowMs;
    while (samples.length && samples[0].at <= cutoff) samples.shift();

    const totals = new Map();
    for (const {key, change} of samples) {
      totals.set(key, (totals.get(key) ?? 0) + change);
    }
    for (const badge of document.querySelectorAll('.storeRate[data-store]')) {
      renderRate(badge, totals.get(badge.dataset.store) ?? 0);
    }
    if (!panel.hidden) {
      const current = previous.get(resource.value) ?? 0;
      amount.textContent = String(Math.floor(current));
      subtract.disabled = current <= 0;
      add.disabled = current >= $SM.MAX_STORE;
      renderRate(rate, totals.get(resource.value) ?? 0);
    }
    backpack.update();
  }

  function renderRate(badge, change) {
    const rounded = Math.round(change * 100) / 100;
    const prefix = rounded > 0 ? '+' : rounded < 0 ? '−' : '';
    const label = _('{0}/10 sec', prefix + Math.abs(rounded));
    if (badge.textContent !== label) badge.textContent = label;
    badge.dataset.direction = rounded > 0 ? 'up' : rounded < 0 ? 'down' : 'flat';
  }

  function listResources() {
    const supplies = ['wood', 'fur', 'meat', 'cloth', 'leather', 'bait', 'cured meat',
      'charm', 'fleet beacon'];
    const keys = new Set([...supplies, ...Object.keys(Room.TradeGoods),
      ...Object.keys(Room.MiscItems), ...Object.keys(World.Weapons),
      ...Object.keys(Fabricator.Craftables), ...previous.keys()]);
    for (const [key, item] of Object.entries(Room.Craftables)) {
      if (item.type !== 'building') keys.add(key);
    }
    return [...keys].filter(key => /^[a-z0-9][a-z0-9 -]*$/i.test(key) && key !== 'fists')
      .sort((left, right) => _(left).localeCompare(_(right), document.documentElement.lang));
  }

  function openPanel() {
    backpack.close();
    const selected = resource.value || 'wood';
    resource.replaceChildren();
    for (const key of listResources()) {
      resource.add(new Option(_(key), key));
    }
    resource.value = selected;
    panel.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    render();
    resource.focus();
  }

  function closePanel(restoreFocus = true) {
    panel.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    if (restoreFocus) toggle.focus();
  }

  function adjust(direction) {
    const key = resource.value;
    if (![...resource.options].some(option => option.value === key)) return;
    const path = 'stores["' + key + '"]';
    const value = inventory().get(key) ?? 0;
    const next = Math.max(0, Math.min($SM.MAX_STORE, value + direction * Number(step.value)));
    if (next !== value) $SM.set(path, next);
  }

  function createBackpackEditor(root) {
    const title = _('Backpack editor');
    const modes = [
      {id: 'instantKillMode', setting: 'config.instantKill',
        onLabel: _('Instant kill mode: on'), offLabel: _('Instant kill mode: off')},
      {id: 'avoidEncountersMode', setting: 'config.avoidEncounters',
        onLabel: _('Avoidance mode: on'), offLabel: _('Avoidance mode: off')}
    ];
    for (const mode of modes) {
      mode.button = $('<button>').attr({id: mode.id, type: 'button', 'aria-pressed': 'false'})
        .prop('hidden', true).on('click', () => {
          if (!canEdit()) return;
          $SM.set(mode.setting, $SM.get(mode.setting) !== true);
          update();
        }).appendTo(root)[0];
    }
    const section = $('<section>').attr({id: 'backpackToolsPanel', 'aria-label': title})
      .addClass('modifierPanel').prop('hidden', true).appendTo(root)[0];
    const trigger = $('<button>').attr({type: 'button', 'aria-expanded': 'false', 'aria-controls': section.id})
      .prop('hidden', true).text(title).appendTo(root)[0];
    $('<label>').attr('for', 'backpackToolsItem').text(_('Item')).appendTo(section);
    const choice = $('<select>').attr('id', 'backpackToolsItem').on('change', update).appendTo(section)[0];
    const waterOption = new Option(_('water'), 'water');
    waterOption.hidden = true;
    waterOption.disabled = true;
    const summary = $('<div>').addClass('resourceToolsSummary').appendTo(section);
    const quantity = $('<output>').attr({'aria-label': _('Packed quantity'), 'aria-live': 'off'})
      .appendTo(summary)[0];
    const controls = $('<div>').addClass('resourceToolsControls').appendTo(section);
    const remove = $('<button>').attr({type: 'button', 'aria-label': _('Decrease by 10')})
      .text('−10').on('click', () => change(-10)).appendTo(controls)[0];
    const insert = $('<button>').attr({type: 'button', 'aria-label': _('Increase by 10')})
      .text('+10').on('click', () => change(10)).appendTo(controls)[0];
    const waterLock = $('<button>').attr({id: 'waterLock', type: 'button'})
      .prop('hidden', true).on('click', () => {
        if (!canEdit() || Engine.activeModule !== World || choice.value !== 'water') return;
        const locked = $SM.get('config.lockWater') !== true;
        $SM.set('config.lockWater', locked);
        if (locked) {
          World.setWater(World.getMaxWater());
          if (Events.activeEvent()) Events.updateButtons();
        }
        update();
      }).appendTo(controls)[0];

    $(trigger).on('click', () => {
      if (!canEdit()) return;
      if (!section.hidden) {
        close(true);
        return;
      }
      closePanel(false);
      const selected = choice.value || 'cured meat';
      const items = Object.entries(Path.getCarryableItems())
        .map(([key, item]) => [key, item.name || _(key)])
        .sort((left, right) => left[1].localeCompare(right[1], document.documentElement.lang));
      choice.replaceChildren(waterOption);
      for (const [key, label] of items) choice.add(new Option(label, key));
      choice.value = selected;
      section.hidden = false;
      trigger.setAttribute('aria-expanded', 'true');
      update();
      choice.focus();
    });

    function close(restoreFocus = false) {
      section.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      if (restoreFocus) trigger.focus();
    }

    function canEdit() {
      return Engine.activeModule === Path || (Engine.activeModule === World && !World.dead);
    }

    function update() {
      trigger.hidden = !canEdit();
      for (const mode of modes) {
        const enabled = $SM.get(mode.setting) === true;
        mode.button.hidden = trigger.hidden;
        mode.button.setAttribute('aria-pressed', String(enabled));
        const label = enabled ? mode.onLabel : mode.offLabel;
        if (mode.button.textContent !== label) mode.button.textContent = label;
      }
      if (trigger.hidden && !section.hidden) close();
      if (section.hidden) return;
      waterOption.hidden = Engine.activeModule !== World;
      waterOption.disabled = waterOption.hidden;
      if (waterOption.hidden && choice.value === 'water') choice.value = 'cured meat';
      const isWater = choice.value === 'water';
      const count = isWater ? World.water : Path.getSupplyQuantity(choice.value);
      quantity.textContent = String(count);
      waterLock.hidden = !isWater;
      remove.hidden = isWater;
      insert.hidden = isWater;
      if (isWater) {
        const locked = $SM.get('config.lockWater') === true;
        const label = locked ? _('Unlock water') : _('Lock water at full');
        if (waterLock.textContent !== label) waterLock.textContent = label;
        return;
      }
      remove.disabled = count <= 0;
      insert.disabled = count >= $SM.MAX_STORE;
    }

    function change(delta) {
      if (!canEdit() || choice.value === 'water') return;
      Path.adjustSupply(choice.value, delta, true);
      update();
    }

    function dismiss() {
      if (section.hidden) return false;
      close(true);
      return true;
    }

    return { close, dismiss, update };
  }

  function init() {
    const root = $('<aside>').attr('id', 'resourceTools').appendTo('body');
    backpack = createBackpackEditor(root);
    panel = $('<section>').attr({id: 'resourceToolsPanel', 'aria-label': _('Resource editor')})
      .addClass('modifierPanel').prop('hidden', true).appendTo(root)[0];
    toggle = $('<button>').attr({type: 'button', 'aria-expanded': 'false', 'aria-controls': panel.id})
      .text(_('Resource editor')).on('click', () => panel.hidden ? openPanel() : closePanel())
      .appendTo(root)[0];
    $('<label>').attr('for', 'resourceToolsResource').text(_('Resource')).appendTo(panel);
    resource = $('<select>').attr('id', 'resourceToolsResource').on('change', render).appendTo(panel)[0];
    $('<label>').attr('for', 'resourceToolsStep').text(_('Step')).appendTo(panel);
    step = $('<select>').attr('id', 'resourceToolsStep').appendTo(panel)[0];
    step.add(new Option('±10', '10'));
    step.add(new Option('±100', '100'));

    const summary = $('<div>').addClass('resourceToolsSummary').appendTo(panel);
    amount = $('<output>').attr({'aria-label': _('Amount'), 'aria-live': 'off'}).appendTo(summary)[0];
    rate = $('<span>').addClass('storeRate').appendTo(summary)[0];
    const controls = $('<div>').addClass('resourceToolsControls').appendTo(panel);
    subtract = $('<button>').attr({type: 'button', 'aria-label': _('Decrease')})
      .text('−').on('click', () => adjust(-1)).appendTo(controls)[0];
    add = $('<button>').attr({type: 'button', 'aria-label': _('Increase')})
      .text('+').on('click', () => adjust(1)).appendTo(controls)[0];
    root.on('keydown keyup', event => {
      event.stopPropagation();
      if (event.type === 'keydown' && event.key === 'Escape' && !backpack.dismiss() && !panel.hidden) closePanel();
    });

    previous = inventory();
    $.Dispatch('stateUpdate').subscribe(event => {
      if (['stores', 'income', 'all'].includes(event.category)) collect();
    });
    render();
    setInterval(render, 250);
  }

  return { init };
})();
