const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const manifest = JSON.parse(read('catalog/manifest.json'));
const data = JSON.parse(read('catalog/battle.' + manifest.catalogVersion + '.json'));
const za = JSON.parse(read('za-battle-catalog.json'));
const models = new Map(JSON.parse(read('catalog/' + manifest.index.file)).map(row => [row[0], row]));
const ctx = vm.createContext({});
const legacy = read('app-1.24.5.js');
vm.runInContext(legacy.slice(0, legacy.indexOf('const $=')), ctx);
for (const file of ['universal-battle.js', 'universal-catch.js']) vm.runInContext(read(file), ctx);
const { battle, engine, chart } = vm.runInContext(`({
  battle: assistantBattle, engine: assistantCatch,
  chart: (type, defending) => defending.reduce((total, item) => total * (rules[type]?.[item] ?? 1), 1)
})`, ctx);
const index = battle.moveIndex(data.moves);

function form(speciesId, formKey = 'base') {
  const [, , name, forms] = models.get(speciesId);
  const [, label, types] = forms.find(row => row[0] === formKey);
  return { name, label, types: types.map(id => manifest.typeIds[id]) };
}

function member(speciesId, moves, fields = {}) {
  const formKey = fields.formKey || 'base';
  const resolved = form(speciesId, formKey);
  return { speciesId, formKey, form: resolved, speciesName: resolved.name, level: null, ability: '', moves, ...fields };
}

function config({ id = 'eevee', formKey = 'base', members, ruleset = 'general', facts, ...overrides } = {}) {
  return {
    opponent: { speciesId: id, formKey, types: form(id, formKey).types },
    team: members ? { members } : null,
    facts: { hp: null, level: null, moves: [], ability: '', status: '', ...facts },
    ruleset, chart, data, index, zaMoves: battle.zaIndex(za), ...overrides
  };
}

const assess = options => engine.evaluate(config(options));
const ids = rows => Array.from(rows, row => row.move.id);
const warning = result => Array.from(result.warnings, row => row.label + ' ' + row.message).join(' ');

test('False Swipe and Hold Back are HP-floor moves with conditional direct-hit wording', () => {
  const result = assess({ members: [member('scyther', ['Quick Attack', 'False Swipe', 'Hold Back'])] });
  assert.deepEqual(ids(result.weakening), ['false-swipe', 'hold-back', 'quick-attack']);
  for (const row of result.weakening.slice(0, 2)) {
    assert.equal(row.label, 'HP-floor move');
    assert.match(row.reason, /at least 1 HP.*direct damage/);
    assert.match(row.reason, /Other damage can still knock it out/);
  }
  for (const ruleset of ['shield', 'scarlet-violet']) {
    const scoped = assess({ ruleset, members: [member('scyther', ['False Swipe', 'Hold Back', 'Return'])] });
    assert.deepEqual(ids(scoped.weakening), ['false-swipe']);
    assert.match(warning(scoped), /Hold Back is not verified/);
    assert.match(warning(scoped), /Unavailable in this game Scyther · Return/);
  }
});

test('Ghost immunity is explicit; Scrappy and Mind’s Eye must be known in eligible contexts', () => {
  const evaluate = (ability, ruleset = 'general') => assess({
    id: 'gengar', ruleset, members: [member('scyther', ['False Swipe'], { ability })]
  });
  const blocked = evaluate('Technician');
  assert.equal(blocked.cautions[0].label, 'Avoid');
  assert.equal(blocked.cautions[0].effect.raw, 0);
  assert.match(warning(blocked), /Ghost typing blocks ordinary False Swipe/);
  for (const [ability, game] of [['Scrappy', 'shield'], ["Mind’s Eye", 'scarlet-violet']]) {
    const [result] = evaluate(ability, game).weakening;
    assert.equal(result.label, 'HP-floor move');
    assert.equal(result.effect.raw, 0);
    assert.equal(result.effect.value, 1);
    assert.match(result.notes.join(' '), /Confirmed.*bypasses the Ghost immunity/);
  }
  assert.equal(evaluate("Mind's Eye", 'shield').weakening.length, 0);
  const possible = assess({ id: 'gengar', members: [member('sirfetchd', ['False Swipe'])] });
  assert.equal(possible.cautions[0].label, 'KO risk unknown');
  assert.match(possible.cautions[0].reason, /possible ability/);
  assert.equal(assess({ id: 'shedinja', facts: { ability: 'Wonder Guard' },
    members: [member('sirfetchd', ['False Swipe'], { ability: 'Scrappy' })] }).cautions[0].effect.value, 0);
});

test('resistance, high power and STAB do not make a damage prediction', () => {
  const resisted = assess({ id: 'kingdra', members: [member('arcanine', ['Flame Charge'])] }).weakening[0];
  assert.equal(resisted.effect.raw, 0.25);
  assert.equal(resisted.label, 'KO risk unknown');
  assert.equal(resisted.stab, true);
  assert.ok(resisted.stat > 0);
  const risky = assess({ id: 'gyarados', members: [member('pikachu', ['Thunder', 'Thunderbolt'])] });
  assert.equal(risky.cautions[0].effect.value, 4);
  assert.deepEqual(ids(risky.weakening), []);
  assert.match(risky.cautions[0].notes.join(' '), /High base power.*Super-effective/);
});

test('validated fixed damage compares exact HP and does not substitute opponent level for the user’s', () => {
  const matchup = (value, kind = 'exact', level = 20) => assess({
    id: 'chansey', ruleset: 'shield', facts: { hp: { kind, value }, level: 80 },
    members: [member('machamp', ['Seismic Toss'], { level, ability: 'No Guard' })]
  });
  const high = matchup(30);
  assert.equal(high.weakening[0].label, 'Low estimated risk');
  assert.match(high.weakening[0].reason, /20 HP on a hit.*30 HP/);
  assert.deepEqual(ids(high.cautions), []);
  assert.equal(matchup(20).cautions[0].label, 'Avoid');
  assert.equal(matchup(1).cautions[0].label, 'Avoid');
  assert.equal(matchup(30, 'percent').cautions[0].label, 'KO risk unknown');
  assert.match(warning(matchup(30, 'percent')), /30% reported/);
  assert.match(matchup(30, 'exact', null).cautions[0].reason, /user’s level/);
  const hit = assess({ id: 'gengar', facts: { hp: { kind: 'exact', value: 50 } },
    members: [member('duskull', ['Night Shade'], { level: 20 })] }).weakening[0];
  assert.equal(hit.label, 'Low estimated risk');
  assert.match(hit.reason, /20 HP/);
  const extraHit = assess({ id: 'gengar', facts: { hp: { kind: 'exact', value: 30 } },
    members: [member('duskull', ['Night Shade'], { level: 20, ability: 'Parental Bond' })] });
  assert.equal(extraHit.cautions[0].label, 'KO risk unknown');
});

test('known 1 HP and zero HP are distinct; estimates are never treated as exact HP', () => {
  const matchup = (kind, value) => assess({
    facts: { hp: { kind, value } }, members: [member('scyther', ['Quick Attack', 'False Swipe'])]
  });
  assert.match(matchup('exact', 1).cautions[0].reason, /1 HP/);
  assert.equal(matchup('percent', 1).weakening[1].label, 'KO risk unknown');
  assert.equal(matchup('exact', 1).weakening[0].label, 'HP-floor move');
  assert.equal(matchup('exact', 0).weakening.length, 0);
  assert.equal(matchup('exact', 0).generalFloor.length, 0);
  assert.equal(matchup('percent', 0).weakening[0].label, 'HP-floor move');
});

test('multi-hit, recoil, variable damage and one-hit KO moves are flagged with distinct reasons', () => {
  const result = assess({ id: 'snorlax', facts: { level: 55 }, members: [
    member('rhydon', ['Rock Blast', 'Take Down', 'Fissure', 'Super Fang'], { level: 40 }),
    member('charizard', ['Weather Ball', 'Flare Blitz', 'Flamethrower'])
  ] });
  const get = id => result.cautions.find(row => row.move.id === id);
  assert.match(get('rock-blast').notes.join(' '), /Multiple hits/);
  assert.match(get('take-down').notes.join(' '), /Recoil can knock out the user/);
  assert.match(get('super-fang').notes.join(' '), /Fixed or variable/);
  assert.equal(get('super-fang').label, 'KO risk unknown');
  assert.match(get('weather-ball').reason, /type can change/);
  assert.equal(get('weather-ball').effect, null);
  assert.equal(get('fissure').label, 'Avoid');
  assert.match(get('fissure').notes.join(' '), /below the reported opponent level/);
  assert.match(get('flamethrower').notes.join(' '), /Burn can take/);
});

test('residual, burn, poison, confusion and reported opponent recoil are surfaced', () => {
  const result = assess({ id: 'arcanine', facts: { status: 'Burned', moves: ['Flare Blitz', 'Perish Song'] }, members: [
    member('umbreon', ['Toxic', 'Will-O-Wisp', 'Confuse Ray', 'Perish Song']),
    member('scyther', ['False Swipe'])
  ] });
  assert.deepEqual(ids(result.cautions), ['toxic', 'will-o-wisp', 'confuse-ray', 'perish-song']);
  assert.match(result.cautions.map(row => row.notes.join(' ')).join(' '), /Poison.*Burn.*confusion.*Delayed/);
  assert.match(warning(result), /Reported status Burned.*1 HP floor/);
  assert.match(warning(result), /Reported opponent move Flare Blitz.*Recoil/);
  assert.match(warning(result), /Reported opponent move Perish Song.*Delayed/);
  assert.match(warning(result), /Possible Opponent ability/);
});

test('configured sleep and paralysis display member, accuracy and eligibility', () => {
  const result = assess({ id: 'eevee', ruleset: 'scarlet-violet', members: [
    member('breloom', ['Spore']), member('pikachu', ['Thunder Wave', 'Nuzzle'])
  ] });
  assert.deepEqual(ids(result.statuses), ['spore', 'thunder-wave']);
  assert.equal(result.statuses[0].member.name, 'Breloom');
  assert.equal(result.statuses[0].move.accuracy, 100);
  assert.equal(result.statuses[1].move.accuracy, 90);
  assert.equal(result.statuses[1].label, 'Paralysis');
  const already = assess({ facts: { status: 'asleep' }, members: [member('pikachu', ['Thunder Wave'])] });
  assert.match(already.cautions[0].reason, /already has a reported status/);
});

test('type and ability status blockers distinguish possible from recorded abilities', () => {
  const members = [member('breloom', ['Spore']), member('pikachu', ['Thunder Wave', 'Glare'])];
  assert.match(assess({ id: 'tangela', members }).cautions[0].reason, /Grass types/);
  const ground = assess({ id: 'diglett', members });
  assert.match(ground.cautions[0].reason, /Ground typing.*×0/);
  assert.ok(ids(ground.statuses).includes('glare'));
  assert.match(assess({ id: 'pikachu', members }).cautions[0].reason, /Electric types cannot/);
  const possible = assess({ id: 'hoothoot', members });
  assert.equal(possible.statuses.find(row => row.move.id === 'spore').label, 'Conditional');
  const recorded = assess({ id: 'hoothoot', members, facts: { ability: 'Insomnia' } });
  assert.match(recorded.cautions[0].reason, /Confirmed Insomnia blocks/);
  const bypass = assess({ id: 'hoothoot', members: [member('breloom', ['Spore'], { ability: 'Mold Breaker' })],
    facts: { ability: 'Insomnia' } });
  assert.equal(bypass.statuses[0].label, 'Sleep');
});

test('no team and missing move data provide separate general guidance', () => {
  const noTeam = assess({ id: 'gengar' });
  assert.equal(noTeam.hasTeam, false);
  assert.equal(noTeam.generalFloor[0].label, 'Avoid');
  assert.ok(ids(noTeam.generalStatus).includes('spore'));
  const missing = assess({ members: [member('scyther', ['Invented Move', 'Protect'])] });
  assert.equal(missing.weakening.length, 0);
  assert.match(warning(missing), /Unknown move data.*Invented Move/);
  assert.match(warning(missing), /Status effect unverified.*Protect/);
  assert.ok(missing.generalFloor.every(row => !row.member.name));
});

test('Z-A uses verified real-time move effects and leaves other mechanics unverified', () => {
  const result = assess({ id: 'eevee', ruleset: 'legends-za',
    members: [member('scyther', ['False Swipe', 'Seismic Toss', 'Spore', 'Thunder Wave'])],
    facts: { ability: 'Insomnia', hp: { kind: 'exact', value: 30 }, moves: ['Perish Song'] } });
  assert.deepEqual(ids(result.weakening), ['false-swipe']);
  assert.equal(result.weakening[0].label, 'HP-floor move');
  assert.equal(result.weakening[0].stab, false);
  assert.equal(result.statuses[0].status, 'Drowsiness');
  assert.equal(result.statuses[0].label, 'Eligibility unknown');
  assert.match(warning(result), /Unverified in Z-A.*Seismic Toss/);
  assert.match(warning(result), /Reported opponent move Perish Song/);
  assert.doesNotMatch(warning(result), /Insomnia/);
});

test('Catch view ignores outdated requests after context changes and after leaving Catch', async () => {
  const nodes = new Map();
  const requests = [];
  const makeNode = () => ({
    children: [], textContent: '',
    append(child) { this.children.push(child); },
    replaceChildren() { this.children.length = 0; }
  });
  const element = id => {
    if (!nodes.has(id)) nodes.set(id, makeNode());
    return nodes.get(id);
  };
  const viewCtx = vm.createContext({
    $: element, assistantCatch: engine, title: name => name, document: { createElement: makeNode },
    assistantBattleView: { chart, readData: () => new Promise(resolve => requests.push(resolve)) }
  });
  vm.runInContext(read('universal-catch-view.js'), viewCtx);
  const view = vm.runInContext('assistantCatchView', viewCtx);
  const flush = () => new Promise(resolve => setImmediate(resolve));
  let current = true;
  view.update({ ...config({ id: 'gengar' }), current: () => true });
  view.update({ ...config({ ruleset: 'legends-za' }), current: () => true });
  requests[1]({});
  await flush();
  assert.match(element('universalCatchStatus').textContent, /real-time/);
  requests[0]({ data, index });
  await flush();
  assert.match(element('universalCatchStatus').textContent, /real-time/);

  view.update({ ...config(), current: () => current });
  current = false;
  requests[2]({ data, index });
  await flush();
  assert.equal(element('universalCatchStatus').textContent, 'Loading Catch data…');

  view.update({ ...config(), current: () => true });
  view.update(null);
  requests[3]({ data, index });
  await flush();
  assert.equal(element('universalCatchAdvice').hidden, true);
  assert.equal(element('universalWeakening').children.length, 0);
});
