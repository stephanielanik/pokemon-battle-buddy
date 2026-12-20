// Catch assessments use the shared type chart, but do not use Battle's relative attack score.
const assistantCatch = (() => {
  const floor = 'HP-floor move';
  const low = 'Low estimated risk';
  const unknown = 'KO risk unknown';
  const avoid = 'Avoid';
  const floorMoves = new Set(['false-swipe', 'hold-back']);
  const fixedLevel = new Set(['seismic-toss', 'night-shade']);
  const statusMoves = {
    spore: 'Sleep', 'sleep-powder': 'Sleep', hypnosis: 'Sleep', sing: 'Sleep',
    'lovely-kiss': 'Sleep', yawn: 'Delayed sleep',
    'thunder-wave': 'Paralysis', 'stun-spore': 'Paralysis', glare: 'Paralysis'
  };
  const powder = new Set(['spore', 'sleep-powder', 'stun-spore']);
  const abilityBypass = new Set(['mold-breaker', 'teravolt', 'turboblaze']);
  const moveHazards = {
    ohko: 'Can knock out the target in one hit.',
    'self-faint': 'Can cause the user to faint.',
    'user-damage': 'Can damage the user, including on a missed attack.',
    recoil: 'Recoil can knock out the user.',
    'multi-hit': 'Multiple hits can exceed the target’s remaining HP.',
    poison: 'Poison can take the target’s remaining HP.',
    burn: 'Burn can take the target’s remaining HP.',
    confusion: 'The target can knock itself out in confusion.',
    residual: 'Delayed or ongoing effects can knock out the target.',
    'fixed-or-variable-damage': 'Fixed or variable damage needs a verified bound and current HP.'
  };
  const opponentHazards = {
    aftermath: 'Aftermath can hurt your attacker if it knocks out the target with contact.',
    'rough-skin': 'Rough Skin can damage your Pokémon on contact.',
    'iron-barbs': 'Iron Barbs can damage your Pokémon on contact.',
    'effect-spore': 'Effect Spore can inflict status on your Pokémon on contact.',
    'cursed-body': 'Cursed Body can disable the move that hit the target.',
    'poison-heal': 'Poison Heal can restore the target’s HP instead of poison damage.',
    'shed-skin': 'Shed Skin can remove a status condition.',
    hydration: 'Hydration can remove status in rain.',
    'emergency-exit': 'Emergency Exit can force the target to leave at low HP.',
    'wimp-out': 'Wimp Out can force the target to leave at low HP.',
    'dry-skin': 'Dry Skin can cost the target HP in harsh sunlight.',
    'solar-power': 'Solar Power can cost the target HP in harsh sunlight.',
    'magic-guard': 'Magic Guard can prevent indirect damage.'
  };
  // Reviewed separately from the turn-based data. Accuracy is the listed base value.
  const zaMoves = {
    'false-swipe': { type: 'normal', category: 'physical', power: 40, accuracy: 100 },
    spore: { type: 'grass', category: 'status', accuracy: 100, status: 'Drowsiness' },
    'sleep-powder': { type: 'grass', category: 'status', accuracy: 100, status: 'Drowsiness' },
    'thunder-wave': { type: 'electric', category: 'status', accuracy: 100, status: 'Paralysis' },
    'perish-song': { type: 'normal', category: 'status', hazards: ['residual'] }
  };
  const key = name => name.trim().toLowerCase().replace(/['’]/g, '').replace(/\s+/g, '-');
  const title = name => name.replace(/-/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase());
  const certain = ability => ['confirmed', 'inferred'].includes(ability.kind);
  const unknownAbility = { kind: 'unknown', names: [] };

  function currentStatus(status) {
    if (/^(none|healthy|no status|no condition|clear)$/i.test(status)) return '';
    return status;
  }

  function statusAssessment(id, effect, target, attacker, chart, za) {
    if (target.status && !/^confus/i.test(target.status)) {
      return { label: avoid, reason: 'The target already has a reported status (' + target.status + ').' };
    }
    if (za) return {
      label: 'Eligibility unknown',
      reason: 'Verified Z-A effect. Target eligibility and capture benefit are unverified here.'
    };
    const sleep = effect.includes('sleep') || effect === 'Sleep';
    if (powder.has(id) && target.types.includes('grass')) {
      return { label: avoid, reason: 'Grass types are immune to powder moves.' };
    }
    if (effect === 'Paralysis' && target.types.includes('electric')) {
      return { label: avoid, reason: 'Electric types cannot be paralyzed under these rules.' };
    }
    if (id === 'thunder-wave' && chart('electric', target.types) === 0) {
      return { label: avoid, reason: 'Ground typing blocks Thunder Wave (×0).' };
    }
    const blockers = ['good-as-gold', 'purifying-salt', 'comatose'];
    if (sleep) blockers.push('insomnia', 'vital-spirit', 'sweet-veil');
    if (effect === 'Paralysis') blockers.push('limber');
    if (powder.has(id)) blockers.push('overcoat', 'sap-sipper');
    if (id === 'sing') blockers.push('soundproof');
    if (id === 'thunder-wave') blockers.push('volt-absorb', 'lightning-rod', 'motor-drive');
    const matches = target.ability.names.filter(name => blockers.includes(name) &&
      !(certain(attacker) && abilityBypass.has(attacker.names[0])));
    if (matches.length && certain(target.ability)) {
      return { label: avoid, reason: title(target.ability.kind) + ' ' + matches.map(title).join(', ') + ' blocks this status.' };
    }
    const conditions = ['leaf-guard', 'shields-down', 'flower-veil'];
    const conditional = target.ability.names.filter(name => conditions.includes(name));
    const possible = [...matches, ...conditional];
    if (possible.length) return {
      label: 'Conditional', reason: possible.map(title).join(', ') + ' may prevent this status under applicable conditions.'
    };
    if (target.ability.kind === 'unknown') return {
      label: 'Eligibility unknown', reason: 'No reviewed type immunity applies. The target’s ability is unknown.'
    };
    return {
      label: effect, reason: id === 'yawn' ? 'Can induce sleep after a delay. Check the target’s status again before it resolves.'
        : 'No reviewed type or ability restriction found. Items and field effects can still interfere.'
    };
  }

  function assessDamage(move, member, target, context) {
    const { chart, za, ruleset, hazardCodes } = context;
    const effect = assistantBattle.effectiveness(move, target.types, member.ability, target.ability, chart, ruleset);
    const flags = move.flags || [];
    const hazards = [...hazardCodes, ...flags.filter(flag => flag === 'recoil')];
    const stat = move.category === 'physical' ? member.profile?.[0] : member.profile?.[1];
    const stab = !za && member.types.includes(move.type);
    const notes = effect.notes.map(note => note.kind + ' · ' + note.text + '.');
    const base = { effect, stat, stab, notes, label: unknown, flagged: false };
    if (flags.includes('variable-type')) {
      return { ...base, effect: null, flagged: true, reason: 'Move type can change; the matchup and damage are unverified.' };
    }
    if (effect.value === 0) {
      const possibleGhostBypass = effect.raw === 0 && target.types.includes('ghost') &&
        ['normal', 'fighting'].includes(move.type) && member.ability.kind === 'possible' &&
        member.ability.names.some(name => name === 'scrappy' || (name === 'minds-eye' && ruleset !== 'shield'));
      if (effect.possibleBypass || possibleGhostBypass) return {
        ...base, flagged: true, reason: 'The move is normally blocked. A possible ability could bypass the immunity.'
      };
      return { ...base, label: avoid, flagged: true, reason: 'This move is blocked under the recorded matchup (×0).' };
    }
    if (floorMoves.has(move.id)) return {
      ...base, label: floor,
      reason: 'Leaves the target with at least 1 HP when it successfully deals direct damage. Other damage can still knock it out.' +
        (move.id === 'hold-back' ? ' Event move; verify availability in your game.' : '')
    };

    for (const hazard of hazards) notes.push(moveHazards[hazard]);
    if (hazards.includes('ohko') && member.level && target.level && member.level < target.level) {
      notes.push('The user is below the reported opponent level, so this one-hit KO move fails under modern turn-based rules.');
    }
    const serious = hazards.some(hazard => ['ohko', 'self-faint', 'poison', 'burn', 'confusion', 'residual'].includes(hazard));
    if (serious) return { ...base, label: avoid, flagged: true, reason: 'The move has an effect that can defeat the target or your Pokémon.' };
    if (za) return { ...base, reason: 'A verified real-time damage bound is unavailable.' };
    if (target.hp?.kind === 'exact' && target.hp.value === 1 && move.power > 0 &&
        !flags.includes('conditional') && !flags.includes('special-context')) {
      return { ...base, label: avoid, flagged: true, reason: 'The target has 1 HP. Any positive damage can knock it out.' };
    }
    if (fixedLevel.has(move.id) && member.level && target.hp?.kind === 'exact' &&
        member.ability.kind !== 'unknown' && !member.ability.names.includes('parental-bond')) {
      const bound = member.level;
      if (target.hp.value <= bound) return {
        ...base, label: avoid, flagged: true, reason: 'On a hit, ' + bound + ' HP of fixed damage can knock out this target.'
      };
      return {
        ...base, label: low,
        reason: 'Maximum direct damage is ' + bound + ' HP on a hit. The target has ' + target.hp.value + ' HP; other damage still matters.'
      };
    }
    const powerRisk = move.power >= 100 ? 'High base power.' : '';
    const typeRisk = effect.value > 1 ? 'Super-effective damage.' : '';
    const variable = flags.some(flag => ['conditional', 'special-context'].includes(flag));
    if (variable) notes.push('Damage or eligibility varies with battle conditions.');
    if (powerRisk) notes.push(powerRisk);
    if (typeRisk) notes.push(typeRisk);
    const reason = target.hp?.kind === 'percent' ? 'Estimated HP is not an exact HP value for comparing damage.'
      : !target.hp ? 'Current HP is unknown.'
      : fixedLevel.has(move.id) && !member.level ? 'The user’s level is needed for this fixed-damage move.'
      : 'No validated damage bound is available with the recorded stats and effects.';
    return { ...base, flagged: Boolean(hazards.length || variable || powerRisk || typeRisk), reason };
  }

  function evaluate({ opponent, team, facts, ruleset, chart, data, index, zaMoves: sharedZaMoves }) {
    const za = ruleset === 'legends-za';
    const profile = (speciesId, formKey) => data?.profiles?.[speciesId]?.[formKey];
    const gameMask = data?.gameMask?.[ruleset] || 0;
    const findMove = name => {
      if (!za) return index?.(name);
      const id = key(name);
      const reviewed = zaMoves[id];
      return reviewed ? { id, name: title(id), ...reviewed } : sharedZaMoves?.get(id.replace(/[^a-z0-9]/g, ''));
    };
    const target = {
      ...opponent, ...facts, status: currentStatus(facts.status),
      ability: assistantBattle.abilityState(facts.ability, profile(opponent.speciesId, opponent.formKey)?.[2],
        opponent.speciesId, ruleset)
    };
    const weakening = [], statuses = [], cautions = [], warnings = [];
    const warn = (label, message) => warnings.push({ label, message });
    const record = (member, name) => {
      const move = findMove(name);
      const registered = member.name ? member.name + ' · ' + name : name;
      if (gameMask && move?.id === 'return') {
        warn('Unavailable in this game', registered + ' cannot be selected in battle.');
        return null;
      }
      if (!move) {
        if (member.name) warn(za ? 'Unverified in Z-A' : 'Unknown move data', registered + ' could not be evaluated.');
        return null;
      }
      if (gameMask && !(move.gameMask & gameMask)) {
        if (member.name) warn('Game availability', registered + ' is not verified for this game. Missing evidence does not confirm unavailability.');
        return null;
      }
      const hazardCodes = za ? move.hazards || [] : data?.catchEffects?.[move.id] || [];
      const status = za ? move.status : statusMoves[move.id];
      const row = { move, member, notes: [] };
      if (status) return { ...row, status, ...statusAssessment(move.id, status, target, member.ability, chart, za) };
      if (move.category === 'status') {
        if (hazardCodes.length) return { ...row, label: avoid, flagged: true,
          reason: 'This status move can create a catching hazard.', notes: hazardCodes.map(code => moveHazards[code]) };
        if (member.name) warn('Status effect unverified', registered + ' is outside the reviewed catching effects.');
        return null;
      }
      return { ...row, ...assessDamage(move, member, target, { chart, za, ruleset, hazardCodes }) };
    };

    for (const member of team?.members || []) {
      const name = member.nickname || member.speciesName || member.speciesId || 'Pokémon';
      if (!member.form?.types.length) {
        warn('Unresolved form', name + ' has no resolved form.');
        continue;
      }
      const stats = profile(member.speciesId, member.formKey);
      const entry = {
        name, form: member.form.label, level: member.level, types: member.form.types, profile: stats,
        ability: assistantBattle.abilityState(member.ability, stats?.[2], member.speciesId, ruleset)
      };
      for (const name of member.moves) {
        const row = record(entry, name);
        if (!row) continue;
        if (row.label === avoid || row.flagged) cautions.push(row);
        if (row.label !== avoid) {
          if (row.status) statuses.push(row);
          else if (!row.flagged || row.label === floor || row.label === low) weakening.push(row);
        }
      }
    }
    const rank = row => row.label === floor ? 0 : row.label === low ? 1 : 2;
    const accuracy = row => row.move.accuracy === 'always' ? 101 : row.move.accuracy ?? 0;
    weakening.sort((a, b) => rank(a) - rank(b) || accuracy(b) - accuracy(a));
    const statusRank = row => row.label === row.status ? (row.status === 'Delayed sleep' ? 1 : 0) : 2;
    statuses.sort((a, b) => statusRank(a) - statusRank(b) || accuracy(b) - accuracy(a));

    if (za) warn('Z-A', 'Real-time damage and passive effects are outside this assessment. Lowering HP can help, and you can throw a Poké Ball without attacking.');
    if (!target.hp) warn('Current HP unknown', 'Ordinary damage cannot be compared with the target’s remaining HP.');
    else if (target.hp.kind === 'percent') warn('Estimated HP', target.hp.value + '% reported. Exact current HP is unknown.');
    else warn('Reported HP', target.hp.value + ' HP remains.');
    if (target.level) warn('Reported level', 'Opponent level ' + target.level + '.');
    if (!za && /poison|burn|confus|psn|tox|brn/i.test(target.status)) {
      warn('Reported status', target.status + ' can cause HP loss or self-damage. Even a 1 HP floor does not prevent a later knockout.');
    }
    if (!za) {
      const state = target.ability;
      warn(title(state.kind), state.names.length ? 'Opponent ability · ' + state.names.map(title).join(', ') + '.'
        : 'Opponent ability is unknown.');
      for (const name of state.names) {
        if (opponentHazards[name]) warn(title(state.kind), opponentHazards[name]);
      }
    }
    for (const name of facts.moves) {
      const move = findMove(name);
      if (!move || (gameMask && !(move.gameMask & gameMask))) {
        warn('Reported move unverified', name + ' could not be evaluated in this game context.');
        continue;
      }
      const effects = za ? move.hazards || [] : data?.catchEffects?.[move.id] || [];
      const risks = effects.filter(code => ['self-faint', 'residual', 'user-damage'].includes(code));
      if (move.flags?.includes('recoil')) risks.push('recoil');
      if (risks.length) warn('Reported opponent move', move.name + ' · ' + risks.map(code => moveHazards[code]).join(' '));
    }
    if (target.types.includes('ghost')) warn('Type immunity', 'Ghost typing blocks ordinary False Swipe (×0).' +
      (za ? '' : ' A verified bypass such as Scrappy can change this in supported turn-based games.'));
    const immune = ['normal','fire','water','electric','grass','ice','fighting','poison','ground',
      'flying','psychic','bug','rock','ghost','dragon','dark','steel','fairy'].filter(type => chart(type, target.types) === 0);
    if (immune.length) warn('Type chart', 'Immune to ' + immune.map(title).join(', ') + '.');
    if (!za) warn('Residual damage', 'Check weather, field effects, and the target’s moves before leaving it at very low HP.');
    const noHp = target.hp?.kind === 'exact' && target.hp.value === 0;
    if (noHp) {
      warn('Reported HP', za ? 'The target is at 0 HP. If it remains available to catch, throw a Poké Ball promptly.'
        : 'The target is at 0 HP. Check its current HP before choosing another move.');
      weakening.length = statuses.length = 0;
    }
    const generalMember = { types: [], ability: unknownAbility };
    const generalFloor = noHp ? [] : ['False Swipe', 'Hold Back']
      .map(name => record(generalMember, name)).filter(Boolean);
    const generalStatus = (za ? ['Spore', 'Thunder Wave'] : ['Spore', 'Hypnosis', 'Thunder Wave', 'Glare'])
      .map(name => record(generalMember, name)).filter(row => row && row.label !== avoid);
    return { weakening, statuses, cautions, warnings, generalFloor,
      generalStatus: noHp ? [] : generalStatus, hasTeam: Boolean(team), za };
  }
  return { evaluate };
})();
