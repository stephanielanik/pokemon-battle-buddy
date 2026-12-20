#!/usr/bin/env python3
"""Generate compact, revision-pinned data for Assistant Battle Lookup."""

import argparse
import hashlib
import json
import re
import runpy
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
CATALOG = runpy.run_path(str(ROOT / "tools/build-universal-catalog.py"))
EXTRA = {
    "move_names.csv": ("PokeAPI/pokeapi", CATALOG["POKEAPI"], "data/v2/csv/move_names.csv",
                       "4c7956f12f3fdbaa6897ac61f8235d2d9ecb78d8428247692b4d56eb486e6ad4"),
    "moves.ts": ("smogon/pokemon-showdown", CATALOG["SHOWDOWN"], "data/moves.ts",
                 "2f65fb16bc8431e14c6032149ae8790b8926562b44eda6cc47a9feee7a922fa2"),
}


def read_extra(cache):
    result = {}
    for name, (repo, revision, resource, digest) in EXTRA.items():
        path = cache / name
        if path.exists():
            value = path.read_bytes()
        else:
            with urlopen(f"https://raw.githubusercontent.com/{repo}/{revision}/{resource}", timeout=60) as response:
                value = response.read()
        CATALOG["require"](hashlib.sha256(value).hexdigest() == digest, f"Input digest mismatch for {path}")
        if not path.exists():
            path.write_bytes(value)
        result[name] = value
    return result


def build_moves(inputs):
    rows = CATALOG["rows"]
    types = {r["id"]: r["identifier"] for r in rows(inputs, "types")}
    names = CATALOG["english_names"](inputs, "move_names", "move_id")
    version_groups = {"sword-shield": 1, "scarlet-violet": 2}
    masks = {r["id"]: version_groups[r["identifier"]] for r in rows(inputs, "version_groups")
             if r["identifier"] in version_groups}
    observed = {}
    for row in rows(inputs, "pokemon_moves"):
        if row["version_group_id"] in masks:
            move_id = row["move_id"]
            observed[move_id] = observed.get(move_id, 0) | masks[row["version_group_id"]]

    source = inputs["moves.ts"].decode("utf-8")
    sections = list(re.finditer(r'^\t("?)([a-z0-9]+)\1: \{', source, re.MULTILINE))
    showdown = {s[2]: source[s.end():n.start() if n else len(source)]
                for s, n in zip(sections, sections[1:] + [None])}
    categories = {"1": "status", "2": "physical", "3": "special"}
    moves = []
    catch_effects = {}
    for row in rows(inputs, "moves"):
        move_id, slug = row["id"], row["identifier"]
        if int(move_id) >= 10000 or not int(row["type_id"]) in range(1, 19):
            continue
        block = showdown.get(CATALOG["normalized"](slug), "")
        field = lambda name: re.search(r"^\t\t" + name + r": ([^\n]+)", block, re.MULTILINE)
        has = lambda pattern: bool(re.search(r"^\t\t" + pattern, block, re.MULTILINE))
        name = names.get(move_id, {}).get("name", slug.replace("-", " ").title())
        accuracy = field("accuracy")
        hit = field("multihit")
        fixed_hit = re.fullmatch(r"(\d+),", hit[1]) if hit else None
        flags = []
        if has(r"onModifyType\b") or slug in {"hidden-power", "weather-ball", "judgment", "natural-gift",
              "techno-blast", "multi-attack", "revelation-dance", "terrain-pulse", "tera-blast",
              "tera-starstorm", "aura-wheel", "raging-bull", "ivy-cudgel", "struggle"}:
            flags.append("variable-type")
        if has(r"(?:basePowerCallback|onBasePower|damageCallback|onModifyMove)\b") or (hit and not fixed_hit):
            flags.append("conditional")
        if not block or field("isMax") or field("isZ") or slug.endswith(("--physical", "--special")):
            flags.append("special-context")
        if field("recoil"):
            flags.append("recoil")
        if re.search(r"\bvolatileStatus: ['\"]mustrecharge['\"]", block):
            flags.append("recharge")
        effects = []
        for pattern, effect in (
            (r"ohko", "ohko"), (r"selfdestruct", "self-faint"),
            (r"mindBlownRecoil|hasCrashDamage|struggleRecoil", "user-damage"),
            (r"multihit", "multi-hit"), (r"damage", "fixed-or-variable-damage"),
        ):
            if field(r"(?:" + pattern + r")"):
                effects.append(effect)
        if has(r"damageCallback\("):
            effects.append("fixed-or-variable-damage")
        for pattern, effect in (
            (r"\bstatus: ['\"](?:psn|tox)['\"]", "poison"),
            (r"\bstatus: ['\"]brn['\"]", "burn"),
            (r"\bvolatileStatus: ['\"]confusion['\"]", "confusion"),
            (r"\bvolatileStatus: ['\"](?:partiallytrapped|leechseed|saltcure|curse|perishsong|futuremove|nightmare)['\"]"
             r"|\baddVolatile\(['\"](?:perishsong|curse)['\"]", "residual"),
        ):
            if re.search(pattern, block):
                effects.append(effect)
        if effects:
            catch_effects[slug] = effects
        moves.append([
            slug, name, types[row["type_id"]], categories[row["damage_class_id"]],
            int(row["power"]) if row["power"] else None,
            int(row["accuracy"]) if row["accuracy"] else ("always" if accuracy and accuracy[1] == "true," else None),
            int(row["priority"]) if row["priority"] else None, observed.get(move_id, 0),
            int(fixed_hit[1]) if fixed_hit else 1, flags,
        ])
    return moves, catch_effects


def build_profiles(inputs, identities):
    rows = CATALOG["rows"]
    abilities = {r["id"]: r["identifier"] for r in rows(inputs, "abilities")}
    slots = CATALOG["grouped"](rows(inputs, "pokemon_abilities"), "pokemon_id")
    stats = CATALOG["grouped"](rows(inputs, "pokemon_stats"), "pokemon_id")
    profiles = {}
    for species, forms in identities.items():
        profiles[species] = {}
        for key, provider in forms.items():
            stat = {r["stat_id"]: int(r["base_stat"]) for r in stats[str(provider)]}
            profiles[species][key] = [
                stat.get("2"), stat.get("4"),
                [abilities[r["ability_id"]] for r in sorted(slots[str(provider)], key=lambda r: int(r["slot"]))]
            ]
    return profiles


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-dir", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=ROOT / "catalog")
    args = parser.parse_args()
    inputs = CATALOG["read_inputs"](args.source_dir)
    inputs.update(read_extra(args.source_dir))
    catalog = ROOT / "catalog"
    manifest = json.loads((catalog / "manifest.json").read_text())
    version = manifest["catalogVersion"]
    identities = json.loads((catalog / f"artwork.{version}.json").read_text())["pokemonIds"]
    moves, catch_effects = build_moves(inputs)
    data = {"schemaVersion": 1, "catalogVersion": version,
            "sources": {"pokeapi": CATALOG["POKEAPI"], "showdown": CATALOG["SHOWDOWN"]},
            "moveFields": ["id", "name", "type", "category", "power", "accuracy", "priority", "gameMask", "hits", "flags"],
            "gameMask": {"shield": 1, "scarlet-violet": 2},
            "profileFields": ["attack", "specialAttack", "abilities"],
            "moves": moves, "catchEffects": catch_effects, "profiles": build_profiles(inputs, identities)}
    args.output.mkdir(parents=True, exist_ok=True)
    output = args.output / f"battle.{version}.json"
    # Keep the generated asset compact and diffable one move or species at a time.
    compact = lambda value: json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    sections = [f'{compact(k)}:{compact(v)}' for k, v in data.items()
                if k not in ("moves", "catchEffects", "profiles")]
    sections.append('"moves":[\n' + ",\n".join(map(compact, data["moves"])) + "\n]")
    sections.append('"catchEffects":{\n' +
                    ",\n".join(f'{compact(k)}:{compact(v)}' for k, v in catch_effects.items()) + "\n}")
    sections.append('"profiles":{\n' + ",\n".join(f'{compact(k)}:{compact(v)}' for k, v in data["profiles"].items()) + "\n}")
    output.write_text("{\n" + ",\n".join(sections) + "\n}\n", encoding="utf-8")
    print(f"{output.name}: {len(data['moves'])} move rows; {sum(map(len, data['profiles'].values()))} form profiles")


if __name__ == "__main__":
    main()
