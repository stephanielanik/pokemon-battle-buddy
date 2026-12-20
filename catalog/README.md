# Universal catalog

This catalog serves Stage 1. Existing lookup screens do not read it. The generated manifest points to a compact English index and a separate source coverage report. Browser consumers can fetch the manifest, use its field lists to decode the index, and load versioned files by their manifest URLs. Detailed records are reserved for a later stage. The manifest specifies placeholder artwork.

## Rebuild and validate

Run this from the repository root with Python 3.9 or later:

```sh
python3 tools/build-universal-catalog.py --source-dir /tmp/battle-buddy-catalog-sources
```

The tool fetches missing text inputs from the pinned revisions. It checks the expected SHA-256 of every input, including cached copies. Use a fresh cache directory when revising the source pins. To compare builds without writing to the checked-in catalog, pass `--output /path/to/temporary-directory`. Generated filenames are versioned by content and the manifest is written last. Remove superseded versioned files when preparing a catalog update.

## Index conventions

- Species rows contain an ID, National Dex number, English name, and ordered forms. Use a species ID and a form key together to identify a form. The source identifier seeds each stable ID in this release. Retain published IDs through a mapping if an upstream name or default changes.
- Forms place the default first. Other forms follow provider form order with provider ID as the tie-breaker. The index includes baseline typing for an immediate chart calculation. A form's kind describes how it is represented. All non-default entries are audited candidates.
- Provisional species have a null National Dex number and follow numbered species. The coverage report lists the announced facts and remaining unknowns. When a number is confirmed, retain the stable species ID and move the record into numbered order.
- Search can normalize the species ID, display name, combined species and form label, and optional form aliases. A form alias belongs to its parent species and can preselect the matching form.
- Confirmed baseline data comes from the recorded primary source. Unresolved direct typing disagreements use possible evidence. Missing facts and game availability are unknown unless scoped evidence establishes otherwise. Coverage metrics describe presence in a source and are not completeness claims.

The coverage report lists alternate varieties outside the candidate rule, ability gaps, unmatched Showdown names, any direct typing disagreements, and move and learnset coverage. The index includes neither artwork nor player data.

## Assistant Battle data

Generate the supplemental lookup asset against the current pinned catalog:

```sh
python3 tools/build-universal-battle-data.py --source-dir /tmp/battle-buddy-catalog-sources
```

The asset stores PokéAPI move properties and per-form offensive stats and ability slots. It also records positive move presence in the Sword/Shield and Scarlet/Violet version groups. That evidence does not confirm that an individual form or configured build can use a move in the selected game. Pinned Showdown fields identify timing-independent move metadata such as fixed hit counts and conditional properties. The Assistant reads this asset only for Battle Lookup. The Z-A context instead reads the existing Z-A move slice for a type-only comparison.
