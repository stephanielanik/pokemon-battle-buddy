// Pure Assistant Battle recommendations. The existing game advisors own their rules.
const assistantBattle = (() => {
  const immunities = {
    levitate: 'ground', 'earth-eater': 'ground',
    'water-absorb': 'water', 'storm-drain': 'water', 'dry-skin': 'water',
    'volt-absorb': 'electric', 'lightning-rod': 'electric', 'motor-drive': 'electric',
    'flash-fire': 'fire', 'well-baked-body': 'fire', 'sap-sipper': 'grass'
  };
  const ignoreAbilities = new Set(['mold-breaker', 'teravolt', 'turboblaze']);
  const ignoredByShield = new Set(['earth-eater', 'well-baked-body', 'minds-eye']);
  const normalize = value => value.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
  const title = value => value.replace(/-/g, ' ').replace(/\b\w/g, char => char.toUpperCase());
  const normalizeAbility = name => name.trim().toLowerCase().replace(/['’]/g, '').replace(/\s+/g, '-');

  function moveIndex(rows) {
    const byId = new Map(), byName = new Map();
    for (const [id, name, type, category, power, accuracy, priority, gameMask, hits, flags] of rows) {
      const move = { id, name, type, category, power, accuracy, priority, gameMask, hits, flags };
      byId.set(id, move);
      const key = normalize(name);
      byName.set(key, byName.has(key) ? null : move);
    }
    return text => {
      const key = text.trim().toLowerCase();
      // Exact provider IDs resolve explicit variants. Ambiguous display names do not.
      return byId.get(key) || byName.get(normalize(key)) || null;
    };
  }

  function abilityState(recorded, slots, speciesId, ruleset) {
    if (ruleset === 'legends-za') return { kind: 'not-applicable', names: [] };
    if (recorded) return { kind: 'confirmed', names: [normalizeAbility(recorded)] };
    const names = [...new Set(slots || [])].filter(name => ruleset !== 'shield' || !ignoredByShield.has(name));
    // Rotom's represented forms have one reviewed eligible ability in these contexts.
    // A lone row for another species is not proof of complete eligible slots.
    if (speciesId === 'rotom' && names.length === 1 && names[0] === 'levitate') return { kind: 'inferred', names };
    return { kind: names.length ? 'possible' : 'unknown', names };
  }

  function effectiveness(move, defending, attacker, defender, chart, ruleset) {
    const raw = chart(move.type, defending);
    let value = raw;
    const notes = [];
    const certain = ability => ['confirmed', 'inferred'].includes(ability.kind);
    const attackerAbility = certain(attacker) ? attacker.names[0] : null;

    if (ruleset !== 'legends-za') {
      if (move.id === 'freeze-dry' && defending.includes('water')) {
        value = 2 * chart('ice', defending.filter(type => type !== 'water'));
        notes.push({ kind: 'Move effect', text: 'Freeze-Dry hits Water super effectively' });
      } else if (move.id === 'flying-press') {
        value *= chart('flying', defending);
        notes.push({ kind: 'Move effect', text: 'Flying Press also applies Flying effectiveness' });
      }
      if (['scrappy', 'minds-eye'].includes(attackerAbility) &&
          !(ruleset === 'shield' && attackerAbility === 'minds-eye') &&
          ['normal', 'fighting'].includes(move.type) && defending.includes('ghost')) {
        value = chart(move.type, defending.filter(type => type !== 'ghost'));
        if (move.id === 'flying-press') value *= chart('flying', defending);
        notes.push({ kind: title(attacker.kind), text: title(attackerAbility) + ' bypasses the Ghost immunity' });
      }
    }

    const blockers = value > 0 ? defender.names.filter(name =>
      !(ruleset === 'shield' && ignoredByShield.has(name)) &&
      (immunities[name] === move.type || (name === 'wonder-guard' && value <= 1))) : [];
    let possibleBypass = false;
    if (blockers.length) {
      const label = blockers.map(title).join(' or ');
      if (ignoreAbilities.has(attackerAbility)) {
        notes.push({ kind: title(attacker.kind), text: title(attackerAbility) + ' bypasses ' + label });
      } else if (certain(defender)) {
        possibleBypass = attacker.kind === 'possible' && attacker.names.some(name => ignoreAbilities.has(name));
        value = 0;
        notes.push({ kind: title(defender.kind), text: label + ' blocks this attack while the ability applies' });
        if (possibleBypass) notes.push({ kind: 'Possible', text: 'An opposing ability may bypass this immunity' });
      } else {
        notes.push({ kind: 'Possible', text: label + ' could block this attack' });
      }
    }
    return { raw, value, notes, possibleBypass };
  }

  const unknown = { kind: 'unknown', names: [] };

  function incomingThreats(facts, opponent, findMove, gameMask, ruleset) {
    const unresolved = [], threats = [];
    for (const name of new Set(facts.moves)) {
      const move = findMove(name);
      if (!move || move.flags.includes('variable-type') || move.flags.includes('special-context') ||
          (gameMask && !(move.gameMask & gameMask))) {
        unresolved.push(name);
      } else if (move.category !== 'status') {
        threats.push(move);
      }
    }
    return {
      known: threats.length > 0,
      unresolved,
      threats: threats.length ? threats : opponent.types.map(type => ({ type, name: title(type) }))
    };
  }

  function defensiveOptions(entries, threat, opponentAbility, ruleset, chart) {
    return entries.map(entry => {
      const checks = threat.threats.map(move => ({
        move,
        ...effectiveness(move, entry.types, opponentAbility, entry.ability, chart, ruleset)
      }));
      const risks = checks.map(check => check.possibleBypass ? Math.max(check.raw, check.value) : check.value);
      return { ...entry, checks, worst: Math.max(...risks), total: risks.reduce((sum, value) => sum + value, 0) };
    }).sort((a, b) => a.worst - b.worst || a.total - b.total);
  }

  function scoreAttacks(entries, opponent, opponentAbility, findMove, chart, ruleset, gameMask) {
    const ranked = [], blocked = [], unresolved = [], unverified = [], unsupported = [];
    for (const entry of entries) {
      const seen = new Set();
      for (const name of new Set(entry.moves.filter(Boolean))) {
        const move = findMove(name);
        if (!move) {
          unresolved.push({ entry, name });
          continue;
        }
        if (seen.has(move.id)) continue;
        seen.add(move.id);
        if (move.category === 'status') continue;
        if (gameMask && !(move.gameMask & gameMask)) {
          unverified.push({ entry, name: move.name });
          continue;
        }
        if (move.flags.some(flag => ['variable-type', 'special-context'].includes(flag))) {
          unsupported.push({ entry, name: move.name });
          continue;
        }
        const check = effectiveness(move, opponent.types, entry.ability, opponentAbility, chart, ruleset);
        const record = { entry, move, ...check };
        if (check.value === 0) {
          blocked.push(record);
          continue;
        }
        if (ruleset === 'legends-za') {
          // Only sourced Z-A move types, separated from turn-based heuristics.
          ranked.push({ ...record, score: check.value, stab: false });
          continue;
        }
        if (!Number.isFinite(move.power) || move.power <= 0 || move.accuracy == null ||
            move.flags.includes('conditional')) {
          unsupported.push({ entry, name: move.name });
          continue;
        }
        const stab = entry.types.includes(move.type)
          ? (['confirmed', 'inferred'].includes(entry.ability.kind) && entry.ability.names.includes('adaptability') ? 2 : 1.5)
          : 1;
        const accuracy = move.accuracy === 'always' ? 1 : move.accuracy / 100;
        const stat = move.category === 'physical' ? entry.attack : entry.specialAttack;
        const actionCost = move.flags.includes('recharge') ? 2 : 1;
        const impact = move.power * move.hits * stab * accuracy * check.value / actionCost;
        ranked.push({ ...record, score: impact, stab, stat });
      }
    }
    const usesStats = ruleset !== 'legends-za' && ranked.length > 0 &&
      ranked.every(record => Number.isFinite(record.stat) && record.stat > 0);
    if (usesStats) for (const record of ranked) record.score *= record.stat;
    ranked.sort((a, b) => b.score - a.score ||
      (ruleset !== 'legends-za' ? (b.move.priority ?? 0) - (a.move.priority ?? 0) : 0));
    return { ranked, blocked, unresolved, unverified, unsupported, usesStats };
  }

  function evaluate({ opponent, team, facts, ruleset, types, chart, data, index, zaMoves }) {
    const gameMask = data?.gameMask?.[ruleset] || 0;
    const za = ruleset === 'legends-za';
    const findMove = za ? (name => zaMoves?.get(normalize(name))) : index || (() => null);
    const opponentProfile = data?.profiles[opponent.speciesId]?.[opponent.formKey];
    const opponentAbility = abilityState(facts.ability, opponentProfile?.[2], opponent.speciesId, ruleset);
    const entries = [];
    const unresolvedMembers = [];
    for (const member of team?.members || []) {
      const form = member.form;
      if (!form) {
        unresolvedMembers.push(member.nickname || member.copiedFrom?.name || member.speciesId || 'Pokémon');
        continue;
      }
      const profile = data?.profiles[member.speciesId]?.[member.formKey];
      entries.push({
        memberId: member.memberId,
        name: member.nickname ? member.nickname + ' · ' + member.speciesName : member.speciesName,
        formLabel: form.label, kind: form.kind, types: form.types, moves: member.moves,
        attack: profile?.[0], specialAttack: profile?.[1],
        ability: abilityState(member.ability, profile?.[2], member.speciesId, ruleset)
      });
    }
    const attack = scoreAttacks(entries, opponent, opponentAbility, findMove, chart, ruleset, gameMask);
    const general = types.map(type => ({
      type, ...effectiveness({ type }, opponent.types, unknown, opponentAbility, chart, ruleset)
    })).sort((a, b) => b.value - a.value);
    const threat = incomingThreats(facts, opponent, findMove, gameMask, ruleset);
    const defense = defensiveOptions(entries, threat, opponentAbility, ruleset, chart);
    const generalDefense = defensiveOptions(types.map(type => ({ name: title(type), types: [type], ability: unknown })),
      threat, opponentAbility, ruleset, chart);
    return { attack, general, defense, generalDefense, threat, opponentAbility, unresolvedMembers,
      gameMask, za, hasTeam: Boolean(team), hasData: Boolean(za ? zaMoves : data) };
  }

  function zaIndex(catalog) {
    const moves = new Map();
    for (const move of catalog.moves) {
      if (move.dataStatus !== 'source-checked' || !move.sourceUrl ||
          !['physical', 'special', 'status'].includes(move.category)) continue;
      moves.set(normalize(move.name), { id: move.id, name: move.name, type: move.type, category: move.category, flags: [] });
    }
    return moves;
  }

  return { evaluate, moveIndex, zaIndex, abilityState, effectiveness };
})();
