// Stack punisher: a training and evaluation opponent for the eleventh
// comparison (docs/EDGER_STACK_PUNISHER_COMPARISON.md, approved December 8,
// 2026). It lives only in the training harness: nothing under src/ imports
// it, and it is not a bot level, benchmark baseline or player-facing option.
//
// `punish:<base>` wraps a scripted bot, `edger` (the retired v1, as the
// harness plays it) or `edger_heuristic`, with a margin m. At each of the
// base bot's decision ticks, for each of Arrows and Fireball in its hand with
// enough elixir, it finds the best cast on the other side's living troops
// over every tile centre of the arena at their current positions (the
// playstyle diagnostics' bestSpellCast; towers left out). If the best value
// is at least the spell's cost + m, it casts that spell at that tile. If both
// qualify it takes the larger value - cost, Arrows on a tie; among equal
// tiles, the first in arenaTileCentres order (row by row from the arena's
// minimum corner). Otherwise the base bot decides, unchanged.
//
// The caller rolls the base bot's decision delay exactly as before. Both
// bases decide without the bot's random stream (only the delay roll draws
// from it), so skipping the base decision when the punisher casts leaves the
// stream as it was, and with m = Infinity the wrapped bot plays the base
// bot's games exactly.

import { EDGER_BOT_ID, HEURISTIC_BOT_ID } from "../src/ai/botRuntime.js";
import { CARD_STATS } from "../src/sim/stats.js";
import { arenaTileCentres, bestSpellCast } from "./edger-playstyle-core.mjs";

export const STACK_PUNISHER_PREFIX = "punish:";
export const STACK_PUNISHER_BASES = Object.freeze([EDGER_BOT_ID, HEURISTIC_BOT_ID]);
export const STACK_PUNISHER_SPELLS = Object.freeze(["arrows", "fireball"]);
// The opponent mix of a train-arm whose every plan opponent is wrapped.
export const STACK_PUNISH_MIX = "stack-punish";

export function stackPunisherId(base) {
  if (!STACK_PUNISHER_BASES.includes(base)) {
    throw new Error(`a stack punisher wraps one of ${STACK_PUNISHER_BASES.join(", ")}, not ${base}`);
  }
  return `${STACK_PUNISHER_PREFIX}${base}`;
}

// The base bot of a `punish:<base>` id, or null for any other opponent id.
// A `punish:` id with another base is refused rather than passed on, because
// the bot runtime plays an unknown id as Edger.
export function stackPunisherBase(opponentId) {
  if (typeof opponentId !== "string" || !opponentId.startsWith(STACK_PUNISHER_PREFIX)) {
    return null;
  }
  const base = opponentId.slice(STACK_PUNISHER_PREFIX.length);
  stackPunisherId(base);
  return base;
}

// A margin from the command line: a finite number >= 0, or inf/infinity.
export function parsePunishMargin(value) {
  const text = String(value).trim().toLowerCase();
  if (text === "inf" || text === "infinity") {
    return Infinity;
  }
  const margin = Number(text);
  if (text === "" || !Number.isFinite(margin) || margin < 0) {
    throw new Error(`--punish-margin must be a non-negative number or inf, not ${value}`);
  }
  return margin;
}

// The margin as JSON records it: the number, or "inf" (JSON has no Infinity).
export function punishMarginRecord(margin) {
  if (margin === Infinity) {
    return "inf";
  }
  if (!Number.isFinite(margin) || margin < 0) {
    throw new Error(`invalid punish margin ${margin}`);
  }
  return margin;
}

export function punishMarginFromRecord(record) {
  return record === "inf" ? Infinity : parsePunishMargin(record);
}

function opposingTroops(entities, actor) {
  const other = actor === "blue" ? "red" : "blue";
  return entities.filter((entity) => entity.team === other && entity.entity_type === "troop" && entity.hp > 0);
}

// The punisher's cast at this decision, or null to let the base bot decide.
// Reads only engine state: its own hand and elixir, the other side's troops.
export function selectStackPunisherCast({ engine, actor, margin }) {
  if (typeof margin !== "number" || !(margin >= 0)) {
    throw new Error(`invalid punish margin ${margin}`);
  }
  const state = engine.state;
  const hand = engine.getHand(actor);
  const elixir = state.elixir[actor]?.elixir ?? 0;
  let troops = null;
  let best = null;
  for (const spellId of STACK_PUNISHER_SPELLS) {
    const spell = CARD_STATS[spellId];
    if (!hand.includes(spellId) || elixir < spell.cost) {
      continue;
    }
    troops ??= opposingTroops(state.entities, actor);
    const cast = bestSpellCast(troops, spell, arenaTileCentres(state.arena));
    if (cast.tile === null || !(cast.value >= spell.cost + margin)) {
      continue;
    }
    const gain = cast.value - spell.cost;
    if (best === null || gain > best.gain) {
      best = { cardId: spellId, x: cast.tile.x, y: cast.tile.y, value: cast.value, gain };
    }
  }
  return best;
}

export function emptyStackPunisherStats(base, margin) {
  return {
    base,
    punish_margin: punishMarginRecord(margin),
    decisions: 0,
    illegal_attempts: 0,
    // Casts the punisher chose, with their value at the decision.
    casts: Object.fromEntries(STACK_PUNISHER_SPELLS.map((spellId) => [spellId, {
      casts: 0,
      value_at_decision: 0,
    }])),
    // The same casts at impact, as the playstyle diagnostics count them.
    impacts: Object.fromEntries(STACK_PUNISHER_SPELLS.map((spellId) => [spellId, {
      casts: 0,
      troops_hit: 0,
      troops_killed: 0,
      troop_value: 0,
      tower_damage: 0,
    }])),
  };
}
