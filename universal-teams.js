(() => {
  const store = assistantTeamStore;
  const panel = $('universalTeams');
  const original = $('originalTeamCollection');
  const status = $('utStatus');
  const teamSelect = $('utTeam');
  const nameForm = $('utNameForm');
  const memberForm = $('utMemberForm');
  const copyForm = $('utCopyForm');
  const speciesSelect = $('utSpecies');
  const formSelect = $('utForm');
  const speciesSearch = $('utSpeciesSearch');
  const artworkCredit = $('utArtworkCredit');
  const abilityInput = $('utAbility');
  const natureInput = $('utNature');
  const natureHint = $('utNatureHint');
  const moveInputs = [...memberForm.querySelectorAll('.ut-move')];
  const suggestions = assistantTeamSuggestions.connect(abilityInput, moveInputs, $('utSuggestionStatus'));
  let catalogPromise = null;
  let catalog = null;
  let nameAction = null;
  let editing = null;
  let editorArtworkKey = null;
  let copyOperation = null;
  let assistant = false;
  const active = data => data.teams.find(team => team.teamId === data.selectedTeamId);

  function option(value, label) {
    const element = document.createElement('option');
    element.value = value;
    element.textContent = label;
    return element;
  }

  natureInput.replaceChildren(option('', 'Not recorded'), ...Object.keys(NATURES).sort().map(nature => {
    const [up, down] = NATURES[nature];
    const effect = up ? '+' + STAT_LABELS[up] + ', −' + STAT_LABELS[down] : 'Neutral';
    return option(nature, title(nature) + ' (' + effect + ')');
  }));

  function updateNatureHint() {
    natureHint.textContent = natureInput.value ? natureSummary(natureInput.value) : '';
  }

  function button(label, action, disabled = false, description) {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = label;
    element.disabled = disabled;
    if (description) element.setAttribute('aria-label', description);
    element.addEventListener('click', action);
    return element;
  }

  function closeEditors() {
    nameForm.hidden = memberForm.hidden = copyForm.hidden = true;
    suggestions.update();
    nameAction = editing = copyOperation = editorArtworkKey = null;
    $('utEditorThumbnail').replaceChildren();
  }

  function thumbnail(speciesId, formKey) {
    const frame = document.createElement('span');
    frame.className = 'ut-thumbnail';
    frame.setAttribute('aria-hidden', 'true');
    frame.textContent = '—';
    if (!$('team').hidden) assistantArtwork.load(catalog?.version, speciesId, formKey, '', {
      current: () => frame.isConnected && !$('team').hidden,
      loaded(image) {
        frame.replaceChildren(image);
        frame.dataset.state = 'loaded';
        artworkCredit.hidden = false;
      }
    });
    return frame;
  }

  function render(data) {
    const team = active(data);
    artworkCredit.hidden = true;
    teamSelect.replaceChildren(option('', 'Choose a team'), ...data.teams.map(entry => option(entry.teamId, entry.name)));
    teamSelect.value = data.selectedTeamId || '';
    $('utRoster').hidden = !team;
    if (!team) return;

    $('utTeamName').textContent = team.name;
    $('utCount').textContent = team.members.length + ' / ' + store.maxMembers + ' Pokémon';
    $('utAdd').disabled = $('utShowCopy').disabled = team.members.length >= store.maxMembers;
    const container = $('utMembers');
    container.replaceChildren();
    if (!team.members.length) {
      const empty = document.createElement('p');
      empty.className = 'hint';
      empty.textContent = 'Add a Pokémon or copy one from an existing collection.';
      container.append(empty);
    }
    for (const [index, member] of team.members.entries()) {
      const species = catalog?.species.get(member.speciesId);
      const name = species?.name || title(member.speciesId || member.copiedFrom.name);
      const formLabel = species?.forms.find(form => form.key === member.formKey)?.label
        || (member.formKey && member.formKey !== 'base' ? title(member.formKey) : '');
      const card = document.createElement('article');
      card.className = 'ut-member';
      const heading = document.createElement('strong');
      heading.textContent = (index + 1) + '. ' + (member.nickname ? member.nickname + ' · ' : '') + name;
      const description = document.createElement('p');
      description.className = 'hint';
      const detail = [formLabel && formLabel !== name ? formLabel : '', member.level ? 'Lv. ' + member.level : '',
        member.speciesId ? '' : 'Confirm species and form', member.ability, member.heldItem].filter(Boolean);
      description.textContent = detail.join(' · ');
      const moves = document.createElement('p');
      moves.textContent = member.moves.filter(Boolean).join(' · ') || 'No moves recorded';
      const actions = document.createElement('div');
      actions.className = 'ut-actions';
      const label = member.nickname || name;
      actions.append(
        button('Edit', () => openMember(member, team.teamId), false, 'Edit ' + label),
        button('↑', () => reorder(team.teamId, member.memberId, -1), index === 0, 'Move ' + label + ' up'),
        button('↓', () => reorder(team.teamId, member.memberId, 1), index === team.members.length - 1, 'Move ' + label + ' down'),
        button('Remove', () => {
          if (confirm('Remove ' + label + ' from ' + team.name + '?')) apply(data => {
            const roster = locateTeam(data, team.teamId);
            roster.members.splice(locateMember(roster, member.memberId), 1);
          }, 'Pokémon removed.');
        }, false, 'Remove ' + label)
      );
      const identity = document.createElement('div');
      identity.className = 'ut-member-heading';
      const details = document.createElement('div');
      details.append(heading, description);
      identity.append(thumbnail(member.speciesId, member.formKey), details);
      card.append(identity, moves, actions);
      container.append(card);
    }
  }

  function refresh(message) {
    try {
      render(store.initialize(localStorage));
      if (message) status.textContent = message;
    } catch (error) {
      status.textContent = error.message;
    }
  }

  function apply(change, message) {
    try {
      const data = store.update(localStorage, change);
      closeEditors();
      render(data);
      status.textContent = message;
      panel.dispatchEvent(new Event('battlebuddy:teamschanged', { bubbles: true }));
      return data;
    } catch (error) {
      status.textContent = 'Could not save: ' + error.message;
      return null;
    }
  }

  function locateTeam(data, id) {
    const team = data.teams.find(entry => entry.teamId === id);
    if (!team) throw Error('That team is no longer saved.');
    return team;
  }

  function locateMember(team, id) {
    const index = team.members.findIndex(member => member.memberId === id);
    if (index < 0) throw Error('That Pokémon is no longer on this team.');
    return index;
  }

  function reorder(teamId, memberId, step) {
    apply(data => {
      const team = locateTeam(data, teamId);
      const index = locateMember(team, memberId);
      const next = index + step;
      if (next < 0 || next >= team.members.length) return;
      [team.members[index], team.members[next]] = [team.members[next], team.members[index]];
    }, 'Team order saved.');
  }

  function readSelected() {
    try {
      return active(store.read(localStorage));
    } catch (error) {
      status.textContent = error.message;
      return null;
    }
  }

  function openName(mode) {
    let data;
    try {
      data = store.read(localStorage);
    } catch (error) {
      status.textContent = error.message;
      return;
    }
    const team = active(data);
    const rename = mode === 'rename';
    if (rename && !team) return;
    closeEditors();
    nameAction = { mode, teamId: team?.teamId };
    nameForm.hidden = false;
    $('utNameLabel').textContent = rename ? 'Rename team' : 'New team name';
    $('utSaveName').textContent = rename ? 'Save name' : 'Create team';
    $('utTemplateField').hidden = rename || !data.teams.length;
    $('utTemplate').replaceChildren(option('', 'Empty team'), ...data.teams.map(entry =>
      option(entry.teamId, 'Copy ' + entry.name)));
    $('utTemplate').value = '';
    const input = $('utName');
    input.value = rename ? team.name : '';
    input.focus();
    input.select();
  }

  async function readJson(url) {
    const response = await fetch(url);
    if (!response.ok) throw Error('Catalog request failed.');
    return response.json();
  }

  function loadCatalog() {
    if (!catalogPromise) {
      catalogPromise = (async () => {
        const manifestUrl = new URL('catalog/manifest.json', document.baseURI);
        const manifest = await readJson(manifestUrl);
        if (manifest.schemaVersion !== 1) throw Error('Unsupported catalog version.');
        const rows = await readJson(new URL(manifest.index.file, manifestUrl));
        const species = new Map(rows.map(([id, number, name, forms]) => [
          id, { id, number, name, forms: forms.map(([key, label, , kind]) => ({ key, label, kind })) }
        ]));
        const providerIds = new Map();
        try {
          // Read only the provider identity map. No artwork requests are needed for copying.
          const map = await assistantArtwork.readIndex(manifest.catalogVersion);
          if (map.catalogVersion === manifest.catalogVersion) {
            for (const [speciesId, forms] of Object.entries(map.pokemonIds)) {
              for (const [formKey, pokemonId] of Object.entries(forms)) {
                if (species.get(speciesId)?.forms.some(form => form.key === formKey)) {
                  providerIds.set(pokemonId, { speciesId, formKey });
                }
              }
            }
          }
        } catch {
          // Copying still preserves the source record's identity for manual resolution.
        }
        catalog = { species, providerIds, version: manifest.catalogVersion };
        return catalog;
      })().catch(error => {
        catalogPromise = null;
        throw error;
      });
    }
    return catalogPromise;
  }

  const normalized = value => value.toLowerCase().replace(/♀/g, 'female').replace(/♂/g, 'male')
    .normalize('NFKD').replace(/[^a-z0-9]/g, '');

  function updateSpeciesOptions(selected) {
    const query = speciesSearch.value.trim();
    const term = normalized(query);
    const numeric = /^#?\s*\d+$/.test(query);
    const choices = [];
    if (catalog) {
      for (const species of catalog.species.values()) {
        if (species.id === selected || (numeric ? species.number === Number(query.replace('#', ''))
          : normalized(species.name).includes(term) || normalized(species.id).includes(term))) {
          choices.push(species);
        }
      }
    }
    const visible = choices.slice(0, 30);
    if (selected && !visible.some(species => species.id === selected)) {
      const saved = catalog?.species.get(selected);
      if (saved) visible.push(saved);
    }
    const placeholder = choices.length ? 'Choose a species' : 'No matching species';
    const entries = visible.map(species => option(species.id, species.name +
      (species.number === null ? ' (announced)' : ' · #' + species.number)));
    if (selected && !visible.some(species => species.id === selected)) entries.push(option(selected, title(selected)));
    speciesSelect.replaceChildren(option('', placeholder), ...entries);
    speciesSelect.value = selected || '';
    speciesSelect.disabled = !catalog;
  }

  function updateForms(selected) {
    const entry = catalog?.species.get(speciesSelect.value);
    const forms = entry?.forms || [];
    const entries = forms.map(form => option(form.key, form.label + (form.kind === 'battle-only' ? ' · Battle-only' : '')));
    if (selected && !forms.some(form => form.key === selected)) entries.push(option(selected, title(selected)));
    formSelect.replaceChildren(...(entries.length ? entries : [option('', 'Choose a species first')]));
    formSelect.value = selected || forms[0]?.key || '';
    formSelect.disabled = !forms.length;
    updateEditorForm();
  }

  function updateEditorForm() {
    updateEditorIdentity();
    suggestions.update(catalog?.version, speciesSelect.value, formSelect.value);
  }

  function updateEditorIdentity() {
    const { member } = editing || {};
    const species = catalog?.species.get(speciesSelect.value);
    const form = species?.forms.find(entry => entry.key === formSelect.value);
    const nickname = $('utNickname').value.trim();
    const name = species?.name || (member?.copiedFrom ? title(member.copiedFrom.name) : '');
    $('utEditorIdentity').textContent = [nickname, name, form?.label === name ? '' : form?.label].filter(Boolean).join(' · ');
    const key = [catalog?.version, speciesSelect.value, formSelect.value].join('/');
    if (editorArtworkKey !== key) {
      editorArtworkKey = key;
      $('utEditorThumbnail').replaceChildren(thumbnail(speciesSelect.value, formSelect.value));
    }
  }

  function openMember(member, teamId) {
    closeEditors();
    const draft = editing = { member, teamId };
    memberForm.hidden = false;
    $('utMemberHeading').textContent = member ? 'Edit Pokémon' : 'Add Pokémon';
    $('utCopiedFrom').hidden = !member?.copiedFrom;
    if (member?.copiedFrom) {
      const source = member.copiedFrom;
      const gameName = source.game === 'shield' ? 'Shield' : 'Legends: Z-A';
      $('utCopiedFrom').textContent = 'Copied from ' + gameName + ' ' + (source.collection === 'team' ? 'Party' : 'Box') +
        ' · ' + title(source.name) + (member.speciesId ? '' : ' · Confirm the exact form when known.');
    }
    speciesSearch.value = '';
    $('utNickname').value = member?.nickname || '';
    $('utLevel').value = member?.level ?? '';
    abilityInput.value = member?.ability || '';
    natureInput.value = member?.nature || '';
    updateNatureHint();
    $('utHeldItem').value = member?.heldItem || '';
    moveInputs.forEach((input, index) => { input.value = member?.moves[index] || ''; });
    updateSpeciesOptions(member?.speciesId);
    updateForms(member?.formKey);
    $('utMemberHeading').focus();
    $('utCatalogStatus').hidden = !!catalog;
    if (!catalog) {
      $('utCatalogStatus').textContent = 'Loading species and forms…';
      loadCatalog().then(() => {
        if (editing !== draft) return;
        $('utCatalogStatus').hidden = true;
        updateSpeciesOptions(member?.speciesId);
        updateForms(member?.formKey);
      }).catch(() => {
        if (editing === draft) $('utCatalogStatus').textContent = 'Species catalog unavailable. Reopen the editor to retry.';
      });
    }
  }

  function sourceRecords() {
    const [sourceGame, collection] = $('utSource').value.split('/');
    return { sourceGame, collection, records: gameCollections[sourceGame][collection] };
  }

  function renderCopyOptions() {
    const { records } = sourceRecords();
    const picker = $('utSourcePokemon');
    picker.replaceChildren(option('', records.length ? 'Choose a Pokémon' : 'This collection is empty'),
      ...records.map(record => option(record.recordId, (record.nickname ? record.nickname + ' · ' : '') +
        title(record.name) + (record.level ? ' · Lv. ' + record.level : ''))));
    picker.disabled = !records.length;
    $('utCopy').disabled = true;
  }

  $('utCreate').addEventListener('click', () => openName('create'));
  $('utRename').addEventListener('click', () => openName('rename'));
  teamSelect.addEventListener('change', () => apply(data => {
    data.selectedTeamId = teamSelect.value || null;
  }, 'Team selection saved.'));
  $('utDelete').addEventListener('click', () => {
    const team = readSelected();
    if (!team || !confirm('Delete ' + team.name + ' and its builds?')) return;
    apply(data => {
      data.teams = data.teams.filter(entry => entry.teamId !== team.teamId);
      if (data.selectedTeamId === team.teamId) data.selectedTeamId = data.teams[0]?.teamId || null;
    }, 'Team deleted.');
  });
  $('utCancelName').addEventListener('click', closeEditors);
  $('utCancelMember').addEventListener('click', closeEditors);
  $('utCancelCopy').addEventListener('click', closeEditors);
  nameForm.addEventListener('submit', event => {
    event.preventDefault();
    if (!nameAction) return;
    const name = $('utName').value.trim();
    const { mode, teamId } = nameAction;
    apply(data => {
      if (mode === 'rename') {
        locateTeam(data, teamId).name = name;
        return;
      }
      const templateId = $('utTemplate').value;
      const team = templateId ? store.duplicate(locateTeam(data, templateId), name, newPokemonId)
        : { teamId: newPokemonId(), name, members: [] };
      data.teams.push(team);
      data.selectedTeamId = team.teamId;
    }, 'Team saved.');
  });
  $('utAdd').addEventListener('click', () => {
    const team = readSelected();
    if (team && team.members.length < store.maxMembers) openMember(null, team.teamId);
  });
  speciesSearch.addEventListener('input', () => updateSpeciesOptions(speciesSelect.value));
  speciesSelect.addEventListener('change', () => updateForms(null));
  formSelect.addEventListener('change', updateEditorForm);
  $('utNickname').addEventListener('input', updateEditorIdentity);
  natureInput.addEventListener('change', updateNatureHint);
  memberForm.addEventListener('submit', event => {
    event.preventDefault();
    if (!editing) return;
    const { member, teamId } = editing;
    const build = {
      ...member,
      memberId: member?.memberId || newPokemonId(),
      speciesId: speciesSelect.value || null,
      formKey: formSelect.value || null,
      nickname: $('utNickname').value.trim(),
      level: $('utLevel').value ? Number($('utLevel').value) : null,
      ability: abilityInput.value.trim(),
      nature: natureInput.value,
      heldItem: $('utHeldItem').value.trim(),
      moves: moveInputs.map(input => input.value.trim())
    };
    while (build.moves.at(-1) === '') build.moves.pop();
    apply(data => {
      if (!build.speciesId && !member?.copiedFrom) throw Error('Choose a species and form first.');
      const team = locateTeam(data, teamId);
      if (member) team.members[locateMember(team, member.memberId)] = build;
      else team.members.push(build);
    }, 'Pokémon saved.');
  });
  $('utShowCopy').addEventListener('click', () => {
    closeEditors();
    copyForm.hidden = false;
    renderCopyOptions();
    $('utSource').focus();
  });
  $('utSource').addEventListener('change', () => { copyOperation = null; renderCopyOptions(); });
  $('utSourcePokemon').addEventListener('change', () => {
    copyOperation = null;
    $('utCopy').disabled = !$('utSourcePokemon').value;
  });
  copyForm.addEventListener('submit', async event => {
    event.preventDefault();
    const selected = readSelected();
    const { sourceGame, collection, records } = sourceRecords();
    const originalRecord = records.find(record => record.recordId === $('utSourcePokemon').value);
    if (!selected || !originalRecord || copyOperation) return;
    const operation = copyOperation = {};
    const record = JSON.parse(JSON.stringify(originalRecord));
    $('utCopy').disabled = true;
    status.textContent = 'Copying Pokémon…';
    const lookup = await loadCatalog().catch(() => null);
    if (copyOperation !== operation) return;
    copyOperation = null;
    const copy = store.copyMember(record, sourceGame, collection, lookup?.providerIds.get(record.id), newPokemonId);
    if (!apply(data => { locateTeam(data, selected.teamId).members.push(copy); },
      copy.speciesId ? 'Pokémon copied to ' + selected.name + '.' : 'Pokémon copied. Open Edit to confirm its species and form.')){
      $('utCopy').disabled = false;
    }
  });

  function showTeams() {
    const enabled = document.documentElement.dataset.game === 'battle-assistant';
    panel.hidden = !enabled;
    if (enabled !== assistant || !enabled) original.open = !enabled;
    assistant = enabled;
    closeEditors();
    if (enabled) refresh();
  }
  $('backupFile').addEventListener('battlebuddy:backuprestored', showTeams);
  window.addEventListener('storage', event => {
    if (event.key === store.key && assistant) {
      closeEditors();
      refresh('Teams updated from another tab.');
    }
  });
  document.querySelector('.tab[data-tab="team"]').addEventListener('click', () => {
    if (!assistant) return;
    refresh();
    loadCatalog().then(() => {
      if (assistant && !editing) refresh();
    }).catch(() => {});
  });
  new MutationObserver(showTeams).observe(document.documentElement, {
    attributes: true, attributeFilter: ['data-game']
  });
  showTeams();
})();
