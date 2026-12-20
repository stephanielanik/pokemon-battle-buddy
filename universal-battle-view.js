const assistantBattleView = (() => {
  const root = $('universalBattleAdvice');
  const status = $('universalBattleStatus');
  const best = $('universalBestAttack');
  const defense = $('universalDefensiveSwitch');
  const warnings = $('universalBattleWarnings');
  const datasets = new Map();
  const charts = new Map();
  let run = 0;

  function chart(type, defending) {
    const key = defending.join('/');
    if (!charts.has(key)) charts.set(key, Object.fromEntries(match(defending).map(row => [row.type, row.value])));
    return charts.get(key)[type];
  }

  function readData(version, za) {
    const url = za ? 'za-battle-catalog.json' : 'catalog/battle.' + version + '.json';
    if (!datasets.has(url)) {
      const request = fetch(url).then(response => {
        if (!response.ok) throw Error('Battle catalog unavailable.');
        return response.json();
      }).then(data => {
        if (za && data.game === 'legends-za' && Array.isArray(data.moves)) {
          return { zaMoves: assistantBattle.zaIndex(data) };
        }
        if (!za && data.schemaVersion === 1 && data.catalogVersion === version &&
            Array.isArray(data.moves) && data.profiles && data.gameMask) {
          return { data, index: assistantBattle.moveIndex(data.moves) };
        }
        throw Error('Battle catalog version mismatch.');
      }).catch(error => {
        datasets.delete(url);
        throw error;
      });
      datasets.set(url, request);
    }
    return datasets.get(url);
  }

  function text(parent, tag, value, className) {
    const node = document.createElement(tag);
    node.textContent = value;
    if (className) node.className = className;
    parent.append(node);
    return node;
  }

  function details(parent, label, entries, render) {
    if (!entries.length) return;
    const node = document.createElement('details');
    text(node, 'summary', label);
    for (const entry of entries) render(node, entry);
    parent.append(node);
  }

  const hint = (parent, value) => text(parent, 'p', value, 'hint');
  const row = parent => text(parent, 'article', '', 'universal-advice-card');
  const format = check => '×' + check.raw + (check.value === check.raw ? '' : ' → ×' + check.value);
  const effect = note => note.kind + ' · ' + note.text;
  const named = entry => entry.name + (entry.formLabel && !entry.name.endsWith(entry.formLabel) ? ' · ' + entry.formLabel : '');

  function generalAttacks(result) {
    const favorable = result.general.filter(option => option.value > 1);
    hint(best, 'General attack types');
    if (!favorable.length) {
      hint(best, 'No super-effective attack type remains under the supported assumptions.');
      return;
    }
    const chips = text(best, 'div', '', 'chips');
    for (const option of favorable) {
      const chip = text(chips, 'span', title(option.type) + ' ' + format(option), 'chip');
      chip.style.background = colors[option.type];
    }
    const conditional = favorable.flatMap(option => option.notes.map(note => title(option.type) + ' · ' + effect(note)));
    if (conditional.length) hint(best, conditional.join('. ') + '.');
  }

  function attackCard(parent, record, result) {
    const card = row(parent);
    text(card, 'strong', record.move.name + ' · ' + title(record.move.type) + ' ' + format(record));
    hint(card, named(record.entry) + (record.entry.kind === 'Battle-only form' ? ' · Battle-only form assumed active' : ''));
    if (result.za) {
      hint(card, 'Verified Z-A move type · ' + title(record.move.category));
    } else {
      const { move } = record;
      const parts = [title(move.category), 'Power ' + move.power + (move.hits > 1 ? ' per hit ×' + move.hits : ''),
        move.accuracy === 'always' ? 'Bypasses accuracy checks' : move.accuracy + '% accuracy'];
      if (record.stab > 1) parts.push('STAB ×' + record.stab);
      if (move.priority) parts.push('Priority ' + (move.priority > 0 ? '+' : '') + move.priority);
      hint(card, parts.join(' · '));
    }
    const switchRisk = result.defense.find(entry => entry.memberId === record.entry.memberId);
    const threatening = switchRisk?.checks.filter(check => check.value > 1 ||
      (check.possibleBypass && check.raw > 1));
    if (threatening?.length) hint(card, 'Switch risk · ' + threatening.map(check => check.move.name).join(', ') +
      (result.threat.known ? ' (reported coverage)' : ' (likely same-type attacks)'));
    const reasons = record.notes.map(effect);
    if (result.attack.usesStats) reasons.push('Base ' + (record.move.category === 'physical' ? 'Attack ' : 'Sp. Atk ') + record.stat + ' used');
    if (!result.za && record.move.flags.includes('recoil')) reasons.push('Can cause recoil');
    if (!result.za && record.move.flags.includes('recharge')) reasons.push('Recharge reduces the relative ranking');
    if (reasons.length) details(card, 'Why this ranks here', reasons, hint);
  }

  function renderAttack(result) {
    best.replaceChildren();
    if (result.hasTeam && result.attack.ranked.length) {
      hint(best, result.za ? 'Configured moves with verified Z-A types, ordered by type matchup.'
        : 'Configured moves ranked by relative attack potential. Priority breaks ties.');
      const render = (parent, record) => attackCard(parent, record, result);
      result.attack.ranked.slice(0, 3).forEach(record => render(best, record));
      details(best, 'More configured moves', result.attack.ranked.slice(3), render);
      return;
    }
    if (result.hasTeam) hint(best, result.hasData
      ? 'No configured damaging move can be ranked with the available information.'
      : 'Configured move data is unavailable.');
    generalAttacks(result);
  }

  function defenseCard(parent, entry) {
    const card = row(parent);
    const typeLabel = entry.types.map(title).join('/');
    text(card, 'strong', entry.memberId ? named(entry) + ' · ' + typeLabel : typeLabel);
    if (entry.kind === 'Battle-only form') hint(card, 'Battle-only form assumed active.');
    const impact = entry.checks.map(check => check.move.name + ' ' + format(check) +
      (check.value === 0 ? ' immune' : check.value > 1 ? ' weak' : check.value < 1 ? ' resists' : ' neutral'));
    hint(card, impact.join(' · '));
    const remaining = entry.checks.filter(check => check.value > 1 || check.possibleBypass);
    if (remaining.length) hint(card, 'Remaining risk · ' + remaining.map(check => check.move.name).join(', '));
    const notes = entry.checks.flatMap(check => check.notes.map(effect));
    details(card, 'Ability and move effects', [...new Set(notes)], hint);
  }

  function renderDefense(result) {
    defense.replaceChildren();
    hint(defense, result.threat.known
      ? 'Based on the reported damaging moves. Unreported coverage remains unknown.'
      : 'Based on likely same-type attacks. Other coverage remains unknown.');
    if (result.hasTeam && result.defense.length) {
      result.defense.slice(0, 3).forEach(entry => defenseCard(defense, entry));
      details(defense, 'More team members', result.defense.slice(3), defenseCard);
    } else {
      if (result.hasTeam) hint(defense, 'The team has no members with resolved defensive typings.');
      hint(defense, 'General defensive types');
      result.generalDefense.slice(0, 3).forEach(entry => defenseCard(defense, entry));
    }
  }

  function renderWarnings(result) {
    warnings.replaceChildren();
    const items = [];
    const { opponentAbility, attack, threat } = result;
    const add = (label, message) => items.push([label, message]);
    if (opponentAbility.kind === 'not-applicable') add('Z-A', 'Turn-based abilities and passive effects are outside this assessment.');
    else if (opponentAbility.kind === 'unknown') add('Unknown', 'The opponent’s ability is unknown.');
    else add(title(opponentAbility.kind), 'Opponent ability · ' + opponentAbility.names.map(title).join(', ') +
      (opponentAbility.kind === 'inferred' ? ' (only reviewed eligible slot)'
        : opponentAbility.kind === 'confirmed' ? ' (reported)' : ''));

    const immune = result.general.filter(option => option.raw === 0).map(option => title(option.type));
    if (immune.length) add('Type chart', 'Immune to ' + immune.join(', ') + '.');
    for (const option of result.general) for (const note of option.notes) {
      add(note.kind, title(option.type) + ' ' + format(option) + ' · ' + note.text + '.');
    }
    const blocked = new Map();
    for (const record of attack.blocked) {
      const key = [record.move.id, record.raw, ...record.notes.map(effect)].join('/');
      if (!blocked.has(key)) blocked.set(key, { ...record, names: [] });
      blocked.get(key).names.push(record.entry.name);
    }
    for (const { names, move, raw, notes } of blocked.values()) {
      add('Blocked', names.join(', ') + ' · ' + move.name + ' (raw ×' + raw + '). ' +
        (notes.length ? notes.map(effect).join('. ') + '.' : 'Type immunity.'));
    }
    if (!threat.known) add('Assumption', 'Opponent damaging moves are unknown. Same-type attacks are used as a starting point.');
    if (threat.unresolved.length) add('Unknown coverage', threat.unresolved.join(', ') + ' could not be evaluated in this context.');
    for (const checkMove of threat.threats) {
      const vulnerable = result.defense.filter(entry => entry.checks.some(check => check.move === checkMove &&
        (check.value > 1 || (check.possibleBypass && check.raw > 1))));
      if (vulnerable.length) add(threat.known ? 'Reported coverage' : 'Likely same-type threat',
        checkMove.name + ' can hit ' + vulnerable.map(entry => entry.name).join(', ') + ' super effectively.');
    }
    const list = (label, records) => {
      if (records.length) add(label, [...new Set(records.map(record => record.name))].join(', ') + '.');
    };
    list('Unknown move data', attack.unresolved);
    list('Unverified in this game', attack.unverified);
    list('Effect or power not assessed', attack.unsupported);
    if (result.unresolvedMembers.length) add('Unresolved form', result.unresolvedMembers.join(', ') + '.');
    if (result.gameMask) add('Game context', 'Game-group move evidence can support a move’s presence. Form legality and version-specific damage are unverified.');
    if (result.za) add('Coverage', 'Only the curated Z-A move slice is used. Timing, range, passives and team legality are unverified.');
    const render = (parent, [label, message]) => {
      const item = text(parent, 'p', '', 'universal-advice-warning');
      text(item, 'strong', label + ' · ');
      item.append(message);
    };
    const unique = [...new Map(items.map(item => [item.join('\n'), item])).values()];
    unique.slice(0, 5).forEach(item => render(warnings, item));
    details(warnings, 'More warnings', unique.slice(5), render);
  }

  function update(config) {
    const request = ++run;
    root.hidden = !config;
    if (!config) return;
    const { ruleset, version, current } = config;
    const za = ruleset === 'legends-za';
    status.textContent = 'Loading Battle data…';
    best.replaceChildren();
    defense.replaceChildren();
    warnings.replaceChildren();
    const render = (dataset, loaded) => {
      if (request !== run || !current()) return;
      const result = assistantBattle.evaluate({ ...config, ...dataset, chart, types: Object.keys(colors) });
      status.textContent = !loaded ? 'Battle data unavailable. Showing available type-chart advice.'
        : za ? 'Z-A type-only comparison. Real-time action order and damage are outside this estimate.'
        : 'Relative matchup advice. Field effects, items, and damage rolls are outside this estimate.';
      renderAttack(result);
      renderDefense(result);
      renderWarnings(result);
    };
    readData(version, za).then(data => render(data, true), () => render({}, false));
  }

  return { update, readData, chart };
})();
