// The universal lookup uses the catalog and the app's existing pure type chart.
(() => {
  const root = $('universalLookup');
  const input = $('universalSearch');
  const resultList = $('universalResults');
  const selection = $('universalSelection');
  const navigation = $('universalNavigation');
  const swipeArea = $('universalSwipe');
  const artworkFrame = $('universalArtworkFrame');
  const artworkMessage = $('universalArtworkMessage');
  const artworkCredit = $('universalArtworkCredit');
  const artworkSource = $('universalArtworkSource');
  const artworkToggle = $('universalArtworkToggle');
  const pokedexLink = $('universalPokedexLink');
  const officialPokedex = 'https://sg.portal-pokemon.com/pokedex/';
  const encounter = assistantEncounterState.create(window);
  const battleMode = $('universalBattleMode');
  const catchMode = $('universalCatchMode');
  const catchDetails = $('universalCatchDetails');
  const activeTeam = $('universalActiveTeam');
  const gameContext = $('universalRuleset');
  const teamMessage = $('universalTeamMessage');
  const encounterStatus = $('universalEncounterStatus');
  const keepDetails = $('universalKeepDetails');
  const levelInput = $('universalEncounterLevel');
  const hpKind = $('universalEncounterHpKind');
  const hpInput = $('universalEncounterHp');
  const abilityInput = $('universalEncounterAbility');
  const movesInput = $('universalEncounterMoves');
  const statusInput = $('universalEncounterStatusInput');
  const catchOnlyFields = [...catchDetails.querySelectorAll('[data-catch-only]')];
  const encounterOpen = { battle: false, catch: false };
  const assistantTabs = new Set(['lookup', 'raid', 'team']);
  const status = $('universalStatus');
  const retry = $('universalRetry');
  const browse = $('universalBrowse');
  const buttons = [...navigation.querySelectorAll('[data-universal-axis]')];
  const keyboardDirections = {
    ArrowLeft: ['region', -1], ArrowRight: ['region', 1],
    ArrowUp: ['form', -1], ArrowDown: ['form', 1]
  };

  let catalog = null;
  let loading = false;
  let catalogVersion = null;
  let catalogSpecies = null;
  let selectedTeam = null;
  let artworkSelection = null;
  let stopArtwork = null;
  let species = null;
  let regionIndex = 0;
  let formIndex = 0;
  let selectedResult = null;
  let chooseFirstResult = null;
  let swipe = null;
  const normalized = value => value.toLowerCase().replace(/♀/g, ' female').replace(/♂/g, ' male')
    .normalize('NFKD').replace(/[^a-z0-9]/g, '');

  const matchupSections = matchupGroups.map(([key, label, predicate]) => {
    const section = document.createElement('details');
    section.className = 'matchup-group';
    section.dataset.group = key;
    section.open = key === 'super';
    const summary = document.createElement('summary');
    summary.append(label.slice(label.indexOf(' ') + 1).replace(/\b\w/g, letter => letter.toUpperCase()) + ' ');
    const count = document.createElement('span');
    count.className = 'matchup-count';
    summary.append(count);
    const chips = document.createElement('div');
    chips.className = 'chips';
    section.append(summary, chips);
    $('universalMatchups').append(section);
    return { predicate, count, chips };
  });

  async function readJson(url, options) {
    const response = await fetch(url, options);
    if (!response.ok) throw new Error('Catalog request failed.');
    return response.json();
  }

  async function loadCatalog() {
    if (catalog || loading) return;
    loading = true;
    retry.hidden = true;
    status.textContent = 'Loading Pokémon catalog…';
    try {
      const manifestUrl = new URL('catalog/manifest.json', document.baseURI);
      const manifest = await readJson(manifestUrl, { cache: 'no-cache' });
      if (manifest.schemaVersion !== 1) throw new Error('Unsupported catalog version.');
      const [rows, regions] = await Promise.all([
        readJson(new URL(manifest.index.file, manifestUrl)),
        readJson(new URL('regions.' + manifest.catalogVersion + '.json', manifestUrl))
      ]);
      if (regions.catalogVersion !== manifest.catalogVersion) throw new Error('Regional catalog version mismatch.');
      catalog = rows.map(row => buildSpecies(row, manifest.typeIds, regions));
      catalogVersion = manifest.catalogVersion;
      catalogSpecies = new Map(catalog.map(entry => [entry.id, entry]));
      input.disabled = false;
      browse.disabled = false;
      updateSearch();
    } catch {
      status.textContent = 'Unable to load the Pokémon catalog.';
      retry.hidden = false;
    } finally {
      loading = false;
    }
  }

  function buildSpecies([id, number, name, summaries], typeIds, regionData) {
    const forms = new Map(summaries.map(summary => [summary[0], summary]));
    // Only the versioned mapping assigns a region. Unmapped species use one group.
    const mappedRegions = Object.hasOwn(regionData.species, id) ? regionData.species[id] : null;
    const groups = mappedRegions ? Object.entries(mappedRegions) : [['standard', [...forms.keys()]]];
    const assigned = new Set();
    for (const [, keys] of groups) {
      for (const key of keys) {
        if (!forms.has(key) || assigned.has(key)) throw new Error('Invalid form grouping for ' + id);
        assigned.add(key);
      }
    }
    if (groups[0]?.[1][0] !== 'base') throw new Error('Missing default form for ' + id);
    const unassigned = [...forms.keys()].filter(key => !assigned.has(key));
    // Keep catalog forms browsable without asserting a regional relationship.
    if (unassigned.length) groups.push(['other', unassigned]);
    const regions = groups.map(([region, keys], groupIndex) => {
      const label = region === 'other' ? 'Other Forms'
        : mappedRegions ? regionData.labels[region] : 'Standard group';
      if (!label || !keys.length) throw new Error('Missing region label or default form for ' + id);
      return {
        label,
        forms: keys.map((key, index) => {
          const [, formLabel, ids, kind, aliases = [], evidence = 'confirmed'] = forms.get(key);
          const types = ids.map(typeId => typeIds[typeId]);
          const terms = [formLabel, name + ' ' + formLabel, formLabel + ' ' + name, ...aliases];
          const regionalForm = mappedRegions && region !== 'other' && index === 0;
          if (regionalForm) terms.push(label + ' ' + name, name + ' ' + label);
          return {
            key, label: formLabel, types, evidence, terms: terms.map(normalized),
            kind: kind === 'battle-only' ? 'Battle-only form' : kind === 'base' ? 'Default form'
              : regionalForm && groupIndex > 0 ? 'Regional form' : 'Alternate form'
          };
        })
      };
    });
    return { id, number, name, terms: [normalized(id), normalized(name)], regions };
  }

  function rank(terms, query, exactRank) {
    if (terms.includes(query)) return exactRank;
    if (terms.some(term => term.startsWith(query))) return exactRank + 2;
    if (terms.some(term => term.includes(query))) return exactRank + 4;
    return Infinity;
  }

  function findSpecies(query) {
    if (/^#?\s*\d+$/.test(query)) {
      const number = Number(query.replace('#', ''));
      return catalog.filter(entry => entry.number === number)
        .map(entry => ({ entry, region: 0, form: 0 }));
    }
    const term = normalized(query);
    if (!term) return [];

    const hits = [];
    for (const entry of catalog) {
      let score = rank(entry.terms, term, 0);
      let region = 0;
      let form = 0;
      entry.regions.forEach((group, regionPosition) => group.forms.forEach((option, formPosition) => {
        const formScore = rank(option.terms, term, 1);
        if (formScore < score) {
          score = formScore;
          region = regionPosition;
          form = formPosition;
        }
      }));
      if (Number.isFinite(score)) hits.push({ entry, region, form, score });
    }
    return hits.sort((a, b) => a.score - b.score);
  }

  function updateSearch(force = false) {
    if (!catalog) return;
    const query = input.value.trim();
    const results = query ? findSpecies(query) : [];
    // Typing is not a committed target change once the user has entered facts.
    const keepSelection = !force && species && encounter.hasFacts();
    selectedResult = chooseFirstResult = null;
    resultList.replaceChildren();
    resultList.scrollTop = 0;
    resultList.hidden = !results.length;
    status.textContent = query
      ? (results.length ? results.length + ' species found.' : 'No Pokémon found.')
      : 'Enter a name, Pokédex number, or form.';
    if (keepSelection && results.length) status.textContent += ' Choose a result to change the opponent.';
    selection.hidden = !results.length && !keepSelection;
    if (!results.length) {
      if (!keepSelection) {
        species = null;
        updateOpponent(null, null);
        cancelArtwork();
        refreshAdvice();
      }
      return;
    }

    const items = document.createDocumentFragment();
    const resultButtons = results.map(hit => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      const { entry, region, form } = hit;
      const formLabel = entry.regions[region].forms[form].label;
      button.textContent = region || form ? entry.name + ' · ' + formLabel : entry.name;
      button.addEventListener('click', () => selectSpecies(hit, button));
      if (keepSelection && entry === species && region === regionIndex && form === formIndex) {
        selectedResult = button;
        button.setAttribute('aria-current', 'true');
      }
      item.append(button);
      items.append(item);
      return button;
    });
    resultList.append(items);
    if (keepSelection) chooseFirstResult = () => selectSpecies(results[0], resultButtons[0]);
    else selectSpecies(results[0], resultButtons[0]);
  }

  function selectSpecies(hit, button) {
    chooseFirstResult = null;
    status.textContent = resultList.children.length + ' species found.';
    species = hit.entry;
    regionIndex = hit.region;
    formIndex = hit.form;
    selectedResult?.removeAttribute('aria-current');
    selectedResult = button;
    selectedResult.setAttribute('aria-current', 'true');
    renderSelection();
  }

  function move(axis, step) {
    if (!species) return;
    if (axis === 'region') {
      const next = regionIndex + step;
      if (next < 0 || next >= species.regions.length) return;
      regionIndex = next;
      formIndex = 0;
    } else {
      const next = formIndex + step;
      if (next < 0 || next >= species.regions[regionIndex].forms.length) return;
      formIndex = next;
    }
    renderSelection();
  }

  function renderSelection() {
    const region = species.regions[regionIndex];
    const form = region.forms[formIndex];
    updateOpponent(species.id, form.key);

    $('universalDex').textContent = species.number === null
      ? 'Announced · Pokédex number pending'
      : '#' + String(species.number).padStart(4, '0');
    $('universalName').textContent = species.name;
    $('universalRegion').textContent = region.label;
    updateArtwork(species, form);
    $('universalForm').textContent = form.label === species.name ? form.kind : form.label + ' · ' + form.kind;
    $('universalTypes').innerHTML = form.types.map(pill).join('');
    if (form.evidence === 'possible') $('universalTypes').append(' · Unconfirmed typing');
    $('universalRegionPosition').textContent = 'Region ' + (regionIndex + 1) + ' / ' + species.regions.length;
    $('universalFormPosition').textContent = 'Form ' + (formIndex + 1) + ' / ' + region.forms.length;

    for (const button of buttons) {
      const isRegion = button.dataset.universalAxis === 'region';
      const next = (isRegion ? regionIndex : formIndex) + Number(button.dataset.step);
      const disabled = next < 0 || next >= (isRegion ? species.regions.length : region.forms.length);
      if (disabled && document.activeElement === button) navigation.focus({ preventScroll: true });
      button.disabled = disabled;
    }
    const matchups = match(form.types);
    for (const { predicate, count, chips } of matchupSections) {
      const entries = matchups.filter(entry => predicate(entry.value));
      count.textContent = entries.length;
      chips.replaceChildren();
      for (const entry of entries) {
        const chip = document.createElement('span');
        chip.className = 'chip';
        chip.style.background = colors[entry.type];
        chip.textContent = title(entry.type) + ' ×' + entry.value;
        chips.append(chip);
      }
      if (!entries.length) chips.textContent = 'None';
    }
    refreshAdvice();
  }

  function refreshAdvice() {
    const ticket = encounter.snapshot();
    if (root.hidden || !species) {
      assistantBattleView.update(null);
      assistantCatchView.update(null);
      return;
    }
    const form = species.regions[regionIndex].forms[formIndex];
    const team = selectedTeam && {
      ...selectedTeam,
      members: selectedTeam.members.map(member => {
        const entry = catalogSpecies.get(member.speciesId);
        const form = entry?.regions.flatMap(region => region.forms).find(form => form.key === member.formKey);
        return { ...member, speciesName: entry?.name, form };
      })
    };
    const config = {
      version: catalogVersion,
      opponent: { speciesId: species.id, formKey: form.key, types: form.types },
      ruleset: ticket.ruleset, team, facts: ticket.facts,
      current: () => !root.hidden && encounter.isCurrent(ticket)
    };
    assistantBattleView.update(ticket.mode === 'battle' ? config : null);
    assistantCatchView.update(ticket.mode === 'catch' ? config : null);
  }

  function cancelArtwork() {
    stopArtwork?.();
    stopArtwork = artworkSelection = null;
  }

  function artworkStatus(state, message) {
    artworkFrame.dataset.state = state;
    artworkMessage.textContent = message;
    artworkFrame.replaceChildren(artworkMessage);
    artworkCredit.hidden = true;
    pokedexLink.hidden = state === 'loading';
  }

  function updateArtwork(entry, form) {
    const key = entry.id + '/' + form.key;
    if (key === artworkSelection) return;
    cancelArtwork();
    artworkSelection = key;
    pokedexLink.href = entry.number === null ? officialPokedex
      : officialPokedex + String(entry.number).padStart(4, '0') + '/';

    if (assistantArtwork.local && !assistantArtwork.enabled()) {
      artworkStatus('missing', 'Artwork turned off');
      return;
    }
    if (!assistantArtwork.enabled() || entry.number === null) {
      artworkStatus('missing', 'Exact-form artwork unavailable');
      return;
    }
    artworkStatus('loading', 'Loading exact-form artwork…');
    const alt = form.label === entry.name ? entry.name : entry.name + ' · ' + form.label;
    const ticket = encounter.snapshot();
    stopArtwork = assistantArtwork.load(catalogVersion, entry.id, form.key, alt, {
      // Images are context-bound, but independent of edits to encounter facts.
      current: () => !root.hidden && encounter.isCurrent(ticket, false),
      loaded(image, source) {
        artworkFrame.replaceChildren(image);
        artworkFrame.dataset.state = 'loaded';
        artworkSource.textContent = source;
        artworkCredit.hidden = false;
      },
      missing() { artworkStatus('missing', 'Exact-form artwork unavailable'); }
    });
  }

  function refreshPendingArtwork() {
    if (root.hidden || !species || artworkFrame.dataset.state !== 'loading') return;
    cancelArtwork();
    updateArtwork(species, species.regions[regionIndex].forms[formIndex]);
  }

  function renderMode() {
    const catching = encounter.snapshot().mode === 'catch';
    battleMode.setAttribute('aria-pressed', String(!catching));
    catchMode.setAttribute('aria-pressed', String(catching));
    catchDetails.open = encounterOpen[catching ? 'catch' : 'battle'];
    for (const field of catchOnlyFields) field.hidden = !catching;
    $('universalEncounterDetailsTitle').textContent = catching ? 'Encounter details' : 'Known opponent details';
    renderHpField();
  }

  function renderHpField() {
    const estimated = hpKind.value === 'percent';
    $('universalHpValueField').hidden = encounter.snapshot().mode !== 'catch' || !hpKind.value;
    $('universalHpValueLabel').textContent = estimated ? 'Estimated HP (%)' : 'Exact current HP';
    hpInput.inputMode = estimated ? 'decimal' : 'numeric';
    hpInput.step = estimated ? 'any' : '1';
    if (estimated) hpInput.max = '100';
    else hpInput.removeAttribute('max');
  }

  function showFacts() {
    const { facts } = encounter.snapshot();
    levelInput.value = facts.level ?? '';
    hpKind.value = facts.hp?.kind || '';
    hpInput.value = facts.hp?.value ?? '';
    abilityInput.value = facts.ability;
    movesInput.value = facts.moves.join('\n');
    statusInput.value = facts.status;
    renderHpField();
    showKeepDetails();
  }

  function showKeepDetails() {
    const hasFacts = encounter.hasFacts();
    $('universalKeepDetailsOption').hidden = !hasFacts;
    if (!hasFacts) keepDetails.checked = false;
  }

  function updateOpponent(id, form) {
    const hadFacts = encounter.hasFacts();
    const keep = Boolean(id && hadFacts && keepDetails.checked);
    if (!encounter.selectOpponent(id, form, keep)) return;
    keepDetails.checked = false;
    showFacts();
    encounterStatus.textContent = hadFacts
      ? (keep ? 'Encounter details kept for this selection.' : 'Encounter details cleared.')
      : '';
  }

  function readFacts() {
    if (!species) return;
    const number = input => input.value && input.validity.valid ? input.valueAsNumber : null;
    const hp = number(hpInput);
    encounter.setFacts({
      level: number(levelInput),
      hp: hpKind.value && hp !== null ? { kind: hpKind.value, value: hp } : null,
      ability: abilityInput.value,
      moves: movesInput.value.split(/[\n,]+/),
      status: statusInput.value
    });
    encounterStatus.textContent = '';
    showKeepDetails();
    refreshAdvice();
  }

  function setMode(mode) {
    const previous = encounter.snapshot().mode;
    if (!encounter.setMode(mode)) return;
    encounterOpen[previous] = catchDetails.open;
    renderMode();
    refreshPendingArtwork();
    refreshAdvice();
  }

  function refreshTeams() {
    const noTeam = document.createElement('option');
    noTeam.value = '';
    noTeam.textContent = 'No Team';
    try {
      const { teams, selectedTeamId } = assistantTeamStore.read(localStorage);
      const options = teams.map(team => {
        const option = document.createElement('option');
        option.value = team.teamId;
        option.textContent = team.name;
        return option;
      });
      activeTeam.replaceChildren(noTeam, ...options);
      activeTeam.value = selectedTeamId || '';
      activeTeam.disabled = false;
      teamMessage.hidden = true;
      selectedTeam = teams.find(team => team.teamId === selectedTeamId) || null;
      if (encounter.setTeam(selectedTeam)) {
        refreshPendingArtwork();
        refreshAdvice();
      }
    } catch {
      activeTeam.replaceChildren(noTeam);
      activeTeam.disabled = true;
      teamMessage.textContent = 'Saved teams are unavailable.';
      teamMessage.hidden = false;
      selectedTeam = null;
      if (encounter.setTeam(null)) {
        refreshPendingArtwork();
        refreshAdvice();
      }
    }
  }

  battleMode.addEventListener('click', () => setMode('battle'));
  catchMode.addEventListener('click', () => setMode('catch'));
  activeTeam.addEventListener('change', () => {
    try {
      assistantTeamStore.update(localStorage, data => { data.selectedTeamId = activeTeam.value || null; });
    } catch {
      refreshTeams();
      teamMessage.textContent = 'Could not save the team selection.';
      teamMessage.hidden = false;
      return;
    }
    refreshTeams();
  });
  gameContext.addEventListener('change', () => {
    if (encounter.setRuleset(gameContext.value)) {
      refreshPendingArtwork();
      refreshAdvice();
    }
  });
  hpKind.addEventListener('change', () => {
    hpInput.value = '';
    renderHpField();
    readFacts();
  });
  for (const field of [levelInput, hpInput, abilityInput, movesInput, statusInput]) {
    field.addEventListener('input', readFacts);
  }
  $('universalNewEncounter').addEventListener('click', () => {
    encounter.newEncounter();
    keepDetails.checked = false;
    showFacts();
    encounterStatus.textContent = 'New encounter started.';
    refreshPendingArtwork();
    refreshAdvice();
  });
  document.addEventListener('battlebuddy:teamschanged', refreshTeams);
  $('backupFile').addEventListener('battlebuddy:backuprestored', refreshTeams);
  window.addEventListener('storage', event => {
    if (event.key === assistantTeamStore.key || event.key === null) refreshTeams();
  });
  renderMode();
  showFacts();
  $('universalArtworkOption').hidden = !assistantArtwork.local;
  artworkToggle.addEventListener('change', () => {
    cancelArtwork();
    if (species) updateArtwork(species, species.regions[regionIndex].forms[formIndex]);
  });
  input.addEventListener('input', () => updateSearch());
  $('universalSearchForm').addEventListener('submit', event => {
    event.preventDefault();
    chooseFirstResult?.();
    if (!selection.hidden) navigation.focus();
  });
  browse.addEventListener('click', () => {
    input.value = '';
    updateSearch(true);
    input.focus();
  });
  retry.addEventListener('click', loadCatalog);
  for (const button of buttons) {
    button.addEventListener('click', () => move(button.dataset.universalAxis, Number(button.dataset.step)));
  }
  navigation.addEventListener('keydown', event => {
    const direction = keyboardDirections[event.key];
    if (!direction || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    move(...direction);
  });

  // Lock the first decisive movement to one axis. Ambiguous diagonals cancel.
  swipeArea.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'touch' || event.target.closest('a')) return;
    if (!event.isPrimary) {
      swipe = null;
      return;
    }
    swipe = { id: event.pointerId, x: event.clientX, y: event.clientY, axis: null };
    swipeArea.setPointerCapture(event.pointerId);
  });
  swipeArea.addEventListener('pointermove', event => {
    if (!swipe || event.pointerId !== swipe.id || swipe.axis) return;
    const x = Math.abs(event.clientX - swipe.x);
    const y = Math.abs(event.clientY - swipe.y);
    if (Math.max(x, y) < 24) return;
    if (x > y * 1.35) swipe.axis = 'region';
    else if (y > x * 1.35) swipe.axis = 'form';
    else swipe.axis = 'cancelled';
  });
  swipeArea.addEventListener('pointerup', event => {
    if (!swipe || event.pointerId !== swipe.id) return;
    const { axis, x, y } = swipe;
    swipe = null;
    if (!axis || axis === 'cancelled') return;
    const delta = axis === 'region' ? event.clientX - x : event.clientY - y;
    if (Math.abs(delta) >= 44) move(axis, delta < 0 ? 1 : -1);
  });
  function cancelSwipe(event) {
    if (swipe?.id === event.pointerId) swipe = null;
  }
  swipeArea.addEventListener('pointercancel', cancelSwipe);
  swipeArea.addEventListener('lostpointercapture', cancelSwipe);

  function updateGame() {
    const enabled = document.documentElement.dataset.game === 'battle-assistant';
    root.hidden = !enabled;
    $('legacyLookup').hidden = enabled;
    if (!enabled) {
      refreshAdvice();
      return;
    }
    const active = document.querySelector('nav .tab.active');
    if (active && !assistantTabs.has(active.dataset.tab)) {
      document.querySelector('nav .tab[data-tab="lookup"]').click();
    }
    refreshTeams();
    refreshPendingArtwork();
    refreshAdvice();
    loadCatalog();
  }
  new MutationObserver(updateGame).observe(document.documentElement, {
    attributes: true, attributeFilter: ['data-game']
  });
  updateGame();
})();
