const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const context = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'universal-encounter.js'), 'utf8'), context);
const create = vm.runInContext('assistantEncounterState.create', context);
const read = state => JSON.parse(JSON.stringify(state.snapshot()));
const empty = { level: null, hp: null, ability: '', moves: [], status: '' };
const sample = { level: 42, hp: { kind: 'percent', value: 25.5 }, ability: ' Levitate ',
  moves: [' Hydro Pump ', '', 'Discharge'], status: ' Asleep ' };
const main = { teamId: 'my-team', members: [{ memberId: 'one', moves: ['Surf'] }] };

function session() {
  const values = new Map();
  return { sessionStorage: {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value)
  } };
}

test('Battle defaults on new sessions and Catch persists within the same session', () => {
  const tab = session();
  const state = create(tab);
  assert.equal(read(state).mode, 'battle');
  assert.equal(read(state).ruleset, 'general');
  assert.equal(state.setMode('catch'), true);
  assert.equal(read(create(tab)).mode, 'catch');
  assert.equal(read(create(session())).mode, 'battle');
  assert.equal(state.setMode('unrecognized'), false);
  assert.equal(read(state).mode, 'catch');
});

test('team, No Team, mode, and each lookup ruleset preserve the selected form and encounter facts', () => {
  const state = create(session());
  state.selectOpponent('rotom', 'wash');
  state.setFacts(sample);
  const original = read(state).facts;
  state.setMode('catch');
  state.setTeam(main);
  assert.equal(read(state).teamId, 'my-team');
  state.setTeam(null);
  assert.equal(read(state).teamId, null);
  for (const ruleset of ['scarlet-violet', 'shield', 'legends-za', 'general']) {
    assert.equal(state.setRuleset(ruleset), true);
    assert.equal(read(state).ruleset, ruleset);
    assert.equal(read(state).opponentId, 'rotom');
    assert.equal(read(state).formKey, 'wash');
    assert.deepEqual(read(state).facts, original);
  }
});

test('opponent and form changes clear facts unless explicitly carried to the next selection', () => {
  const state = create(session());
  state.selectOpponent('rotom', 'wash');
  state.setFacts(sample);
  assert.equal(state.selectOpponent('rotom', 'wash'), false);
  assert.equal(state.hasFacts(), true);
  assert.equal(state.selectOpponent('rotom', 'heat', true), true);
  assert.equal(state.hasFacts(), true);
  state.selectOpponent('rotom', 'frost');
  assert.deepEqual(read(state).facts, empty);
  state.setFacts(sample);
  state.selectOpponent('tauros', 'paldea-aqua-breed');
  assert.deepEqual(read(state).facts, empty);
  state.setFacts(sample);
  state.newEncounter();
  assert.deepEqual(read(state).facts, empty);
  assert.equal(read(state).formKey, 'paldea-aqua-breed');
});

test('exact HP, estimated HP and unknown HP stay distinct, including zero', () => {
  const state = create(session());
  assert.deepEqual(read(state).facts, empty);
  state.setFacts(sample);
  assert.deepEqual(read(state).facts, { level: 42, hp: { kind: 'percent', value: 25.5 },
    ability: 'Levitate', moves: ['Hydro Pump','Discharge'], status: 'Asleep' });
  state.setFacts({ ...empty, hp: { kind: 'exact', value: 0 } });
  assert.deepEqual(read(state).facts.hp, { kind: 'exact', value: 0 });
  for (const hp of [{ kind: 'exact', value: 2.5 }, { kind: 'percent', value: 101 }, { kind: 'exact', value: -1 }]) {
    state.setFacts({ ...empty, level: 101, hp });
    assert.deepEqual(read(state).facts, empty);
  }
});

test('late result tickets are invalidated by opponent, form, mode, team edit, ruleset or facts changes', () => {
  const state = create(session());
  state.selectOpponent('tauros','base');
  state.setTeam(main);
  const before = state.snapshot();
  assert.equal(state.setTeam(JSON.parse(JSON.stringify(main))), false);
  assert.equal(state.isCurrent(before), true);

  for (const change of [
    () => state.selectOpponent('rotom', 'base'),
    () => state.selectOpponent('rotom', 'wash'),
    () => state.setMode('catch'),
    () => state.setTeam({ ...main, members: [{ memberId: 'one', moves: ['Protect'] }] }),
    () => state.setRuleset('legends-za'),
    () => state.newEncounter()
  ]) {
    const ticket = state.snapshot();
    change();
    assert.equal(state.isCurrent(ticket), false);
    assert.equal(state.isCurrent(ticket, false), false);
  }
  const beforeFacts = state.snapshot();
  state.setFacts(sample);
  assert.equal(state.isCurrent(beforeFacts), false);
  assert.equal(state.isCurrent(beforeFacts, false), true);
  const catchTicket = state.snapshot();
  state.setMode('battle');
  state.setMode('catch');
  assert.equal(state.isCurrent(catchTicket), false);
});
