const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const manifest = JSON.parse(read('catalog/manifest.json'));
const data = JSON.parse(read(`catalog/battle.${manifest.catalogVersion}.json`));
const models = JSON.parse(read('catalog/' + manifest.index.file));
const context = vm.createContext({});
const legacy = read('app-1.24.5.js');
vm.runInContext(legacy.slice(0, legacy.indexOf('const $=')), context);
vm.runInContext(read('universal-battle.js'), context);
const { engine, typeIds, chart } = vm.runInContext(`({
  engine: assistantBattle,
  typeIds: Object.keys(colors),
  chart: (type, defending) => defending.reduce((total, item) => total * (rules[type]?.[item] ?? 1), 1)
})`, context);
const index = engine.moveIndex(data.moves);
const species = new Map(models.map(([id, , name, forms]) => [id, {
  name, forms: new Map(forms.map(([key, label, ids, kind]) => [key, {
    label, kind, types: ids.map(id => manifest.typeIds[id])
  }]))
}]));

function member(id, moves, options = {}) {
  const formKey = options.formKey || 'base';
  return {
    speciesId: id, formKey, speciesName: species.get(id).name, form: species.get(id).forms.get(formKey),
    moves, ...options
  };
}

function assess(options = {}) {
  const { opponentId = 'rotom', formKey = opponentId === 'rotom' ? 'wash' : 'base', members, ability = '', opposingMoves = [],
    ruleset = 'general', override } = options;
  return engine.evaluate({
    opponent: { speciesId: opponentId, formKey, types: species.get(opponentId).forms.get(formKey).types },
    team: members ? { members } : null, facts: { ability, moves: opposingMoves },
    types: typeIds, chart, ruleset, data, index, ...override
  });
}

const plain = value => JSON.parse(JSON.stringify(value));

test('battle data covers indexed numbered forms with pinned battle metadata', () => {
  assert.equal(data.catalogVersion, manifest.catalogVersion);
  assert.equal(data.sources.pokeapi, manifest.sources.pokeapi.revision);
  assert.equal(data.sources.showdown, manifest.sources.showdown.revision);
  assert.equal(data.moves.length, 920);
  for (const [id, number, , forms] of models) {
    if (number === null) assert.equal(data.profiles[id], undefined);
    else assert.deepEqual(Object.keys(data.profiles[id]).sort(), forms.map(form => form[0]).sort(), id);
  }
});

test('Best Attack uses configured moves, STAB and exact chart multipliers', () => {
  const result = assess({ opponentId: 'gyarados', members: [
    member('magnezone', ['Thunderbolt', 'Flash Cannon', 'thunderbolt']),
    member('arcanine', ['Flamethrower'])
  ] });
  const top = result.attack.ranked[0];
  assert.equal(top.move.name, 'Thunderbolt');
  assert.equal(top.raw, 4);
  assert.equal(top.value, 4);
  assert.equal(top.stab, 1.5);
  assert.ok(!result.attack.ranked.some(record => record.move.id === 'thunder'));
  assert.equal(result.attack.ranked.filter(record => record.move.id === 'thunderbolt').length, 1);
  assert.equal(assess({ opponentId: 'kingdra', members: [member('arcanine', ['Flamethrower'])] })
    .attack.ranked[0].raw, .25);
  assert.equal(assess({ opponentId: 'tangela', members: [member('arcanine', ['Flamethrower'])] })
    .attack.ranked[0].raw, 2);
});

test('power, accuracy, class stats, fixed hits, and priority are used without inventing a damage result', () => {
  const result = assess({ opponentId: 'snorlax', members: [
    member('sylveon', ['Hyper Beam', 'Swift', 'Quick Attack', 'Tackle']),
    member('machamp', ['Double Kick'])
  ] });
  const attacks = result.attack.ranked;
  assert.ok(result.attack.usesStats);
  assert.equal(attacks.find(record => record.move.id === 'double-kick').move.hits, 2);
  assert.ok(attacks.find(record => record.move.id === 'hyper-beam').move.flags.includes('recharge'));
  assert.ok(attacks.find(record => record.move.id === 'hyper-beam').stat >
    attacks.find(record => record.move.id === 'quick-attack').stat);
  assert.ok(attacks.findIndex(record => record.move.id === 'quick-attack') <
    attacks.findIndex(record => record.move.id === 'tackle'));

  const water = assess({ opponentId: 'snorlax', members: [member('vaporeon', ['Hydro Pump', 'Surf'])] });
  assert.deepEqual(plain(water.attack.ranked.map(entry => entry.move.id)), ['surf', 'hydro-pump']);
  const same = assess({ opponentId: 'snorlax', members: [member('porygon-z', ['Tri Attack'], { ability: 'Adaptability' })] });
  assert.equal(same.attack.ranked[0].stab, 2);
});

test('confirmed, inferred, and merely possible immunities preserve the raw chart', () => {
  const steel = [member('excadrill', ['Earthquake', 'Iron Head'])];
  const confirmed = assess({ members: steel, ability: 'Levitate' });
  assert.equal(confirmed.opponentAbility.kind, 'confirmed');
  const earthquake = confirmed.attack.blocked.find(record => record.move.id === 'earthquake');
  assert.equal(earthquake.raw, 2);
  assert.equal(earthquake.value, 0);
  assert.match(earthquake.notes[0].text, /Levitate blocks/);
  const inferred = assess({ members: steel });
  assert.equal(inferred.opponentAbility.kind, 'inferred');
  assert.equal(inferred.attack.blocked[0].notes[0].kind, 'Inferred');

  const possible = assess({ opponentId: 'growlithe', members: [member('charizard', ['Flamethrower'])] });
  assert.equal(possible.opponentAbility.kind, 'possible');
  assert.equal(possible.attack.ranked[0].value, .5);
  assert.equal(possible.attack.ranked[0].notes[0].kind, 'Possible');
  assert.match(possible.attack.ranked[0].notes[0].text, /Flash Fire could block/);
  const bypass = assess({ members: [member('excadrill', ['Earthquake'], { ability: 'Mold Breaker' })] });
  assert.equal(bypass.attack.ranked[0].value, 2);
  assert.match(bypass.attack.ranked[0].notes[0].text, /bypasses Levitate/);
});

test('verified move and type-chart exceptions are kept separate from raw multipliers', () => {
  const freezeDry = assess({ opponentId: 'gyarados', members: [member('lapras', ['Freeze-Dry'])] }).attack.ranked[0];
  assert.equal(freezeDry.raw, 1);
  assert.equal(freezeDry.value, 4);
  assert.equal(freezeDry.notes[0].kind, 'Move effect');

  const scrappy = assess({ opponentId: 'gengar',
    members: [member('sirfetchd', ['Close Combat'], { ability: 'Scrappy' })] }).attack.ranked[0];
  assert.equal(scrappy.raw, 0);
  assert.equal(scrappy.value, .5);
  assert.equal(scrappy.notes[0].kind, 'Confirmed');
});

test('missing, ambiguous, context-dependent and unsupported moves do not get scored as known attacks', () => {
  const result = assess({ members: [member('charizard', ['Invented Move', 'Weather Ball', 'Protect', 'Hydro Vortex'])] });
  assert.equal(result.attack.ranked.length, 0);
  assert.deepEqual(plain(result.attack.unresolved.map(record => record.name)), ['Invented Move', 'Hydro Vortex']);
  assert.deepEqual(plain(result.attack.unsupported.map(record => record.name)), ['Weather Ball']);

  const shield = assess({ ruleset: 'shield', members: [member('pikachu', ['Thunderbolt', 'Electro Drift'])] });
  assert.deepEqual(plain(shield.attack.ranked.map(record => record.move.id)), ['thunderbolt']);
  assert.deepEqual(plain(shield.attack.unverified.map(record => record.name)), ['Electro Drift']);
});

test('defensive switches use known coverage and confirmed ability immunities, independent of their attacks', () => {
  const result = assess({
    opponentId: 'charizard', opposingMoves: ['Ice Beam', 'Earthquake'],
    members: [
      member('garchomp', ['Stone Edge']),
      member('corviknight', []),
      member('rotom', [], { formKey: 'wash', ability: 'Levitate' })
    ]
  });
  assert.equal(result.threat.known, true);
  assert.deepEqual(plain(result.defense.map(entry => entry.name)), ['Rotom', 'Corviknight', 'Garchomp']);
  assert.equal(result.defense[0].checks[1].raw, 2);
  assert.equal(result.defense[0].checks[1].value, 0);
  assert.equal(result.defense[1].checks[1].raw, 0);
  assert.equal(result.defense[2].checks[0].value, 4);
});

test('no-team advice uses attack and defensive types, with explicit same-type and missing-coverage data', () => {
  const result = assess({ opponentId: 'charizard', opposingMoves: ['Unknown attack'] });
  assert.equal(result.hasTeam, false);
  assert.equal(result.general[0].type, 'rock');
  assert.equal(result.general[0].value, 4);
  assert.equal(result.threat.known, false);
  assert.deepEqual(plain(result.threat.threats.map(move => move.type)), ['fire','flying']);
  assert.deepEqual(plain(result.threat.unresolved), ['Unknown attack']);
  assert.equal(result.generalDefense[0].name, 'Rock');
  assert.equal(result.generalDefense[0].worst, .5);

  const known = assess({ opponentId: 'charizard', opposingMoves: ['Ice Beam', 'Protect'] });
  assert.ok(known.threat.known);
  assert.deepEqual(plain(known.threat.threats.map(move => move.id)), ['ice-beam']);
});

test('Z-A uses only the separately sourced move types and excludes turn-based statistics and abilities', () => {
  const zaMoves = engine.zaIndex(JSON.parse(read('za-battle-catalog.json')));
  const result = assess({ ruleset: 'legends-za', ability: 'Levitate', members: [
    member('excadrill', ['Earthquake', 'Weather Ball'])
  ], override: { zaMoves } });
  assert.equal(result.opponentAbility.kind, 'not-applicable');
  assert.equal(result.attack.usesStats, false);
  assert.equal(result.attack.ranked[0].raw, 2);
  assert.equal(result.attack.ranked[0].value, 2);
  assert.equal(result.attack.ranked[0].score, 2);
  assert.deepEqual(plain(result.attack.unresolved.map(record => record.name)), ['Weather Ball']);
});

test('Battle view ignores obsolete data requests after rapid context and mode changes', async () => {
  const nodes = new Map();
  const requests = new Map();
  const makeElement = () => ({
    children: [], textContent: '', style: {},
    append(child) { this.children.push(child); },
    replaceChildren() { this.children.length = 0; }
  });
  function element(id) {
    if (!nodes.has(id)) nodes.set(id, makeElement());
    return nodes.get(id);
  }
  const viewContext = vm.createContext({
    $: element, assistantBattle: engine, title: text => text,
    colors: Object.fromEntries(typeIds.map(type => [type, 'gray'])),
    match: defending => typeIds.map(type => ({ type, value: chart(type, defending) })),
    document: { createElement: makeElement },
    fetch: url => new Promise(resolve => requests.set(url, data => resolve({ ok: true, json: async () => data })))
  });
  vm.runInContext(read('universal-battle-view.js'), viewContext);
  const view = vm.runInContext('assistantBattleView', viewContext);
  const input = {
    version: manifest.catalogVersion, opponent: { speciesId: 'rotom', formKey: 'wash', types: ['electric','water'] },
    team: null, facts: { ability: '', moves: [] }, current: () => true
  };
  const flush = () => new Promise(resolve => setImmediate(resolve));
  view.update({ ...input, ruleset: 'general' });
  view.update({ ...input, ruleset: 'legends-za' });
  requests.get('za-battle-catalog.json')(JSON.parse(read('za-battle-catalog.json')));
  await flush();
  assert.match(element('universalBattleStatus').textContent, /Z-A type-only/);
  requests.get(`catalog/battle.${manifest.catalogVersion}.json`)(data);
  await flush();
  assert.match(element('universalBattleStatus').textContent, /Z-A type-only/);
  view.update({ ...input, ruleset: 'general' });
  view.update(null);
  await flush();
  assert.equal(element('universalBattleAdvice').hidden, true);
  assert.equal(element('universalBattleStatus').textContent, 'Loading Battle data…');
});
