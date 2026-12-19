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
  // Local review uses the established PokéAPI host. Public artwork reuse is pending.
  const localArtwork = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const artworkSources = [
    ['other/official-artwork/', 'Official artwork © Pokémon'],
    ['other/home/', 'Pokémon HOME image © Pokémon'],
    ['', 'Game sprite © Pokémon']
  ];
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
  let artworkIndexUrl = null;
  let artworkIndexPromise = null;
  let artworkSelection = null;
  let artworkRun = 0;
  let pendingArtwork = null;
  let species = null;
  let regionIndex = 0;
  let formIndex = 0;
  let selectedResult = null;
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
      artworkIndexUrl = new URL('artwork.' + manifest.catalogVersion + '.json', manifestUrl);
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

  function updateSearch() {
    if (!catalog) return;
    const query = input.value.trim();
    const results = query ? findSpecies(query) : [];
    selectedResult = null;
    resultList.replaceChildren();
    resultList.scrollTop = 0;
    resultList.hidden = !results.length;
    status.textContent = query
      ? (results.length ? results.length + ' species found.' : 'No Pokémon found.')
      : 'Enter a name, Pokédex number, or form.';
    selection.hidden = !results.length;
    if (!results.length) {
      species = null;
      cancelArtwork();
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
      item.append(button);
      items.append(item);
      return button;
    });
    resultList.append(items);
    selectSpecies(results[0], resultButtons[0]);
  }

  function selectSpecies(hit, button) {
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
  }

  function cancelArtwork() {
    artworkRun++;
    artworkSelection = null;
    if (!pendingArtwork) return;
    pendingArtwork.onload = pendingArtwork.onerror = null;
    pendingArtwork.removeAttribute('src');
    pendingArtwork = null;
  }

  function artworkStatus(state, message) {
    artworkFrame.dataset.state = state;
    artworkMessage.textContent = message;
    artworkFrame.replaceChildren(artworkMessage);
    artworkCredit.hidden = true;
    pokedexLink.hidden = state === 'loading';
  }

  function readArtworkIndex() {
    if (!artworkIndexPromise) {
      artworkIndexPromise = readJson(artworkIndexUrl).catch(error => {
        artworkIndexPromise = null;
        throw error;
      });
    }
    return artworkIndexPromise;
  }

  async function updateArtwork(entry, form) {
    const key = entry.id + '/' + form.key;
    if (key === artworkSelection) return;
    cancelArtwork();
    artworkSelection = key;
    const run = artworkRun;
    pokedexLink.href = entry.number === null ? officialPokedex
      : officialPokedex + String(entry.number).padStart(4, '0') + '/';

    if (localArtwork && !artworkToggle.checked) {
      artworkStatus('missing', 'Artwork turned off');
      return;
    }
    if (!localArtwork || entry.number === null) {
      artworkStatus('missing', 'Exact-form artwork unavailable');
      return;
    }
    artworkStatus('loading', 'Loading exact-form artwork…');

    try {
      const artworkIndex = await readArtworkIndex();
      if (run !== artworkRun) return;
      const id = artworkIndex.pokemonIds[entry.id]?.[form.key];
      if (!Number.isInteger(id) || !/^[a-f0-9]{40}$/.test(artworkIndex.spriteRevision)) {
        artworkStatus('missing', 'Exact-form artwork unavailable');
        return;
      }
      const base = 'https://raw.githubusercontent.com/PokeAPI/sprites/' + artworkIndex.spriteRevision + '/sprites/pokemon/';
      const alt = [entry.name, form.label === entry.name ? null : form.label].filter(Boolean).join(' · ');
      tryArtwork(0);

      function tryArtwork(index) {
        if (run !== artworkRun) return;
        if (index >= artworkSources.length) {
          artworkStatus('missing', 'Exact-form artwork unavailable');
          return;
        }
        const [directory, source] = artworkSources[index];
        const image = new Image();
        image.alt = alt;
        image.decoding = 'async';
        image.draggable = false;
        pendingArtwork = image;
        image.onload = () => {
          if (run !== artworkRun) return;
          pendingArtwork = null;
          artworkFrame.replaceChildren(image);
          artworkFrame.dataset.state = 'loaded';
          artworkSource.textContent = source;
          artworkCredit.hidden = false;
        };
        image.onerror = () => {
          if (run !== artworkRun) return;
          pendingArtwork = null;
          tryArtwork(index + 1);
        };
        image.src = base + directory + id + '.png';
      }
    } catch {
      if (run === artworkRun) artworkStatus('missing', 'Exact-form artwork unavailable');
    }
  }

  $('universalArtworkOption').hidden = !localArtwork;
  artworkToggle.addEventListener('change', () => {
    cancelArtwork();
    if (species) updateArtwork(species, species.regions[regionIndex].forms[formIndex]);
  });
  input.addEventListener('input', updateSearch);
  $('universalSearchForm').addEventListener('submit', event => {
    event.preventDefault();
    if (!selection.hidden) navigation.focus();
  });
  browse.addEventListener('click', () => {
    input.value = '';
    updateSearch();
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
    if (!enabled) return;
    const active = document.querySelector('nav .tab.active');
    if (active && !assistantTabs.has(active.dataset.tab)) {
      document.querySelector('nav .tab[data-tab="lookup"]').click();
    }
    loadCatalog();
  }
  new MutationObserver(updateGame).observe(document.documentElement, {
    attributes: true, attributeFilter: ['data-game']
  });
  updateGame();
})();
