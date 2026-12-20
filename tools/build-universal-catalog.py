#!/usr/bin/env python3
"""Build the read-only universal search catalog from pinned, public text data."""

import argparse
import csv
import gzip
import hashlib
import json
import re
import unicodedata
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
POKEAPI = "b5b860c21d16c158c53cf5a26bc576fac17ea1e9"
SHOWDOWN = "71f3f3178ae50583272f9686a29c6c3a877f3e6f"
ANNOUNCEMENT = "https://windswaves.pokemon.com/en-us/"
EXPECTED_NATIONAL_NUMBERS = set(range(1, 1026))
INDEX_BUDGET = 30 * 1024
TABLES = (
    "pokemon_species", "pokemon_species_names", "pokemon_dex_numbers",
    "pokemon", "pokemon_forms", "pokemon_form_names", "pokemon_types",
    "pokemon_stats", "pokemon_abilities", "abilities", "types",
    "moves", "move_changelog", "pokemon_moves", "version_groups", "pokedexes",
)
SOURCE_SHA256 = {
    "abilities.csv": "cdbb24eef35c25b60d0b8d11c444e5463b2265625db7dc4e81095ac12b3fdddc",
    "move_changelog.csv": "e0cc6a1952c8080bbc3593b23a1e8edfd94aab05508470a3347fa6f5fce02088",
    "moves.csv": "bda125c910e66d1117e7c9547f981aa137d9fb70fe1cba417d8c85590618d7eb",
    "pokedex.ts": "ba2ccdbbcf29a8242f4de6f48cb64135b696559ff24fa789c4c83da3bf5a0850",
    "pokedexes.csv": "aa6570e15092f80750431a59a8712410cc114d74ffffb75b3334df64b33b3d07",
    "pokemon.csv": "eb8a7f59134bf3763a0f3072a7794cb097413e6f6027c380a92dd8d63082ab80",
    "pokemon_abilities.csv": "ded19b969cc7ba6d34e391d9465b1071939f78c6d979817910eb0901e088439a",
    "pokemon_dex_numbers.csv": "a4bf39df460f40a72af05c27c06b475783b21298692efb970ccf60b2eac1bd89",
    "pokemon_form_names.csv": "611518a329d2eb94f225ca8819aaf43829214d067ada6bf2837641fde0dd3cbe",
    "pokemon_forms.csv": "99bf8f7ad4dc1f2e291357a090cef6a575623ec3cbf9030d0e33656e6e608ae2",
    "pokemon_moves.csv": "24e0ace4ae8841e8879864b11247a5ad7058f34898b53f89df541284fc0847df",
    "pokemon_species.csv": "e66e2eeb25fd3836b0ebab6bf87bbf01960aa3c0555e2bac495fa8393c5e0c45",
    "pokemon_species_names.csv": "dccdc3dfaae50ab69802b97eeeb7418d5aadf00664366d0c91f73c02345850ce",
    "pokemon_stats.csv": "fa2c44263a3706468682fefc3e0b3c4f5487fe9febed7d4ebcd6939c34b16aa8",
    "pokemon_types.csv": "f1fc4bfd657a034ea3bf6972423b10276424aa068577b304a78a08996425ba05",
    "types.csv": "37f039c8d722f47d51ba1c5c5ecf9b7007235b1a9a1af2827645c777b70307c8",
    "version_groups.csv": "28da8d89d8eb4966941f81a9e62b3990510ed4d76dd774158246551a8e7707a7"
}
PROVISIONAL = (
    ("browt", "Browt", "grass", "overgrow"),
    ("pombon", "Pombon", "fire", "blaze"),
    ("gecqua", "Gecqua", "water", "torrent"),
)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read_inputs(cache):
    inputs = {
        f"{name}.csv": f"https://raw.githubusercontent.com/PokeAPI/pokeapi/{POKEAPI}/data/v2/csv/{name}.csv"
        for name in TABLES
    }
    inputs["pokedex.ts"] = (
        f"https://raw.githubusercontent.com/smogon/pokemon-showdown/{SHOWDOWN}/data/pokedex.ts"
    )

    def read(item):
        name, url = item
        file = cache / name
        cached = file.exists()
        if cached:
            data = file.read_bytes()
        else:
            with urlopen(url, timeout=60) as response:
                data = response.read()
        require(hashlib.sha256(data).hexdigest() == SOURCE_SHA256[name],
                f"Input digest mismatch for {file}; use a fresh source directory")
        if not cached:
            file.write_bytes(data)
        return name, data

    cache.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(max_workers=6) as pool:
        return dict(pool.map(read, inputs.items()))


def rows(inputs, name):
    return csv.DictReader(inputs[f"{name}.csv"].decode("utf-8").splitlines(keepends=True))


def grouped(items, field):
    result = defaultdict(list)
    for row in items:
        result[row[field]].append(row)
    return result


def normalized(text):
    text = unicodedata.normalize("NFKD", text.lower().replace("♀", " female").replace("♂", " male"))
    return re.sub("[^a-z0-9]", "", text)


def english_names(inputs, table, key):
    return {r[key]: r for r in rows(inputs, table) if r["local_language_id"] == "9"}


def showdown_forms(source):
    """Read literal fields from top-level Pokédex entries, without executing TypeScript."""
    source = source.decode("utf-8")
    sections = list(re.finditer(r'^\t("?)([a-z0-9]+)\1: \{', source, re.MULTILINE))
    result = {}
    for section, next_section in zip(sections, sections[1:] + [None]):
        block = source[section.end():next_section.start() if next_section else len(source)]
        number = re.search(r"^\t\tnum: (\d+),", block, re.MULTILINE)
        if not number or int(number[1]) not in EXPECTED_NATIONAL_NUMBERS:
            continue
        types = re.search(r"^\t\ttypes: (\[[^\n]+\]),", block, re.MULTILINE)
        require(types is not None, f"Missing literal Showdown types for {section[2]}")
        result[section[2]] = (int(number[1]), tuple(t.lower() for t in json.loads(types[1])))
    require({number for number, _ in result.values()} == EXPECTED_NATIONAL_NUMBERS,
            "Showdown species comparison is incomplete")
    return result


def build_index(inputs):
    species = grouped(rows(inputs, "pokemon_species"), "id")
    pokemon = grouped(rows(inputs, "pokemon"), "species_id")
    national = grouped((r for r in rows(inputs, "pokemon_dex_numbers")
                        if r["pokedex_id"] == "1"), "species_id")
    names = english_names(inputs, "pokemon_species_names", "pokemon_species_id")
    form_names = english_names(inputs, "pokemon_form_names", "pokemon_form_id")
    forms = grouped(rows(inputs, "pokemon_forms"), "pokemon_id")
    types = grouped(rows(inputs, "pokemon_types"), "pokemon_id")
    stats = grouped(rows(inputs, "pokemon_stats"), "pokemon_id")
    abilities = grouped(rows(inputs, "pokemon_abilities"), "pokemon_id")
    type_names = {int(r["id"]): r["identifier"] for r in rows(inputs, "types")
                  if 1 <= int(r["id"]) <= 18}
    ability_ids = {r["id"] for r in rows(inputs, "abilities")}
    type_codes = {name: code for code, name in type_names.items()}
    showdown = showdown_forms(inputs["pokedex.ts"])
    candidates = []
    excluded = []
    absent_abilities = []
    typing_conflicts = []
    unmatched = []
    index = []
    variety_species = {}
    require(set(species) == set(national), "National index and species table disagree")
    require(set(pokemon) == set(species), "A variety has no species or a species has no varieties")

    def mechanics(pokemon_id):
        return (
            tuple(int(r["type_id"]) for r in sorted(types[pokemon_id], key=lambda r: int(r["slot"]))),
            frozenset((r["stat_id"], r["base_stat"]) for r in stats[pokemon_id]),
            frozenset((r["slot"], r["ability_id"], r["is_hidden"]) for r in abilities[pokemon_id]),
        )

    for species_id, records in species.items():
        require(len(records) == len(national[species_id]) == 1, f"Duplicate species mapping {species_id}")
        number = int(national[species_id][0]["pokedex_number"])
        slug = records[0]["identifier"]
        name = names.get(species_id, {}).get("name")
        defaults = [r for r in pokemon[species_id] if r["is_default"] == "1"]
        require(name and len(defaults) == 1, f"Missing name or unique default for {slug}")
        base_id = defaults[0]["id"]
        baseline = mechanics(base_id)
        ordered = [defaults[0]] + sorted(
            (r for r in pokemon[species_id] if r["id"] != base_id),
            key=lambda r: (
                min((int(f["form_order"]) for f in forms[r["id"]] if f["form_order"]), default=999),
                int(r["id"]),
            ),
        )
        summaries = []
        for variety in ordered:
            pokemon_id = variety["id"]
            require(pokemon_id not in variety_species, f"Duplicate Pokémon ID {pokemon_id}")
            variety_species[pokemon_id] = species_id
            identifier = variety["identifier"]
            is_base = pokemon_id == base_id
            typing, stat_slots, ability_slots = mechanics(pokemon_id)
            require(1 <= len(typing) <= 2 and len(set(typing)) == len(typing)
                    and set(typing) <= type_names.keys(), f"Invalid typing for {identifier}")
            require({slot for slot, _ in stat_slots} == set("123456") and len(stat_slots) == 6,
                    f"Invalid base stats for {identifier}")
            require(all(ability in ability_ids for _, ability, _ in ability_slots),
                    f"Unknown ability reference for {identifier}")
            if not ability_slots:
                absent_abilities.append(identifier)
            source_matches = showdown.get(normalized(identifier))
            poke_types = tuple(type_names[code] for code in typing)
            matched = source_matches is not None and source_matches[0] == number
            disputed = matched and set(source_matches[1]) != set(poke_types)
            if not matched:
                unmatched.append(identifier)
            elif disputed:
                typing_conflicts.append({
                    "form": identifier, "pokeapi": poke_types, "showdown": source_matches[1],
                    "resolution": "possible; requires ruleset review",
                })

            battle_only = any(f["is_battle_only"] == "1" or f["is_mega"] == "1" for f in forms[pokemon_id])
            differs = any(a and b and a != b for a, b in zip((typing, stat_slots, ability_slots), baseline))
            if not (is_base or battle_only or differs):
                excluded.append(identifier)
                continue

            representative = next((f for f in forms[pokemon_id] if f["is_default"] == "1"), {})
            key = "base" if is_base else identifier.removeprefix(slug + "-")
            official = form_names.get(representative.get("id"), {})
            label = official.get("form_name") or (name if is_base else key.replace("-", " ").title())
            aliases = {}
            for alias in (official.get("pokemon_name"), identifier, key.replace("paldea-", "").replace("-", " ")):
                if alias and alias != "base":
                    aliases.setdefault(normalized(alias), alias)
            for redundant in (name, label, slug, f"{name} {label}"):
                aliases.pop(normalized(redundant), None)
            kind = "base" if is_base else "battle-only" if battle_only else "alternate"
            summary = [key, label, typing, kind]
            if aliases or disputed:
                summary.append(list(aliases.values()))
            if disputed:
                summary.append("possible")
            summaries.append(summary)
            if not is_base:
                candidates.append(identifier)

        index.append([slug, number, name, summaries])

    provisional_evidence = {}
    known_abilities = {r["identifier"] for r in rows(inputs, "abilities")}
    for slug, name, pokemon_type, ability in PROVISIONAL:
        require(ability in known_abilities, f"Unknown announced ability for {slug}")
        index.append([slug, None, name, [["base", name, [type_codes[pokemon_type]], "base"]]])
        provisional_evidence[slug] = {
            "source": ANNOUNCEMENT,
            "confirmed": {"name": name, "type": pokemon_type, "announcedAbility": ability},
            "unknown": ["nationalDexNumber", "baseStats", "completeAbilitySlots", "learnset", "releasedAvailability"],
        }

    index.sort(key=lambda r: (r[1] is None, r[1] or 0, r[0]))
    coverage = {
        "numberedSpecies": len(species), "provisionalSpecies": len(PROVISIONAL),
        "sourceVarieties": len(variety_species), "candidateAlternates": len(candidates),
        "candidateCoverage": "audited candidates; exhaustive form coverage is unknown",
        "candidateAlternatesWithTypes": len(candidates),
        "candidateAlternatesWithSixStats": len(candidates),
        "candidateAlternatesWithAbilityRows": len(set(candidates) - set(absent_abilities)),
        "alternateVarietiesOutsideCandidateRule": sorted(excluded),
        "varietiesWithoutAbilityRows": sorted(absent_abilities),
        "showdownIdentifierMatches": len(variety_species) - len(unmatched),
        "showdownUnmatchedVarieties": sorted(unmatched),
        "showdownTypingConflicts": sorted(typing_conflicts, key=lambda r: r["form"]),
        "provisionalEvidence": provisional_evidence,
    }
    return index, type_names, coverage, variety_species


def audit_moves_and_availability(inputs, variety_species):
    moves = list(rows(inputs, "moves"))
    move_ids = {r["id"] for r in moves}
    groups = {r["id"]: r["identifier"] for r in rows(inputs, "version_groups")}
    learnsets = defaultdict(set)
    counts = defaultdict(int)
    for r in rows(inputs, "pokemon_moves"):
        group = r["version_group_id"]
        pokemon_id = r["pokemon_id"]
        require(group in groups and pokemon_id in variety_species and r["move_id"] in move_ids,
                f"Invalid learnset reference {r}")
        learnsets[group].add(pokemon_id)
        counts[group] += 1

    core_ids = {r["id"] for r in moves if int(r["id"]) < 10000}
    historical = [r for r in rows(inputs, "move_changelog") if r["move_id"] in core_ids]
    dex_names = {r["id"]: r["identifier"] for r in rows(inputs, "pokedexes")}
    dex = grouped(rows(inputs, "pokemon_dex_numbers"), "pokedex_id")
    return {
        "coreMoveRows": len(core_ids), "supplementalMoveRows": len(moves) - len(core_ids),
        "coreMovesWithoutEffectId": sum(r["id"] in core_ids and not r["effect_id"] for r in moves),
        "historicalMoveRows": len(historical),
        "movesWithHistoricalRows": len({r["move_id"] for r in historical}),
        "historicalVersionGroups": len({r["changed_in_version_group_id"] for r in historical}),
        "learnsetSourceRows": sum(counts.values()),
        "varietiesWithoutAnyLearnsetRows": len(variety_species) - len(set().union(*learnsets.values())),
        "learnsetsByVersionGroup": {
            name: {"rows": counts[group], "varieties": len(learnsets[group]),
                   "species": len({variety_species[i] for i in learnsets[group]})}
            for group, name in groups.items()
        },
        "speciesByRegionalDex": {
            name: len({r["species_id"] for r in dex[dex_id]}) for dex_id, name in dex_names.items()
        },
        "availabilityPolicy": "Dex membership and learnset rows are evidence only. Missing rows mean unknown.",
    }


def validate_index(index, type_names, coverage):
    ids = {r[0] for r in index}
    numbers = [r[1] for r in index if r[1] is not None]
    require(len(ids) == len(index), "Duplicate catalog species ID")
    require(set(numbers) == EXPECTED_NATIONAL_NUMBERS and len(numbers) == len(set(numbers)),
            "Missing or duplicate National Dex numbers")
    require(numbers == sorted(numbers), "National Dex browsing order is invalid")
    for identifier, number, name, forms in index:
        require(identifier and name and forms and forms[0][0] == "base", f"Invalid default for {identifier}")
        require(len({f[0] for f in forms}) == len(forms), f"Duplicate form key in {identifier}")
        require((number is None) == (identifier in coverage["provisionalEvidence"]),
                f"Missing provenance or invented number for {identifier}")
        require(all(set(f[2]) <= type_names.keys() and f[2] for f in forms), f"Invalid type for {identifier}")
    fixtures = {
        "tauros": {"base": (1,), "paldea-combat-breed": (2,), "paldea-blaze-breed": (2, 10),
                   "paldea-aqua-breed": (2, 11)},
        "rotom": {"base": (13, 8), "heat": (13, 10), "wash": (13, 11), "frost": (13, 15),
                  "fan": (13, 3), "mow": (13, 12)},
        "altaria": {"base": (16, 3), "mega": (16, 18)},
        "deoxys": {"base": (14,), "attack": (14,), "defense": (14,), "speed": (14,)},
        "wooper": {"base": (11, 5), "paldea": (4, 5)},
    }
    by_id = {r[0]: r[3] for r in index}
    for name, expected in fixtures.items():
        actual = {r[0]: tuple(r[2]) for r in by_id[name]}
        require(actual.keys() == expected.keys(), f"Unexpected form set for {name}")
        require(all(actual[key] == typing for key, typing in expected.items()), f"Unexpected typing for {name}")
    tauros_aqua = next(f for f in by_id["tauros"] if f[0] == "paldea-aqua-breed")
    aqua_aliases = tauros_aqua[4] if len(tauros_aqua) > 4 else []
    require(any(normalized(alias) == "aquabreed" for alias in [tauros_aqua[1], *aqua_aliases]),
            "Aqua Breed must be a searchable form alias")


def encode(value, compact=False):
    return (json.dumps(value, ensure_ascii=False, indent=None if compact else 2,
                       separators=(",", ":") if compact else None) + "\n").encode("utf-8")


def generate(inputs, output):
    index, type_names, coverage, variety_species = build_index(inputs)
    coverage.update(audit_moves_and_availability(inputs, variety_species))
    validate_index(index, type_names, coverage)
    index_data = encode(index, compact=True)
    compressed_size = len(gzip.compress(index_data, mtime=0))
    require(compressed_size <= INDEX_BUDGET, f"Compressed search index exceeds budget: {compressed_size}")
    report_data = encode(coverage)
    input_hashes = {name: hashlib.sha256(data).hexdigest() for name, data in sorted(inputs.items())}
    version = "1-" + hashlib.sha256(encode([input_hashes, PROVISIONAL, ANNOUNCEMENT,
                                             hashlib.sha256(index_data).hexdigest(),
                                             hashlib.sha256(report_data).hexdigest()])).hexdigest()[:12]
    manifest = {
        "schemaVersion": 1, "catalogVersion": version, "locale": "en",
        "sources": {
            "pokeapi": {"repository": "PokeAPI/pokeapi", "revision": POKEAPI},
            "showdown": {"repository": "smogon/pokemon-showdown", "revision": SHOWDOWN},
            "provisional": {"announcement": ANNOUNCEMENT, "snapshot": "manually transcribed in generator"},
        },
        "inputSha256": input_hashes,
        "index": {"file": f"search-index.{version}.json", "bytes": len(index_data),
                  "gzipBytes": compressed_size, "sha256": hashlib.sha256(index_data).hexdigest()},
        "coverage": {"file": f"coverage.{version}.json", "bytes": len(report_data),
                     "sha256": hashlib.sha256(report_data).hexdigest()},
        "speciesFields": ["id", "nationalDexNumber", "name", "forms"],
        "formFields": ["key", "label", "typeIds", "kind", "aliases (optional)", "typeEvidence (optional)"],
        "typeIds": type_names,
        "ordering": "Default form first; numbered species in National Dex order, then provisional species by ID.",
        "evidence": {
            "confirmed": "Default type evidence when omitted; identity and baseline types come from the recorded primary source.",
            "possible": "Explicit type evidence for unresolved source conflicts. Every non-default form is an audited candidate.",
            "unknown": "Missing values and game-specific coverage remain unknown until explicitly verified.",
        },
        "artwork": "placeholder",
    }
    output.mkdir(parents=True, exist_ok=True)
    for filename, contents in ((manifest["index"]["file"], index_data),
                               (manifest["coverage"]["file"], report_data),
                               ("manifest.json", encode(manifest))):
        temporary = output / f".{filename}.tmp"
        temporary.write_bytes(contents)
        temporary.replace(output / filename)
    print(f"{version}: {len(index)} species, {sum(len(r[3]) for r in index)} forms; "
          f"index {len(index_data)} bytes, {compressed_size} bytes gzip")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "catalog")
    parser.add_argument("--source-dir", type=Path, required=True,
                        help="Directory of cached pinned inputs; missing files are fetched.")
    args = parser.parse_args()
    generate(read_inputs(args.source_dir), args.output)


if __name__ == "__main__":
    main()
