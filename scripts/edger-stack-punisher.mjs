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
//
// Variants (the margin rule, tie-breaks and decision ticks are shared):
// - `decision-shared` (December 8 design; the default): aims at the troops'
//   positions at the decision, and the base bot keeps its own spells.
// - `impact-sole` (owner's redesign, December 9): aims at each troop's
//   position and HP when the spell would land, forecast by stepping a copy of
//   the engine with no further action (createImpactForecaster), and is the
//   opponent's only spell caster: the base bot chooses from its legal plays
//   with Arrows and Fireball removed. With m = Infinity it is the base bot
//   without spells, not the base bot.

import { EDGER_BOT_ID, HEURISTIC_BOT_ID } from "../src/ai/botRuntime.js";
import { ARROWS_CONFIG, FIREBALL_CONFIG, TICK_RATE } from "../src/sim/config.js";
import { createEngine } from "../src/sim/engine.js";
import { CARD_STATS } from "../src/sim/stats.js";
import { arenaTileCentres, bestSpellCast, spellTroopValue } from "./edger-playstyle-core.mjs";

export const STACK_PUNISHER_PREFIX = "punish:";
export const STACK_PUNISHER_BASES = Object.freeze([EDGER_BOT_ID, HEURISTIC_BOT_ID]);
export const STACK_PUNISHER_SPELLS = Object.freeze(["arrows", "fireball"]);
// The opponent mix of a train-arm whose every plan opponent is wrapped.
export const STACK_PUNISH_MIX = "stack-punish";
export const STACK_PUNISHER_VARIANTS = Object.freeze({
  DECISION_SHARED: "decision-shared",
  IMPACT_SOLE: "impact-sole",
});
export const DEFAULT_STACK_PUNISHER_VARIANT = STACK_PUNISHER_VARIANTS.DECISION_SHARED;

export function parsePunishVariant(value) {
  const variant = String(value).trim();
  if (!Object.values(STACK_PUNISHER_VARIANTS).includes(variant)) {
    throw new Error(`--punish-variant must be one of ${Object.values(STACK_PUNISHER_VARIANTS).join(", ")}, not ${value}`);
  }
  return variant;
}

// The plays the base bot chooses from: all of them, or under impact-sole
// every play but Arrows and Fireball.
export function stackPunisherBaseActions(legalActions, variant) {
  if (variant === STACK_PUNISHER_VARIANTS.IMPACT_SOLE) {
    return legalActions.filter((action) => !STACK_PUNISHER_SPELLS.includes(action.cardId));
  }
  if (variant !== STACK_PUNISHER_VARIANTS.DECISION_SHARED) {
    throw new Error(`unknown stack punisher variant ${variant}`);
  }
  return legalActions;
}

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

function otherTeam(actor) {
  return actor === "blue" ? "red" : "blue";
}

function opposingTroops(entities, actor) {
  const other = otherTeam(actor);
  return entities.filter((entity) => entity.team === other && entity.entity_type === "troop" && entity.hp > 0);
}

function troopRecord(entity) {
  return { id: entity.id, team: entity.team, cardId: entity.cardId, x: entity.x, y: entity.y, hp: entity.hp, maxHp: entity.maxHp };
}

function livingTroopsByTeam(entities) {
  const teams = { blue: [], red: [] };
  for (const entity of entities) {
    if (entity.entity_type === "troop" && entity.hp > 0) {
      teams[entity.team]?.push(troopRecord(entity));
    }
  }
  return teams;
}

function sameTroops(left, right) {
  return left.length === right.length && left.every((troop, index) =>
    troop.id === right[index].id && troop.x === right[index].x && troop.y === right[index].y && troop.hp === right[index].hp);
}

// An independent copy of a live engine's state on a new engine with the same
// arena and rules; stepping it never touches the live engine or its random
// stream (engine.step draws none). The replay starts empty.
export function copyEngineForForecast(engine) {
  const live = engine.state;
  const copy = createEngine({ seed: live.seed, arena: live.arena, fireballConfig: FIREBALL_CONFIG });
  const state = copy.state;
  for (const key of [
    "tick", "isOvertime", "overtime_start_tick", "entities", "card_state", "pending_effects",
    "spawn_sequence", "effect_sequence", "recent_combat_events", "match_result",
  ]) {
    state[key] = structuredClone(live[key]);
  }
  for (const actor of ["blue", "red"]) {
    Object.assign(state.elixir[actor], structuredClone({ ...live.elixir[actor] }));
  }
  return copy;
}

// Forecasts the living troops after k more engine steps with no further
// action, which is where a spell cast at the next tick and resolving k + 1
// ticks after the current one finds them: the engine resolves due effects at
// the start of a step, before that step's combat and movement. One copy of
// the engine serves every decision until any action is played (the engine is
// deterministic, so the forecast stays exact until then); each reuse first
// checks that the live troops still equal the forecast for the current tick.
// The forecast cannot see later plays, nor a troop whose deploy resolves on
// the impact tick itself (the engine deploys it just before the spell lands).
export function createImpactForecaster() {
  let cache = null;
  return {
    troopsAfter(engine, team, steps) {
      if (!Number.isInteger(steps) || steps < 0) {
        throw new Error(`invalid forecast horizon ${steps}`);
      }
      const live = engine.state;
      const actions = live.replay.actions.length;
      if (cache === null || cache.actions !== actions || live.tick < cache.tick || live.seed !== cache.seed) {
        cache = {
          seed: live.seed,
          tick: live.tick,
          actions,
          copy: copyEngineForForecast(engine),
          timeline: [livingTroopsByTeam(live.entities)],
          checkedTick: live.tick,
        };
      } else if (cache.checkedTick !== live.tick) {
        const offset = live.tick - cache.tick;
        this.extend(offset);
        const now = livingTroopsByTeam(live.entities);
        const expected = cache.timeline[offset];
        if (!sameTroops(now.blue, expected.blue) || !sameTroops(now.red, expected.red)) {
          throw new Error(`stack punisher forecast diverged from the live engine at tick ${live.tick}`);
        }
        cache.checkedTick = live.tick;
      }
      const index = live.tick - cache.tick + steps;
      this.extend(index);
      return cache.timeline[index][team];
    },
    extend(index) {
      while (cache.timeline.length <= index) {
        cache.copy.step([]);
        if (cache.copy.shouldStartOvertime()) {
          cache.copy.setOvertime(true);
        }
        cache.timeline.push(livingTroopsByTeam(cache.copy.state.entities));
      }
    },
  };
}

// The engine's Fireball launch point: the caster's living tower nearest the
// target (ties by id), or the middle of its back edge without one.
function livingTowers(state, actor) {
  return state.entities.filter((entity) => entity.team === actor && entity.entity_type === "tower" && entity.hp > 0);
}

function fireballLaunch(state, actor, target, towers = livingTowers(state, actor)) {
  let best = null;
  let bestDistance = Infinity;
  for (const tower of towers) {
    const distance = (tower.x - target.x) ** 2 + (tower.y - target.y) ** 2;
    if (distance < bestDistance || (distance === bestDistance && tower.id.localeCompare(best.id) < 0)) {
      best = tower;
      bestDistance = distance;
    }
  }
  if (best === null) {
    return { x: (state.arena.minX + state.arena.maxX) / 2, y: actor === "blue" ? state.arena.maxY : state.arena.minY };
  }
  return { x: best.x, y: best.y };
}

// Steps from the decision state to the impact of `spellId` cast at the next
// tick at `tile`: the cast resolves at tick (current + 1 + steps), as the
// engine schedules it (scheduleCardEffect in src/sim/engine.js).
export function spellImpactSteps(state, actor, spellId, tile, towers = undefined) {
  if (spellId === "arrows") {
    return ARROWS_CONFIG.cast_delay_ticks ?? 0;
  }
  if (spellId !== "fireball") {
    throw new Error(`no impact timing for ${spellId}`);
  }
  const launch = fireballLaunch(state, actor, tile, towers);
  const speed = FIREBALL_CONFIG.travel_speed_tiles_per_second ?? 10;
  const travel = speed > 0
    ? Math.max(1, Math.round((Math.hypot(tile.x - launch.x, tile.y - launch.y) / speed) * TICK_RATE))
    : 1;
  return (FIREBALL_CONFIG.cast_delay_ticks ?? 0) + travel;
}

// The best cast of `spellId` on the other side's troops as forecast at
// impact, over every tile centre in arena order (the first maximum kept);
// the engine's radius rule and the playstyle diagnostics' value at the
// forecast HP.
export function bestImpactSpellCast({ engine, actor, spellId, forecaster }) {
  const state = engine.state;
  const spell = CARD_STATS[spellId];
  const team = otherTeam(actor);
  const reach = spell.radius_tiles;
  const radiusSquared = reach * reach;
  const byStep = new Map();
  const forecastAt = (steps) => {
    let entry = byStep.get(steps);
    if (entry === undefined) {
      const troops = forecaster.troopsAfter(engine, team, steps);
      entry = {
        troops,
        values: troops.map((troop) => spellTroopValue(troop, troop.hp, spell)),
        minX: Math.min(...troops.map((troop) => troop.x)) - reach,
        maxX: Math.max(...troops.map((troop) => troop.x)) + reach,
        minY: Math.min(...troops.map((troop) => troop.y)) - reach,
        maxY: Math.max(...troops.map((troop) => troop.y)) + reach,
      };
      byStep.set(steps, entry);
    }
    return entry;
  };
  const towers = livingTowers(state, actor);
  let best = { value: 0, tile: null, steps: null };
  for (const centre of arenaTileCentres(state.arena)) {
    const steps = spellImpactSteps(state, actor, spellId, centre, towers);
    const entry = forecastAt(steps);
    if (entry.troops.length === 0 || centre.x < entry.minX || centre.x > entry.maxX ||
      centre.y < entry.minY || centre.y > entry.maxY) {
      continue;
    }
    let value = 0;
    for (let index = 0; index < entry.troops.length; index += 1) {
      const troop = entry.troops[index];
      const dx = troop.x - centre.x;
      const dy = troop.y - centre.y;
      if (dx * dx + dy * dy <= radiusSquared) {
        value += entry.values[index];
      }
    }
    if (value > best.value) {
      best = { value, tile: centre, steps };
    }
  }
  return best;
}

// Whether the other side has a troop now or one already on its way (a deploy
// the engine has scheduled); without either no cast can reach a troop.
function opposingTroopsPossible(state, actor) {
  const other = otherTeam(actor);
  return state.entities.some((entity) => entity.team === other && entity.entity_type === "troop" && entity.hp > 0) ||
    state.pending_effects.some((effect) => effect.effect_type === "troop_deploy" && effect.actor === other);
}

// The punisher's cast at this decision, or null to let the base bot decide.
// Reads only engine state: its own hand and elixir, the other side's troops
// (under impact-sole, as forecast at impact by `forecaster`).
export function selectStackPunisherCast({
  engine,
  actor,
  margin,
  variant = DEFAULT_STACK_PUNISHER_VARIANT,
  forecaster = null,
}) {
  if (typeof margin !== "number" || !(margin >= 0)) {
    throw new Error(`invalid punish margin ${margin}`);
  }
  const impactAim = variant === STACK_PUNISHER_VARIANTS.IMPACT_SOLE;
  if (!impactAim && variant !== STACK_PUNISHER_VARIANTS.DECISION_SHARED) {
    throw new Error(`unknown stack punisher variant ${variant}`);
  }
  if (impactAim && forecaster === null) {
    throw new Error("the impact-sole punisher needs a forecaster");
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
    let cast;
    if (impactAim) {
      if (!opposingTroopsPossible(state, actor)) {
        continue;
      }
      cast = bestImpactSpellCast({ engine, actor, spellId, forecaster });
    } else {
      troops ??= opposingTroops(state.entities, actor);
      cast = bestSpellCast(troops, spell, arenaTileCentres(state.arena));
    }
    if (cast.tile === null || !(cast.value >= spell.cost + margin)) {
      continue;
    }
    const gain = cast.value - spell.cost;
    if (best === null || gain > best.gain) {
      best = {
        cardId: spellId,
        x: cast.tile.x,
        y: cast.tile.y,
        value: cast.value,
        gain,
        ...(impactAim ? { impactSteps: cast.steps } : {}),
      };
    }
  }
  return best;
}

export function emptyStackPunisherStats(base, margin, variant = DEFAULT_STACK_PUNISHER_VARIANT) {
  return {
    base,
    punish_margin: punishMarginRecord(margin),
    // Recorded only for the redesign, so December 8 results are unchanged.
    ...(variant === DEFAULT_STACK_PUNISHER_VARIANT ? {} : { variant: parsePunishVariant(variant) }),
    decisions: 0,
    illegal_attempts: 0,
    // Casts the punisher chose, with the value its rule saw: at the decision
    // (decision-shared) or as forecast at impact (impact-sole).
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
      // impact-sole only: landed casts whose troop value equals the forecast.
      ...(variant === DEFAULT_STACK_PUNISHER_VARIANT ? {} : { forecast_exact: 0 }),
    }])),
  };
}
