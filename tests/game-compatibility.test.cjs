const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const html = read('index.html');
const app = read(html.match(/<script src="(app[^"]+)"/)[1]);
const catalog = JSON.parse(read('za-battle-catalog.json'));

function start(initialStorage = {}, source = app, markup = html) {
  const storage = new Map(Object.entries(initialStorage).map(([key, value]) => [
    key, typeof value === 'string' ? value : JSON.stringify(value)
  ]));
  const elements = new Map();
  const makeElement = () => ({
    value: '', textContent: '', hidden: true, dataset: {}, style: {}, options: [],
    classList: { add() {}, remove() {}, toggle() {} },
    handlers: new Map(),
    addEventListener(event, handler) {
      if (!this.handlers.has(event)) this.handlers.set(event, []);
      this.handlers.get(event).push(handler);
    },
    append(...children) { this.options.push(...children); },
    prepend(...children) { this.options.unshift(...children); },
    replaceChildren(...children) { this.options = children; },
    setAttribute() {},
    removeAttribute() {}
  });
  function element(id) {
    if (!elements.has(id)) elements.set(id, makeElement());
    return elements.get(id);
  }
  const picker = element('game');
  picker.options = Array.from(markup.match(/<select id="game">([\s\S]*?)<\/select>/)[1]
    .matchAll(/<option value="([^"]+)">([^<]+)<\/option>/g),
    ([, value, textContent]) => ({ value, textContent }));
  Object.defineProperty(picker, 'selectedOptions', {
    get() { return this.options.filter(option => option.value === this.value); }
  });
  const document = {
    documentElement: element('root'),
    getElementById: element,
    createElement: makeElement,
    createDocumentFragment: makeElement,
    querySelector: element,
    querySelectorAll: () => [],
    addEventListener() {}
  };
  const context = vm.createContext({
    document, URL, console,
    window: { location: { href: 'https://battle-buddy.test/' }, addEventListener() {} },
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value)
    },
    fetch: async url => ({
      ok: true,
      json: async () => String(url).includes('za-battle-catalog.json') ? catalog : { results: [] }
    }),
    confirm: () => true
  });
  vm.runInContext(source, context);
  return {
    element,
    stored: key => JSON.parse(storage.get(key)),
    activeGame: () => storage.get('battleBuddyGame'),
    run: source => vm.runInContext(source, context),
    choose(value) {
      picker.value = value;
      picker.handlers.get('change').forEach(handler => handler());
    },
    async importBackup(payload) {
      const json = JSON.stringify(payload);
      const file = { size: Buffer.byteLength(json), text: async () => json };
      await element('backupFile').handlers.get('change')[0]({ target: { files: [file] } });
      assert.match(element('backupStatus').textContent, /^Restored /);
    },
    exportBackup() {
      return JSON.parse(vm.runInContext('JSON.stringify(backupPayload())', context));
    }
  };
}

const pikachu = { recordId: 'party-pikachu', id: 25, name: 'pikachu', types: ['electric'] };
const eevee = { recordId: 'box-eevee', id: 133, name: 'eevee', types: ['normal'] };
const inventory = [{ name: 'Charcoal', category: 'held', quantity: 3 }];

test('Shield uses Galar forms and the standard type matchup', () => {
  const app = start({ battleBuddyGame: 'shield' });
  assert.equal(app.element('game').value, 'shield');
  assert.equal(app.run("preferredName('ponyta')"), 'ponyta-galar');
  assert.equal(app.element('root').dataset.game, 'shield');
  assert.equal(app.element('zaAdvisor').hidden, true);
  assert.equal(app.element('.raid-panel').hidden, false);
});

test('switching between Shield and Z-A preserves their separate parties and advisor modes', () => {
  const app = start({
    battleBuddyGameCollections: {
      shield: { team: [pikachu], box: [] },
      'legends-za': { team: [eevee], box: [] }
    }
  });
  app.choose('legends-za');
  assert.equal(app.activeGame(), 'legends-za');
  assert.equal(app.run("preferredName('ponyta')"), 'ponyta');
  assert.equal(app.run('team[0].recordId'), eevee.recordId);
  assert.equal(app.element('zaAdvisor').hidden, false);
  assert.equal(app.element('.raid-panel').hidden, true);
  app.choose('shield');
  assert.equal(app.run('team[0].recordId'), pikachu.recordId);
  assert.equal(app.element('zaAdvisor').hidden, true);
});

test('legacy party, box, and inventory migrate to Shield even when Z-A is selected', () => {
  const app = start({
    battleBuddyGame: 'legends-za',
    battleBuddyTeam: [pikachu],
    battleBuddyBox: [eevee],
    battleBuddyItemBank: inventory
  });
  const collections = app.stored('battleBuddyGameCollections');
  assert.deepEqual(collections.shield, { team: [pikachu], box: [eevee] });
  assert.deepEqual(collections['legends-za'], { team: [], box: [] });
  const banks = app.stored('battleBuddyGameItemBanks');
  assert.deepEqual(banks.shield, inventory);
  assert.deepEqual(banks['legends-za'], []);
});

test('schema 5 backup round trip preserves all game profiles and machine banks', async () => {
  const keys = ['shield', 'sword', 'lets-go-pikachu', 'lets-go-eevee', 'legends-za'];
  const collections = Object.fromEntries(keys.map(key => [
    key, { team: [{ ...pikachu, recordId: key }], box: [{ ...eevee, recordId: key + '-box' }] }
  ]));
  const banks = Object.fromEntries(keys.map((key, index) => [
    key, [{ ...inventory[0], quantity: index + 1 }]
  ]));
  const source = start({
    battleBuddyGame: 'legends-za',
    battleBuddyGameCollections: collections,
    battleBuddyGameItemBanks: banks,
    battleBuddyMachineBanks: { shield: { TR01: 2 }, sword: { TM02: 1 } },
    battleBuddyTheme: 'cozy'
  }).exportBackup();
  assert.equal(source.schemaVersion, 5);
  assert.deepEqual(source.gameItemBanks, { ...banks, 'battle-assistant': [] });
  delete source.gameCollections['battle-assistant'];
  delete source.gameItemBanks['battle-assistant'];
  const target = start();
  await target.importBackup(source);
  const restored = target.exportBackup();
  assert.equal(restored.game, 'legends-za');
  assert.equal(restored.theme, 'cozy');
  assert.deepEqual(restored.gameItemBanks, { ...banks, 'battle-assistant': [] });
  assert.deepEqual(restored.machineBanks, source.machineBanks);
  for (const key of keys) {
    assert.equal(restored.gameCollections[key].team[0].recordId, key);
    assert.equal(restored.gameCollections[key].box[0].recordId, key + '-box');
  }
});

test('schema 4 backup restores into its original profile and preserves unrelated collections', async () => {
  const app = start({
    battleBuddyGameCollections: { shield: { team: [pikachu], box: [] } }
  });
  await app.importBackup({
    format: 'pokemon-battle-buddy-backup', schemaVersion: 4, game: 'lets-go-eevee',
    theme: 'battle', team: [eevee], box: [], machineBanks: {}, itemBank: inventory
  });
  const restored = app.exportBackup();
  assert.equal(restored.activeGame, 'battle-assistant');
  assert.equal(restored.gameCollections.shield.team[0].recordId, pikachu.recordId);
  assert.equal(restored.gameCollections['lets-go-eevee'].team[0].recordId, eevee.recordId);
  assert.deepEqual(restored.gameItemBanks['lets-go-eevee'], inventory);
});

test('picker has exactly the approved options and defaults to Battle Assistant', () => {
  const app = start();
  assert.deepEqual(app.element('game').options, [
    { value: 'shield', textContent: 'Pokémon Shield' },
    { value: 'legends-za', textContent: 'Pokémon Legends: Z-A' },
    { value: 'battle-assistant', textContent: 'Pokémon Battle Assistant' }
  ]);
  assert.equal(app.element('game').value, 'battle-assistant');
  assert.equal(app.element('activeGame').textContent, 'Pokémon Battle Assistant');
  assert.equal(app.exportBackup().activeGame, 'battle-assistant');
});

test('an existing Z-A preference opens with the Z-A skin and advisor', async () => {
  const app = start({ battleBuddyGame: 'legends-za' });
  assert.equal(app.element('game').value, 'legends-za');
  assert.equal(app.element('root').dataset.game, 'legends-za');
  assert.equal(app.element('zaAdvisor').hidden, false);
  assert.equal((await app.run('loadZABattleCatalog()')).game, 'legends-za');
});

for (const key of ['sword', 'lets-go-pikachu', 'lets-go-eevee']) {
  test(`an existing ${key} preference opens Battle Assistant with its archive intact`, () => {
    const app = start({
      battleBuddyGame: key,
      battleBuddyGameCollections: { [key]: { team: [pikachu], box: [eevee] } },
      battleBuddyGameItemBanks: { [key]: inventory },
      battleBuddyMachineBanks: { sword: { TR01: 2 } }
    });
    assert.equal(app.element('game').value, 'battle-assistant');
    assert.equal(app.run('team.length'), 0);
    assert.equal(app.run('itemBank.length'), 0);
    const backup = app.exportBackup();
    assert.equal(backup.activeGame, 'battle-assistant');
    assert.deepEqual(backup.gameCollections[key], { team: [pikachu], box: [eevee] });
    assert.deepEqual(backup.gameItemBanks[key], inventory);
    assert.deepEqual(backup.machineBanks.sword, { TR01: 2 });
  });
}

for (const schemaVersion of [1, 2, 3]) {
  test(`schema ${schemaVersion} backup restores into Sword and keeps its existing Item Bank`, async () => {
    const app = start({ battleBuddyGameItemBanks: { sword: inventory } });
    const payload = {
      format: 'pokemon-battle-buddy-backup', schemaVersion, game: 'sword',
      theme: 'battle', team: [pikachu]
    };
    if (schemaVersion >= 2) payload.box = [eevee];
    if (schemaVersion >= 3) payload.machineBanks = { sword: { TR01: 2 } };
    await app.importBackup(payload);
    const restored = app.exportBackup();
    assert.equal(restored.activeGame, 'battle-assistant');
    assert.equal(restored.gameCollections.sword.team[0].recordId, pikachu.recordId);
    assert.deepEqual(restored.gameCollections.sword.box.map(record => record.recordId),
      schemaVersion >= 2 ? [eevee.recordId] : []);
    assert.deepEqual(restored.gameItemBanks.sword, inventory);
    if (schemaVersion === 3) assert.deepEqual(restored.machineBanks.sword, { TR01: 2 });
  });
}

test('schema 5 import preserves unrecognized profiles and routes archived selections to Assistant', async () => {
  const app = start();
  const futureCollections = { team: [pikachu], box: [], extra: { level: 1 } };
  const futureItems = [{ name: 'Future item', quantity: 4 }];
  const futureMachines = { special: 7 };
  await app.importBackup({
    format: 'pokemon-battle-buddy-backup', schemaVersion: 5, game: 'lets-go-pikachu',
    theme: 'battle', team: [pikachu], box: [],
    machineBanks: { 'future-game': futureMachines },
    itemBank: inventory,
    gameCollections: {
      'lets-go-pikachu': { team: [pikachu], box: [] },
      'future-game': futureCollections
    },
    gameItemBanks: { 'lets-go-pikachu': inventory, 'future-game': futureItems }
  });
  assert.equal(app.element('game').value, 'battle-assistant');
  const restored = app.exportBackup();
  assert.equal(restored.gameCollections['lets-go-pikachu'].team[0].recordId, pikachu.recordId);
  assert.deepEqual(restored.gameItemBanks['lets-go-pikachu'], inventory);
  const reloaded = start({
    battleBuddyGame: restored.activeGame || restored.game,
    battleBuddyGameCollections: restored.gameCollections,
    battleBuddyGameItemBanks: restored.gameItemBanks,
    battleBuddyMachineBanks: restored.machineBanks
  }).exportBackup();
  assert.deepEqual(reloaded.gameCollections['future-game'], futureCollections);
  assert.deepEqual(reloaded.gameItemBanks['future-game'], futureItems);
  assert.deepEqual(reloaded.machineBanks['future-game'], futureMachines);
});

test('an Assistant backup restores correctly in both original v1.24.5 and the new build', async () => {
  const baseline = '0daa185c23eb66fa2d618ab7cbfab24d5ef19597';
  const original = file => execFileSync('git', ['show', `${baseline}:${file}`], {
    cwd: path.join(__dirname, '..'), encoding: 'utf8'
  });
  const legacyKeys = ['shield', 'sword', 'lets-go-pikachu', 'lets-go-eevee', 'legends-za'];
  const keys = [...legacyKeys, 'battle-assistant'];
  const collections = Object.fromEntries(keys.map(key => [key, {
    team: [{ ...pikachu, recordId: key + '-party' }],
    box: [{ ...eevee, recordId: key + '-box' }]
  }]));
  const banks = Object.fromEntries(keys.map((key, index) => [
    key, [{ ...inventory[0], quantity: index + 1 }]
  ]));
  const machines = { shield: { TM02: 1 }, sword: { TR01: 3 } };
  const payload = start({
    battleBuddyGame: 'battle-assistant',
    battleBuddyGameCollections: collections,
    battleBuddyGameItemBanks: banks,
    battleBuddyMachineBanks: machines
  }).exportBackup();
  assert.equal(payload.schemaVersion, 5);
  assert.equal(payload.activeGame, 'battle-assistant');
  assert.equal(payload.game, 'shield');
  assert.deepEqual(payload.team, collections.shield.team);
  assert.deepEqual(payload.box, collections.shield.box);
  assert.deepEqual(payload.itemBank, banks.shield);

  const legacy = start({}, original('app-1.24.5.js'), original('index.html'));
  await legacy.importBackup(payload);
  assert.equal(legacy.element('game').value, 'shield');
  const downgraded = legacy.exportBackup();
  assert.deepEqual(Object.keys(downgraded.gameCollections).sort(), [...legacyKeys].sort());
  for (const key of legacyKeys) {
    assert.equal(downgraded.gameCollections[key].team[0].recordId, key + '-party');
    assert.equal(downgraded.gameCollections[key].box[0].recordId, key + '-box');
    assert.deepEqual(downgraded.gameItemBanks[key], banks[key]);
  }
  assert.deepEqual(downgraded.machineBanks, machines);

  const current = start();
  await current.importBackup(payload);
  assert.equal(current.element('game').value, 'battle-assistant');
  assert.equal(current.run('team[0].recordId'), 'battle-assistant-party');
  const restored = current.exportBackup();
  assert.equal(restored.gameCollections['battle-assistant'].box[0].recordId, 'battle-assistant-box');
  assert.deepEqual(restored.gameItemBanks, banks);
  assert.deepEqual(restored.machineBanks, machines);
});
