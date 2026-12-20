const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../universal-team-suggestions.js'), 'utf8');
const pokemonIds = { azumarill: { base: 184 }, rotom: { base: 479, wash: 10009 } };
const ability = (name, is_hidden = false) => ({ ability: { name }, is_hidden });
const move = (name, ...versions) => ({
  move: { name },
  version_group_details: versions.map(name => ({ version_group: { name } }))
});
const azumarill = {
  id: 184,
  abilities: [ability('thick-fat'), ability('huge-power'), ability('sap-sipper', true)],
  moves: [move('aqua-jet', 'champions'), move('aqua-ring', 'sword-shield', 'scarlet-violet'),
    move('play-rough', 'scarlet-violet'), move('tackle')]
};

function editor() {
  let focused;
  function element(id = '') {
    const attributes = new Map();
    const listeners = new Map();
    return {
      id, attributes, children: [], textContent: '', value: '',
      setAttribute(key, value) { attributes.set(key, value); },
      removeAttribute(key) { attributes.delete(key); },
      addEventListener(key, action) { listeners.set(key, action); },
      emit(key, init = {}) {
        const event = { ...init, preventDefault() { this.prevented = true; } };
        listeners.get(key)?.(event);
        return event;
      },
      append(...nodes) { this.children.push(...nodes); },
      replaceChildren(...nodes) { this.children = nodes; },
      focus() {
        if (focused === this) return;
        focused?.emit('blur');
        focused = this;
        this.emit('focus');
      },
      scrollIntoView() {}
    };
  }
  const requests = [];
  const api = route => new Promise((resolve, reject) => requests.push({ route, resolve, reject }));
  const context = vm.createContext({
    api, assistantArtwork: { readIndex: async () => ({ pokemonIds }) },
    document: { createElement: () => element() },
    title: text => text.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
  });
  vm.runInContext(source, context);
  const inputs = ['ability', 'move1', 'move2', 'move3', 'move4'].map(id => {
    const input = element(id);
    input.parentElement = { after(list) { input.list = list; } };
    return input;
  });
  const [field, ...moves] = inputs;
  const status = element();
  const controller = vm.runInContext('assistantTeamSuggestions', context).connect(field, moves, status);
  return {
    field, moves, status, requests, close: () => controller.update(),
    async select(species, form = 'base') {
      const done = controller.update('test', species, form);
      await new Promise(resolve => setImmediate(resolve));
      return { done };
    }
  };
}

function type(input, value) {
  input.focus();
  input.value = value;
  input.emit('input');
}

const suggestions = input => input.list.children.map(item => item.children.map(child => child.textContent));

test('Azumarill suggests possible and hidden abilities, with keyboard selection', async () => {
  const form = editor();
  const { done } = await form.select('azumarill');
  assert.equal(form.requests[0].route, 'pokemon/184');
  assert.match(form.status.textContent, /Loading/);
  form.requests[0].resolve(azumarill);
  await done;

  type(form.field, '');
  assert.deepEqual(suggestions(form.field), [
    ['Huge Power', 'Possible ability'], ['Sap Sipper', 'Possible hidden ability'],
    ['Thick Fat', 'Possible ability']
  ]);
  type(form.field, 'huge p');
  assert.equal(form.field.emit('keydown', { key: 'ArrowDown' }).prevented, true);
  assert.equal(form.field.attributes.get('aria-activedescendant'), form.field.list.children[0].id);
  assert.equal(form.field.emit('keydown', { key: 'Enter' }).prevented, true);
  assert.equal(form.field.value, 'Huge Power');
  assert.equal(form.field.list.hidden, true);
  type(form.field, 'Custom ability');
  assert.equal(form.field.list.hidden, true);
  assert.equal(form.field.value, 'Custom ability');
});

test('all four move inputs suggest recorded learnsets and preserve independent configured values', async () => {
  const form = editor();
  const { done } = await form.select('azumarill');
  form.requests[0].resolve(azumarill);
  await done;
  for (const moveInput of form.moves) {
    type(moveInput, 'Aqua');
    assert.deepEqual(suggestions(moveInput), [
      ['Aqua Jet', 'Other game learnset · Champions'],
      ['Aqua Ring', 'Recorded learnset · Sword/Shield, Scarlet/Violet']
    ]);
    assert.equal(moveInput.value, 'Aqua');
  }
  const [first, second, third, fourth] = form.moves;
  type(first, 'Play');
  assert.deepEqual(suggestions(first), [['Play Rough', 'Recorded learnset · Scarlet/Violet']]);
  first.list.children[0].emit('click');
  type(second, 'Tackle');
  assert.deepEqual(suggestions(second), [['Tackle', 'Game availability unknown']]);
  assert.equal(second.emit('keydown', { key: 'Escape' }).prevented, true);
  assert.equal(second.list.hidden, true);
  type(third, 'Manual Move');
  assert.equal(third.list.hidden, true);
  assert.deepEqual([first.value, second.value, third.value, fourth.value],
    ['Play Rough', 'Tackle', 'Manual Move', 'Aqua']);
});

test('switching species and forms clears old matches and ignores delayed responses', async () => {
  const form = editor();
  const azumarillRequest = await form.select('azumarill');
  const rotomRequest = await form.select('rotom');
  const washRequest = await form.select('rotom', 'wash');
  assert.deepEqual(form.requests.map(item => item.route), ['pokemon/184', 'pokemon/479', 'pokemon/10009']);

  type(form.moves[0], 'Hydro');
  form.requests[2].resolve({ id: 10009, abilities: [ability('levitate')], moves: [move('hydro-pump', 'legends-za')] });
  await washRequest.done;
  assert.deepEqual(suggestions(form.moves[0]), [['Hydro Pump', 'Recorded learnset · Legends: Z-A']]);

  form.requests[0].resolve(azumarill);
  form.requests[1].resolve({ id: 479, abilities: [ability('levitate')], moves: [move('thunderbolt', 'legends-za')] });
  await Promise.all([azumarillRequest.done, rotomRequest.done]);
  assert.deepEqual(suggestions(form.moves[0]), [['Hydro Pump', 'Recorded learnset · Legends: Z-A']]);
  type(form.field, '');
  assert.deepEqual(suggestions(form.field), [['Levitate', 'Possible ability']]);

  const back = await form.select('rotom');
  await back.done;
  assert.equal(form.requests.length, 3);
  type(form.moves[0], 'Hydro');
  assert.equal(form.moves[0].list.hidden, true);
  type(form.moves[0], 'Thund');
  assert.equal(suggestions(form.moves[0])[0][0], 'Thunderbolt');
});

test('failed requests can retry and closing the editor invalidates a pending update', async () => {
  const form = editor();
  form.moves[0].value = 'Manual Move';
  const failed = await form.select('azumarill');
  form.requests[0].reject(Error('Offline'));
  await failed.done;
  assert.match(form.status.textContent, /could not load/);
  assert.equal(form.moves[0].value, 'Manual Move');
  const retried = await form.select('azumarill');
  assert.equal(form.requests.length, 2);
  await form.close();
  form.requests[1].resolve(azumarill);
  await retried.done;
  assert.equal(form.status.textContent, '');
  type(form.field, 'huge');
  assert.equal(form.field.list.hidden, true);

  const unknown = await form.select('browt');
  await unknown.done;
  assert.match(form.status.textContent, /No suggestions are available for this form/);
  assert.equal(form.requests.length, 2);
});
