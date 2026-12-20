const assistantCatchView = (() => {
  const root = $('universalCatchAdvice');
  const status = $('universalCatchStatus');
  const weakening = $('universalWeakening');
  const statuses = $('universalStatusOptions');
  const avoid = $('universalCatchAvoid');
  const warnings = $('universalCatchWarnings');
  let run = 0;

  function text(parent, tag, value, className) {
    const node = document.createElement(tag);
    node.textContent = value;
    if (className) node.className = className;
    parent.append(node);
    return node;
  }

  const hint = (parent, value) => text(parent, 'p', value, 'hint');

  function card(parent, row) {
    const node = text(parent, 'article', '', 'universal-advice-card');
    const { move, member, effect } = row;
    const label = row.status && row.status !== row.label ? row.status + ' · ' + row.label : row.label;
    text(node, 'strong', move.name + ' · ' + label);
    const details = [];
    if (member.name) {
      details.push(member.name);
      if (member.form && member.form !== member.name) details.push(member.form);
    }
    details.push(title(move.type));
    if (effect) details.push('×' + effect.raw + (effect.value === effect.raw ? '' : ' → ×' + effect.value));
    if (move.category !== 'status') details.push(title(move.category));
    if (move.power) details.push('Power ' + move.power);
    if (row.stab) details.push('STAB');
    if (move.accuracy === 'always') details.push('Bypasses accuracy checks');
    else if (move.accuracy != null) details.push(move.accuracy + '% base accuracy');
    hint(node, details.filter(Boolean).join(' · '));
    text(node, 'p', row.reason);
    if (row.label === 'KO risk unknown' && row.stat != null) {
      hint(node, 'Base ' + (move.category === 'physical' ? 'Attack ' : 'Sp. Atk ') + row.stat +
        (member.level ? ' · Lv. ' + member.level : '') + ' · Actual battle stats are unverified.');
    }
    if (row.notes.length) hint(node, row.notes.join(' '));
  }

  function list(parent, rows, render, preview, more) {
    rows.slice(0, preview).forEach(row => render(parent, row));
    if (rows.length <= preview) return;
    const details = text(parent, 'details', '');
    text(details, 'summary', more);
    rows.slice(preview).forEach(row => render(details, row));
  }

  function render(result) {
    const { hasTeam, generalFloor, generalStatus } = result;
    if (result.weakening.length) {
      const [first, ...remaining] = result.weakening;
      const second = remaining.find(row => row.label === 'Low estimated risk' && row.label !== first.label);
      const ranked = second ? [first, second, ...remaining.filter(row => row !== second)] : result.weakening;
      list(weakening, ranked, card, 2, 'More recorded moves');
      if (result.weakening.every(row => row.label === 'KO risk unknown')) {
        hint(weakening, 'No recorded move has a verified HP floor or unambiguously low direct damage.');
      }
    } else if (hasTeam) hint(weakening, 'No recorded damaging move is suitable with the available information.');
    if (!hasTeam || !result.weakening.some(row => row.label !== 'KO risk unknown')) {
      text(weakening, 'strong', 'General guidance');
      generalFloor.forEach(row => card(weakening, row));
      hint(weakening, 'If you cannot establish that the target will survive another hit, try a Poké Ball or an eligible non-damaging status move.');
    }

    if (result.statuses.length) list(statuses, result.statuses, card, 2, 'More recorded status moves');
    else {
      if (hasTeam) hint(statuses, 'No eligible recorded status option was identified.');
      text(statuses, 'strong', 'General guidance');
      if (generalStatus.length) list(statuses, generalStatus, card, 2, 'More general options');
      else hint(statuses, 'Check existing status, type immunities, and the game’s rules before using a status move.');
    }
    if (result.cautions.length) list(avoid, result.cautions, card, 2, 'More moves to check');
    else hint(avoid, hasTeam ? 'No specific hazards found in the reviewed moves.'
      : 'Avoid one-hit KO moves and effects that can make the target lose HP after the hit.');
    const warning = (parent, entry) => {
      const item = text(parent, 'p', '', 'universal-advice-warning');
      text(item, 'strong', entry.label + ' · ');
      item.append(entry.message);
    };
    result.warnings.forEach(row => warning(warnings, row));
  }

  function update(config) {
    const request = ++run;
    root.hidden = !config;
    if (!config) return;
    const za = config.ruleset === 'legends-za';
    status.textContent = 'Loading Catch data…';
    for (const panel of [weakening, statuses, avoid, warnings]) panel.replaceChildren();
    const show = (dataset, loaded) => {
      if (request !== run || !config.current()) return;
      status.textContent = !loaded ? 'Some move data could not be loaded. Showing available catching guidance.'
        : za ? 'Z-A catching guidance uses reviewed real-time move effects.'
        : 'Estimates apply to the direct hit. Other effects can still knock out the target.';
      render(assistantCatch.evaluate({ ...config, ...dataset, chart: assistantBattleView.chart }));
    };
    assistantBattleView.readData(config.version, za).then(data => show(data, true), () => show({}, false));
  }

  return { update };
})();
