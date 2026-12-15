// Playstyle diagnostics for cadence matches (descriptive only).
//
// Schema edger_v2_playstyle_diagnostics_v1, defined on November 11, 2026,
// before the fifth comparison (reward v2 against v1; docs/EDGER_REWARD.md).
// They describe how the candidate plays. They are not exclusion, stopping or
// promotion thresholds, and computing them never changes a game: the tracker
// only reads engine state and the replay events. Population: the candidate
// side of each game.
//
// - Wasted elixir: on every tick the candidate starts at the elixir cap, that
//   tick's regeneration is lost (the engine resets the regen accumulator at
//   the cap): 1/56 elixir in normal time, 1/28 in double elixir, 1/20 in
//   overtime. These are the ticks counted by full_elixir_ticks.
// - Counter responses: a threat is an opponent card_played event of a troop
//   in the frozen counter table (EDGER_REWARD_V2_COUNTERS). Its response is
//   the best class among the candidate's card_played events at the following
//   100 ticks (5 s), later ticks only: strong counter, partial counter, other
//   card, or none. Cards only; the lane is not checked. A threat whose window
//   ends after the game's last tick is censored and left out of the counts.
//   "Strong counter in hand": the candidate's hand at the end of the threat's
//   tick holds a strong counter, at any elixir. The response delay runs from
//   the threat to the first strong or partial counter.
// - Giant plays into an answer: for each candidate Giant card_played event,
//   the opponent's hand and elixir at the decision, the state before the
//   step. An affordable strong answer is a strong Giant counter in hand with
//   elixir >= its cost; an affordable answer also counts partial counters.
//   The counter credit is R's rule (counterCredit).
// - Checkpoints: the candidate's v2 potential parts (potentialForActor: ours
//   - theirs, material before the phase factor, R at weight 0 but reported)
//   after the step that ends tick 1200 (60 s) or 2400 (120 s), if the game is
//   still in progress. This is the checkpoint convention of the reward data
//   checks RC and RC2.
//
// Schema edger_v2_playstyle_diagnostics_v2, defined on November 28, 2026,
// after the owner's play-test of live c3 (it never plays Giant or spells when
// they would pay, stacks its troops, and plays the same way every game) and
// before any training change. It keeps every v1 field and adds the fields
// below, each per side: the candidate, and the opponent as a reference
// measured the same way in the same games.
//
// - Samples: the state after the step of every tick that is a multiple of
//   20 (once a second), while the match is still in progress.
// - Hand occupancy: the samples at which each card is in the side's hand. A
//   card the side never plays stays in hand at every sample.
// - Spell exposure (stacking): at each sample, for Arrows and Fireball, the
//   best cast the other side could make on this side's living troops, over
//   every tile centre of the arena (the engine's rule: a troop is hit when
//   its centre is within the spell radius). A troop's value is its card's
//   elixir cost per unit (Archers 1.5, Goblins 0.5) times min(hp, the spell's
//   troop damage) / max hp, so a full-health unit the spell kills counts its
//   whole share. A sample records the best value, the most troops one cast
//   reaches (a separate maximum), and whether the best value is at least the
//   spell's cost (a profitable target). Towers are left out.
// - Opportunities: a sample at which the side holds the card with elixir >=
//   its cost and the card has a target. For a spell: a profitable target
//   among the other side's troops, or a living enemy tower with hp <= the
//   spell's tower damage (lethal, also counted on its own). For Giant: the
//   other side cannot afford a strong Giant answer (the counter table, as
//   for Giant plays). Taken: the side plays that card at a later tick within
//   100 ticks (5 s). A sample whose window runs past the game's last tick is
//   censored and left out of the counts.
// - Spell casts: every spell_impact of the side's spells, with the living
//   troops it hit, the troops it killed, their value (as above, at the hp
//   they had when the spell landed) and its tower damage (min(hp, tower
//   damage) on living towers). The opponent's casts are the spell value the
//   candidate concedes.
// - Plays (candidate only): every card_played event as [tick, card, x, y] in
//   the canonical frame of the v2 observation (blue's coordinates mirrored
//   through the board centre), for the pooled diversity summary.
//
// Schema edger_v2_playstyle_diagnostics_v3, defined on December 15, 2026, for
// the value-based card-use comparison (docs/EDGER_CARD_VALUE_COMPARISON.md).
// It keeps every v2 field and adds:
// - Spell casts, per side and spell: good_casts, the landed casts whose troop
//   value is at least the spell's cost, and lethal_casts, the landed casts
//   that destroy a living tower.
// - Giant plays (candidate only): tower_damage, the damage the candidate's
//   Giants' own attacks deal to towers, min(hp, attack damage) per attack, in
//   the engine's order within a step (spell impacts, then combat events).

import { DEFAULT_DECK } from "../src/sim/cards.js";
import { ELIXIR_REGEN_TICKS, TICK_RATE, getMatchPhase } from "../src/sim/config.js";
import { CARD_STATS } from "../src/sim/stats.js";
import { EDGER_V2_BOARD_HEIGHT, EDGER_V2_BOARD_WIDTH } from "../src/ai/v2/observation.js";
import {
  EDGER_REWARD_V2_COUNTERS,
  EDGER_REWARD_VERSIONS,
  counterCredit,
  potentialForActor,
} from "./edger-reward-core.mjs";

export const EDGER_V2_PLAYSTYLE_DIAGNOSTICS_SCHEMA_V1 = "edger_v2_playstyle_diagnostics_v1";
export const EDGER_V2_PLAYSTYLE_DIAGNOSTICS_SCHEMA_V2 = "edger_v2_playstyle_diagnostics_v2";
export const EDGER_V2_PLAYSTYLE_DIAGNOSTICS_SCHEMA = "edger_v2_playstyle_diagnostics_v3";
export const PLAYSTYLE_RESPONSE_WINDOW_TICKS = 5 * TICK_RATE;
export const PLAYSTYLE_SAMPLE_TICKS = TICK_RATE;
export const PLAYSTYLE_OPPORTUNITY_WINDOW_TICKS = 5 * TICK_RATE;
export const PLAYSTYLE_SPELLS = Object.freeze(["arrows", "fireball"]);
export const PLAYSTYLE_OPPORTUNITY_CARDS = Object.freeze(["arrows", "fireball", "giant"]);
export const PLAYSTYLE_SIDES = Object.freeze(["candidate", "opponent"]);
export const PLAYSTYLE_CHECKPOINT_TICKS = Object.freeze({ "60s": 60 * TICK_RATE, "120s": 120 * TICK_RATE });
export const PLAYSTYLE_CHECKPOINT_TERMS = Object.freeze([
  "v1", "phase_factor", "material", "threat", "readiness", "support", "position", "total",
]);
export const PLAYSTYLE_RESPONSE_CLASSES = Object.freeze(["strong", "partial", "other", "none"]);

const RESPONSE_RANK = Object.freeze({ none: 0, other: 1, partial: 2, strong: 3 });
const PHASES = Object.freeze(["normal", "double", "overtime"]);

export function responseClass(threatCardId, cardId) {
  const counters = EDGER_REWARD_V2_COUNTERS[threatCardId];
  if (counters.strong.includes(cardId)) {
    return "strong";
  }
  return counters.partial.includes(cardId) ? "partial" : "other";
}

export function emptyResponseCounts() {
  return { threats: 0, strong: 0, partial: 0, other: 0, none: 0 };
}

export function emptySideStats() {
  return {
    hand_samples: Object.fromEntries(DEFAULT_DECK.map((cardId) => [cardId, 0])),
    exposure: Object.fromEntries(PLAYSTYLE_SPELLS.map((spellId) => [spellId, {
      value_sum: 0,
      max_troops_sum: 0,
      profitable_samples: 0,
    }])),
    opportunities: Object.fromEntries(PLAYSTYLE_OPPORTUNITY_CARDS.map((cardId) => [cardId, {
      opportunities: 0,
      taken: 0,
      censored: 0,
      ...(CARD_STATS[cardId].type === "spell" ? { lethal: 0, lethal_taken: 0 } : {}),
    }])),
    casts: Object.fromEntries(PLAYSTYLE_SPELLS.map((spellId) => [spellId, {
      casts: 0,
      troops_hit: 0,
      troops_killed: 0,
      troop_value: 0,
      tower_damage: 0,
      good_casts: 0,
      lethal_casts: 0,
    }])),
  };
}

export function emptyPlaystyleStats() {
  return {
    schema_version: EDGER_V2_PLAYSTYLE_DIAGNOSTICS_SCHEMA,
    capped_ticks: { normal: 0, double: 0, overtime: 0 },
    wasted_elixir: 0,
    counter_responses: {
      ...emptyResponseCounts(),
      censored: 0,
      counter_delay_ticks_sum: 0,
      strong_counter_in_hand: emptyResponseCounts(),
      by_threat_card: {},
    },
    giant_plays: {
      plays: 0,
      into_affordable_strong_answer: 0,
      into_affordable_answer: 0,
      opponent_counter_credit_sum: 0,
      tower_damage: 0,
    },
    checkpoints: { "60s": null, "120s": null },
    samples: 0,
    sides: { candidate: emptySideStats(), opponent: emptySideStats() },
    plays: [],
  };
}

export function wastedElixir(cappedTicks) {
  return PHASES.reduce((total, phase) => total + cappedTicks[phase] / ELIXIR_REGEN_TICKS[phase], 0);
}

function emptyWindows() {
  return Object.fromEntries(PLAYSTYLE_OPPORTUNITY_CARDS.map((cardId) => [cardId, []]));
}

// `onSpellImpact(event, impact)`, if given, sees every spell_impact with the
// same per-cast counts the side's totals receive (troops_hit, troops_killed,
// troop_value, tower_damage, towers_destroyed). The stack punisher and the
// spell trade term use it to attribute casts; it changes no statistic.
export function createPlaystyleTracker(candidateActor, { onSpellImpact = null } = {}) {
  return {
    onSpellImpact,
    candidate: candidateActor,
    opponent: candidateActor === "blue" ? "red" : "blue",
    stats: emptyPlaystyleStats(),
    eventCursor: 0,
    open: [],
    giantContext: null,
    hpBeforeStep: new Map(),
    windows: { candidate: emptyWindows(), opponent: emptyWindows() },
  };
}

// A troop's elixir value for one spell: its card's cost per unit times the
// share of its max hp the spell removes from `hp`.
export function spellTroopValue(entity, hp, spell) {
  const card = CARD_STATS[entity.cardId];
  return (card.cost / card.spawn_count) * Math.min(hp, spell.troop_damage) / entity.maxHp;
}

const TILE_CENTRES = new WeakMap();

function gridValues(min, max, step, offset) {
  const values = [];
  for (let value = min + offset; value <= max - (step - offset) + 1e-9; value += step) {
    values.push(Math.round(value * 10000) / 10000);
  }
  return values;
}

// Every tile centre a spell can target (the engine snaps casts to them).
export function arenaTileCentres(arena) {
  if (!arena?.grid) {
    throw new Error("playstyle diagnostics need an arena with a placement grid");
  }
  let centres = TILE_CENTRES.get(arena);
  if (!centres) {
    const { step, offsetX, offsetY } = arena.grid;
    const xs = gridValues(arena.minX, arena.maxX, step, offsetX);
    centres = gridValues(arena.minY, arena.maxY, step, offsetY).flatMap((y) => xs.map((x) => ({ x, y })));
    TILE_CENTRES.set(arena, centres);
  }
  return centres;
}

// The best single cast of `spell` on `troops` (living troop entities of one
// team): the largest total value over every tile centre, and separately the
// most troops one cast reaches. `tile` is the first centre, in `centres`
// order, with the largest value (null when no cast reaches a troop); the
// stack punisher (scripts/edger-stack-punisher.mjs) casts there.
export function bestSpellCast(troops, spell, centres) {
  if (troops.length === 0) {
    return { value: 0, troops: 0, tile: null };
  }
  const reach = spell.radius_tiles;
  const radiusSquared = reach * reach;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const troop of troops) {
    minX = Math.min(minX, troop.x);
    maxX = Math.max(maxX, troop.x);
    minY = Math.min(minY, troop.y);
    maxY = Math.max(maxY, troop.y);
  }
  const values = troops.map((troop) => spellTroopValue(troop, troop.hp, spell));
  let bestValue = 0;
  let bestTroops = 0;
  let bestTile = null;
  for (const centre of centres) {
    if (centre.x < minX - reach || centre.x > maxX + reach || centre.y < minY - reach || centre.y > maxY + reach) {
      continue;
    }
    let value = 0;
    let hits = 0;
    for (let index = 0; index < troops.length; index += 1) {
      const dx = troops[index].x - centre.x;
      const dy = troops[index].y - centre.y;
      if (dx * dx + dy * dy <= radiusSquared) {
        value += values[index];
        hits += 1;
      }
    }
    if (value > bestValue) {
      bestValue = value;
      bestTile = centre;
    }
    bestTroops = Math.max(bestTroops, hits);
  }
  return { value: bestValue, troops: bestTroops, tile: bestTile };
}

function livingTroops(entities, team) {
  return entities.filter((entity) => entity.team === team && entity.entity_type === "troop" && entity.hp > 0);
}

function hasLethalTower(entities, team, spell) {
  return entities.some((entity) => entity.team === team && entity.entity_type === "tower" && entity.hp > 0 &&
    entity.hp <= spell.tower_damage);
}

function sideActor(tracker, side) {
  return side === "candidate" ? tracker.candidate : tracker.opponent;
}

function otherSide(side) {
  return side === "candidate" ? "opponent" : "candidate";
}

function takeSample(tracker, engine) {
  const state = engine.state;
  const centres = arenaTileCentres(state.arena);
  const exposure = Object.fromEntries(PLAYSTYLE_SIDES.map((side) => {
    const troops = livingTroops(state.entities, sideActor(tracker, side));
    return [side, Object.fromEntries(PLAYSTYLE_SPELLS.map((spellId) =>
      [spellId, bestSpellCast(troops, CARD_STATS[spellId], centres)]))];
  }));
  const hands = Object.fromEntries(PLAYSTYLE_SIDES.map((side) => [side, engine.getHand(sideActor(tracker, side))]));
  tracker.stats.samples += 1;
  for (const side of PLAYSTYLE_SIDES) {
    const stats = tracker.stats.sides[side];
    const other = otherSide(side);
    const hand = hands[side];
    const elixir = state.elixir[sideActor(tracker, side)].elixir;
    for (const cardId of hand) {
      stats.hand_samples[cardId] += 1;
    }
    for (const spellId of PLAYSTYLE_SPELLS) {
      const best = exposure[side][spellId];
      const counts = stats.exposure[spellId];
      counts.value_sum += best.value;
      counts.max_troops_sum += best.troops;
      counts.profitable_samples += best.value >= CARD_STATS[spellId].cost ? 1 : 0;
    }
    for (const cardId of PLAYSTYLE_OPPORTUNITY_CARDS) {
      const card = CARD_STATS[cardId];
      if (!hand.includes(cardId) || elixir < card.cost) {
        continue;
      }
      if (card.type === "spell") {
        const lethal = hasLethalTower(state.entities, sideActor(tracker, other), card);
        if (lethal || exposure[other][cardId].value >= card.cost) {
          tracker.windows[side][cardId].push({ tick: state.tick, lethal });
        }
      } else {
        const answer = { hand: hands[other], elixir: state.elixir[sideActor(tracker, other)].elixir };
        if (!hasAffordable(answer, EDGER_REWARD_V2_COUNTERS.giant.strong)) {
          tracker.windows[side][cardId].push({ tick: state.tick, lethal: false });
        }
      }
    }
  }
}

function closeOpportunity(counts, window, taken) {
  counts.opportunities += 1;
  counts.taken += taken ? 1 : 0;
  if (window.lethal) {
    counts.lethal += 1;
    counts.lethal_taken += taken ? 1 : 0;
  }
}

function recordPlayForOpportunities(tracker, side, cardId) {
  const windows = tracker.windows[side][cardId];
  if (!windows) {
    return;
  }
  for (const window of windows) {
    closeOpportunity(tracker.stats.sides[side].opportunities[cardId], window, true);
  }
  tracker.windows[side][cardId] = [];
}

function expireOpportunities(tracker, tick) {
  for (const side of PLAYSTYLE_SIDES) {
    for (const cardId of PLAYSTYLE_OPPORTUNITY_CARDS) {
      const windows = tracker.windows[side][cardId];
      while (windows.length > 0 && tick >= windows[0].tick + PLAYSTYLE_OPPORTUNITY_WINDOW_TICKS) {
        closeOpportunity(tracker.stats.sides[side].opportunities[cardId], windows.shift(), false);
      }
    }
  }
}

// One spell_impact event: hp at impact is the hp before this step, lowered by
// any earlier impact of the same step; an entity spawned in this step (the
// effects resolve before combat) has its max hp.
function recordSpellImpact(tracker, event, entitiesById) {
  const side = event.actor === tracker.candidate ? "candidate" : "opponent";
  const spell = CARD_STATS[event.source_spell];
  const counts = tracker.stats.sides[side].casts[event.source_spell];
  const impact = { troops_hit: 0, troops_killed: 0, troop_value: 0, tower_damage: 0, towers_destroyed: 0 };
  counts.casts += 1;
  for (const entityId of event.impacted_entity_ids) {
    const entity = entitiesById.get(entityId);
    const hp = tracker.hpBeforeStep.get(entityId) ?? entity.maxHp;
    if (hp <= 0) {
      continue;
    }
    if (entity.entity_type === "tower") {
      const damage = Math.min(hp, spell.tower_damage);
      counts.tower_damage += damage;
      impact.tower_damage += damage;
      impact.towers_destroyed += damage === hp ? 1 : 0;
      tracker.hpBeforeStep.set(entityId, Math.max(0, hp - spell.tower_damage));
    } else {
      const killed = hp <= spell.troop_damage ? 1 : 0;
      const value = spellTroopValue(entity, hp, spell);
      counts.troops_hit += 1;
      counts.troops_killed += killed;
      counts.troop_value += value;
      impact.troops_hit += 1;
      impact.troops_killed += killed;
      impact.troop_value += value;
      tracker.hpBeforeStep.set(entityId, Math.max(0, hp - spell.troop_damage));
    }
  }
  counts.good_casts += impact.troop_value >= spell.cost ? 1 : 0;
  counts.lethal_casts += impact.towers_destroyed > 0 ? 1 : 0;
  tracker.onSpellImpact?.(event, impact);
}

// The step's attacks on towers, after its spell impacts: each removes
// min(hp, damage). The candidate's Giants' share is their tower damage.
function recordTowerAttacks(tracker, attacks) {
  for (const attack of attacks) {
    if (attack.target_card_id !== "tower") {
      continue;
    }
    const hp = tracker.hpBeforeStep.get(attack.target_id);
    if (hp === undefined) {
      throw new Error(`playstyle diagnostics saw an attack on tower ${attack.target_id} it did not track`);
    }
    const damage = Math.min(hp, attack.damage);
    tracker.hpBeforeStep.set(attack.target_id, hp - damage);
    if (attack.attacker_card_id === "giant" && attack.attacker_team === tracker.candidate) {
      tracker.stats.giant_plays.tower_damage += damage;
    }
  }
}

function canonicalPlay(tracker, event) {
  return tracker.candidate === "blue"
    ? [event.tick, event.card_id, EDGER_V2_BOARD_WIDTH - event.x, EDGER_V2_BOARD_HEIGHT - event.y]
    : [event.tick, event.card_id, event.x, event.y];
}

function hasAffordable(context, cardIds) {
  return cardIds.some((cardId) => context.hand.includes(cardId) && context.elixir >= CARD_STATS[cardId].cost);
}

function recordGiantPlay(stats, context) {
  const counters = EDGER_REWARD_V2_COUNTERS.giant;
  const strong = hasAffordable(context, counters.strong);
  stats.plays += 1;
  if (strong) {
    stats.into_affordable_strong_answer += 1;
  }
  if (strong || hasAffordable(context, counters.partial)) {
    stats.into_affordable_answer += 1;
  }
  stats.opponent_counter_credit_sum += counterCredit(context, "giant");
}

function addResponse(counts, best) {
  counts.threats += 1;
  counts[best] += 1;
}

function closeThreat(counts, threat) {
  addResponse(counts, threat.best);
  if (threat.strongInHand) {
    addResponse(counts.strong_counter_in_hand, threat.best);
  }
  counts.by_threat_card[threat.card] ??= emptyResponseCounts();
  addResponse(counts.by_threat_card[threat.card], threat.best);
  if (threat.best === "strong" || threat.best === "partial") {
    counts.counter_delay_ticks_sum += threat.counterDelay;
  }
}

// Call with the tick's actions immediately before engine.step(actions).
export function playstyleBeforeStep(tracker, engine, actions) {
  const state = engine.state;
  const elixir = state.elixir[tracker.candidate];
  if (elixir.elixir >= elixir.max) {
    // The phase engine.step uses for this tick's regeneration.
    tracker.stats.capped_ticks[getMatchPhase({ tick: state.tick + 1, isOvertime: state.isOvertime })] += 1;
  }
  const playsGiant = actions.some((action) =>
    action.type === "PLAY_CARD" && action.actor === tracker.candidate && action.cardId === "giant");
  tracker.giantContext = playsGiant
    ? {
        tick: state.tick + 1,
        hand: engine.getHand(tracker.opponent),
        nextInQueue: engine.getDeckQueue(tracker.opponent)[0] ?? null,
        elixir: state.elixir[tracker.opponent].elixir,
      }
    : null;
  tracker.hpBeforeStep = new Map(state.entities.map((entity) => [entity.id, entity.hp]));
}

// Call after engine.step and the overtime check of the same tick.
export function playstyleAfterStep(tracker, engine) {
  const state = engine.state;
  const events = state.replay.events;
  const counts = tracker.stats.counter_responses;
  let candidateHand = null;
  let entitiesById = null;
  for (; tracker.eventCursor < events.length; tracker.eventCursor += 1) {
    const event = events[tracker.eventCursor];
    if (event.type === "spell_impact") {
      entitiesById ??= new Map(state.entities.map((entity) => [entity.id, entity]));
      recordSpellImpact(tracker, event, entitiesById);
      continue;
    }
    if (event.type !== "card_played") {
      continue;
    }
    recordPlayForOpportunities(tracker, event.actor === tracker.candidate ? "candidate" : "opponent", event.card_id);
    if (event.actor === tracker.candidate) {
      tracker.stats.plays.push(canonicalPlay(tracker, event));
      for (const threat of tracker.open) {
        if (event.tick <= threat.tick) {
          continue;
        }
        const kind = responseClass(threat.card, event.card_id);
        if (RESPONSE_RANK[kind] > RESPONSE_RANK[threat.best]) {
          threat.best = kind;
        }
        if (kind !== "other" && threat.counterDelay === null) {
          threat.counterDelay = event.tick - threat.tick;
        }
      }
      if (event.card_id === "giant") {
        if (tracker.giantContext?.tick !== event.tick) {
          throw new Error(`playstyle diagnostics missed the decision state of the Giant played at tick ${event.tick}`);
        }
        recordGiantPlay(tracker.stats.giant_plays, tracker.giantContext);
      }
    } else if (EDGER_REWARD_V2_COUNTERS[event.card_id]) {
      candidateHand ??= engine.getHand(tracker.candidate);
      tracker.open.push({
        tick: event.tick,
        card: event.card_id,
        strongInHand: EDGER_REWARD_V2_COUNTERS[event.card_id].strong.some((cardId) => candidateHand.includes(cardId)),
        best: "none",
        counterDelay: null,
      });
    }
  }
  recordTowerAttacks(tracker, state.recent_combat_events ?? []);
  tracker.giantContext = null;
  tracker.open = tracker.open.filter((threat) => {
    if (state.tick < threat.tick + PLAYSTYLE_RESPONSE_WINDOW_TICKS) {
      return true;
    }
    closeThreat(counts, threat);
    return false;
  });
  expireOpportunities(tracker, state.tick);
  if (!engine.getMatchResult() && state.tick % PLAYSTYLE_SAMPLE_TICKS === 0) {
    takeSample(tracker, engine);
  }
  if (!engine.getMatchResult()) {
    for (const [label, tick] of Object.entries(PLAYSTYLE_CHECKPOINT_TICKS)) {
      if (state.tick === tick) {
        const parts = potentialForActor(engine, tracker.candidate, EDGER_REWARD_VERSIONS.V2);
        tracker.stats.checkpoints[label] = Object.fromEntries(PLAYSTYLE_CHECKPOINT_TERMS.map((key) => [key, parts[key]]));
      }
    }
  }
}

// The per-game statistics, once the match has ended. Threats and
// opportunities whose window was still open are censored.
export function finishPlaystyle(tracker) {
  const stats = tracker.stats;
  stats.counter_responses.censored += tracker.open.length;
  tracker.open = [];
  for (const side of PLAYSTYLE_SIDES) {
    for (const cardId of PLAYSTYLE_OPPORTUNITY_CARDS) {
      stats.sides[side].opportunities[cardId].censored += tracker.windows[side][cardId].length;
      tracker.windows[side][cardId] = [];
    }
  }
  stats.wasted_elixir = wastedElixir(stats.capped_ticks);
  stats.counter_responses.by_threat_card = Object.fromEntries(
    Object.entries(stats.counter_responses.by_threat_card).sort(([left], [right]) => left.localeCompare(right)),
  );
  return stats;
}
