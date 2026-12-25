// Diagnostic-only decision-cadence controller for the shadow v2 policy.
//
// The shipped v2 contract chooses card, placement, then a 1-200 tick delay
// before its next decision. This module adds an experimental fixed one-tick
// cadence that reuses the same card and placement heads, keeps PASS available,
// and never evaluates the delay head. Nothing here is used by the live bot,
// the promotion evaluator or production campaigns.

import { createHash } from "node:crypto";

import {
  PASS_ACTION,
  enumerateLegalCardActions,
  rollDecisionDelayTicks,
  selectBotAction,
} from "../src/ai/botRuntime.js";
import {
  EDGER_V2_BOARD_CHANNELS,
  EDGER_V2_BOARD_HEIGHT,
  EDGER_V2_BOARD_WIDTH,
  EDGER_V2_CARD_ACTIONS,
  EDGER_V2_DELAY_BINS,
  EDGER_V2_GLOBAL_FEATURES,
  buildEdgerV2LegalMasks,
  buildEdgerV2Observation,
  decodeEdgerV2Action,
  encodeEdgerV2Action,
} from "../src/ai/v2/observation.js";
import {
  computeEdgerV2CardLogits,
  computeEdgerV2DelayLogits,
  computeEdgerV2PlacementLogits,
  encodeEdgerV2PolicyState,
  selectEdgerV2PolicyDecision,
} from "../src/ai/v2/policy.js";
import { ARROWS_CONFIG } from "../src/sim/config.js";
import { createRng } from "../src/sim/random.js";
import { CARD_STATS } from "../src/sim/stats.js";
import {
  cloneProductionInitialCardState,
  createProductionEngine,
} from "../src/sim/productionMatch.js";
import {
  EDGER_REWARD_V2_ELIXIR_SCALE,
  EDGER_REWARD_VERSIONS,
  assertRewardVersion,
  potentialForActor,
  terminalPotentialForActor,
  v1PotentialForActor,
} from "./edger-reward-core.mjs";
import {
  bestSpellCast,
  createPlaystyleTracker,
  finishPlaystyle,
  playstyleAfterStep,
  playstyleBeforeStep,
} from "./edger-playstyle-core.mjs";
import {
  FIREBALL_CARD_INDEX,
  FIREBALL_OPPORTUNITY_CATEGORIES,
  capturesFireballOpportunity,
  classifyFireballOpportunity,
  fireballOpportunityFromGlobals,
  intendedFireballTargets,
} from "./edger-fireball-opportunity.mjs";
import {
  DEFAULT_STACK_PUNISHER_VARIANT,
  STACK_PUNISHER_VARIANTS,
  createImpactForecaster,
  emptyStackPunisherStats,
  parsePunishVariant,
  selectStackPunisherCast,
  spellImpactSteps,
  stackPunisherBase,
  stackPunisherBaseActions,
} from "./edger-stack-punisher.mjs";

export const EDGER_V2_CADENCE_EPISODE_SCHEMA = "edger_v2_cadence_episode_v1";
export const EDGER_V2_CADENCES = Object.freeze({
  LEARNED: "learned",
  FIXED_ONE_TICK: "fixed_one_tick",
});
export const EDGER_V2_CADENCE_MAX_TICKS = 6040;
// Must match scripts/edger-corpus-core.mjs; the tests compare the two paths.
export const EDGER_V2_CADENCE_PER_TICK_GAMMA = 0.9997;
// The default reward. Version v2 is opt-in (scripts/edger-reward-core.mjs).
export const EDGER_V2_CADENCE_REWARD_VERSION = EDGER_REWARD_VERSIONS.V1;
export const EDGER_V2_BOARD_SIZE =
  EDGER_V2_BOARD_HEIGHT * EDGER_V2_BOARD_WIDTH * EDGER_V2_BOARD_CHANNELS;

const PLACEMENTS = EDGER_V2_BOARD_HEIGHT * EDGER_V2_BOARD_WIDTH;
// Opponent ids that only their wrapper may play (`mirrorOpponent`): mirrored
// bots (scripts/edger-exploitability.mjs) and lane-pressure bots
// (scripts/edger-lane-pressure.mjs).
const WRAPPED_OPPONENT_ID = /^(mirror|press[a-z-]*):/;

function assertCadence(cadence) {
  if (!Object.values(EDGER_V2_CADENCES).includes(cadence)) {
    throw new Error(`unknown v2 cadence ${cadence}`);
  }
}

function maskedArgmax(logits, mask) {
  // Same tie behavior as src/ai/v2/policy.js: first strictly greater legal logit.
  let bestIndex = -1;
  let bestValue = -Infinity;
  for (let index = 0; index < logits.length; index += 1) {
    if (mask[index] && logits[index] > bestValue) {
      bestIndex = index;
      bestValue = logits[index];
    }
  }
  return bestIndex >= 0 ? bestIndex : 0;
}

// Exact masked log-softmax in float64 over the legal entries.
export function maskedLogSoftmax(logits, mask) {
  let maximum = -Infinity;
  for (let index = 0; index < logits.length; index += 1) {
    if (mask[index]) {
      maximum = Math.max(maximum, logits[index]);
    }
  }
  let total = 0;
  for (let index = 0; index < logits.length; index += 1) {
    if (mask[index]) {
      total += Math.exp(logits[index] - maximum);
    }
  }
  const logTotal = Math.log(total) + maximum;
  const result = new Float64Array(logits.length).fill(-Infinity);
  for (let index = 0; index < logits.length; index += 1) {
    if (mask[index]) {
      result[index] = logits[index] - logTotal;
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Routine policy diagnostics (descriptive only)
//
// Frozen on November 6, 2026, before the production-learner comparison
// (docs/EDGER_TACTICAL_REVIEW.md, "Routine policy diagnostics"). They describe
// the choices a policy makes; they are not exclusion, stopping or promotion
// thresholds, and computing them never changes a decision.
// - Population: every decision the candidate makes in the summarized games.
// - Choice decision: at least one non-PASS card is legal. A forced PASS has
//   card entropy 0 by construction, so card entropy covers choice decisions.
// - PASS decision: the card head selected PASS (card index 0).
// - Entropy: Shannon entropy in nats of the temperature-1 masked softmax over
//   the legal entries, computed in float64 from the runtime's float32 logits.
//   Card: legal card actions, PASS included. Delay: the 200 legal delay bins
//   given the selected card and placement, learned cadence only.
// - Maximum legal logit: the largest |logit| over legal entries of a head.
//   Card: every decision. Placement: the selected card's legal cells, on
//   decisions that select a card. Delay: learned cadence only.
// - Minimum delay: the chosen delay is one tick.
export const EDGER_V2_POLICY_DIAGNOSTICS_SCHEMA = "edger_v2_policy_diagnostics_v1";

export function maskedEntropy(logits, mask) {
  const logProbabilities = maskedLogSoftmax(logits, mask);
  let entropy = 0;
  for (let index = 0; index < logits.length; index += 1) {
    if (mask[index]) {
      entropy -= Math.exp(logProbabilities[index]) * logProbabilities[index];
    }
  }
  return entropy;
}

export function maxAbsLegalLogit(logits, mask) {
  let maximum = null;
  for (let index = 0; index < logits.length; index += 1) {
    if (mask[index]) {
      const magnitude = Math.abs(logits[index]);
      maximum = maximum === null ? magnitude : Math.max(maximum, magnitude);
    }
  }
  return maximum;
}

function hasLegalCard(cardMask) {
  for (let index = 1; index < cardMask.length; index += 1) {
    if (cardMask[index]) {
      return true;
    }
  }
  return false;
}

// Diagnostics of one decision returned by decideEdgerV2WithCadence.
export function edgerV2DecisionDiagnostics(decision) {
  const choice = hasLegalCard(decision.cardMask);
  const selectsCard = decision.indices.card_index !== 0;
  const learned = decision.logits.delay !== null;
  return {
    choice,
    pass: !selectsCard,
    card_entropy: choice ? maskedEntropy(decision.logits.card, decision.cardMask) : null,
    delay_entropy: learned ? maskedEntropy(decision.logits.delay, decision.delayMask) : null,
    max_abs_legal_logit: {
      card: maxAbsLegalLogit(decision.logits.card, decision.cardMask),
      placement: selectsCard
        ? maxAbsLegalLogit(decision.logits.placement, decision.placementMask)
        : null,
      delay: learned ? maxAbsLegalLogit(decision.logits.delay, decision.delayMask) : null,
    },
  };
}

// Per-game accumulator; summarizePolicyDiagnostics pools these across games.
export function emptyPolicyDiagnosticsStats() {
  return {
    decisions: 0,
    pass_decisions: 0,
    choice_decisions: 0,
    pass_choice_decisions: 0,
    card_entropy_sum_given_choice: 0,
    delay_entropy_decisions: 0,
    delay_entropy_sum: 0,
    minimum_delay_decisions: 0,
    max_abs_legal_logit: { card: null, placement: null, delay: null },
  };
}

function maxOrNull(left, right) {
  if (left === null) {
    return right;
  }
  return right === null ? left : Math.max(left, right);
}

export function addDecisionDiagnostics(stats, diagnostics, delayTicks) {
  stats.decisions += 1;
  if (diagnostics.pass) {
    stats.pass_decisions += 1;
  }
  if (diagnostics.choice) {
    stats.choice_decisions += 1;
    stats.card_entropy_sum_given_choice += diagnostics.card_entropy;
    if (diagnostics.pass) {
      stats.pass_choice_decisions += 1;
    }
  }
  if (diagnostics.delay_entropy !== null) {
    stats.delay_entropy_decisions += 1;
    stats.delay_entropy_sum += diagnostics.delay_entropy;
  }
  if (delayTicks === 1) {
    stats.minimum_delay_decisions += 1;
  }
  for (const head of ["card", "placement", "delay"]) {
    stats.max_abs_legal_logit[head] = maxOrNull(
      stats.max_abs_legal_logit[head],
      diagnostics.max_abs_legal_logit[head],
    );
  }
  return stats;
}

function sampleFromLogProbabilities(logProbabilities, mask, rng) {
  const roll = rng();
  let cumulative = 0;
  let last = -1;
  for (let index = 0; index < logProbabilities.length; index += 1) {
    if (!mask[index]) {
      continue;
    }
    last = index;
    cumulative += Math.exp(logProbabilities[index]);
    if (roll < cumulative) {
      return index;
    }
  }
  return last >= 0 ? last : 0;
}

// One v2 decision under a chosen cadence.
//
// Deterministic mode (sampler === null) takes the masked argmax of each head,
// exactly like selectEdgerV2PolicyDecision. Sampling mode draws card, then
// placement for that card, then (learned cadence only) delay, from the
// temperature-1 masked softmax, and reports the log-probability of each draw.
//
// Under the fixed one-tick cadence the delay is not a policy output: it is
// always one tick with probability one, so its log-probability is exactly 0 and
// the delay head is never evaluated. PASS stays a legal card choice.
export function decideEdgerV2WithCadence({
  model,
  engine,
  actor,
  legalActions,
  cadence,
  sampler = null,
  observation = null,
}) {
  assertCadence(cadence);
  const resolvedObservation = observation ?? buildEdgerV2Observation({ engine, actor });
  const encodedState = encodeEdgerV2PolicyState({ model, observation: resolvedObservation });
  const cardMask = buildEdgerV2LegalMasks({ actor, legalActions }).card;
  const cardLogits = computeEdgerV2CardLogits({ model, encodedState, mask: cardMask });

  let cardIndex;
  let cardLogProbability = 0;
  if (sampler) {
    const logProbabilities = maskedLogSoftmax(cardLogits, cardMask);
    cardIndex = sampleFromLogProbabilities(logProbabilities, cardMask, sampler.rng);
    cardLogProbability = logProbabilities[cardIndex];
  } else {
    cardIndex = maskedArgmax(cardLogits, cardMask);
  }

  const selectedMasks = buildEdgerV2LegalMasks({
    actor,
    legalActions,
    selectedCardIndex: cardIndex,
  });
  const placementLogits = computeEdgerV2PlacementLogits({
    model,
    encodedState,
    cardIndex,
    mask: selectedMasks.placement,
  });
  let placementIndex;
  let placementLogProbability = 0;
  if (sampler && cardIndex !== 0) {
    const logProbabilities = maskedLogSoftmax(placementLogits, selectedMasks.placement);
    placementIndex = sampleFromLogProbabilities(
      logProbabilities,
      selectedMasks.placement,
      sampler.rng,
    );
    placementLogProbability = logProbabilities[placementIndex];
  } else {
    // PASS has a single legal placement cell (index 0) and, like the learner's
    // selected_joint_log_probability, contributes no placement term.
    placementIndex = maskedArgmax(placementLogits, selectedMasks.placement);
  }

  let delayIndex = 0;
  let delayLogProbability = 0;
  let delayLogits = null;
  if (cadence === EDGER_V2_CADENCES.LEARNED) {
    delayLogits = computeEdgerV2DelayLogits({
      model,
      encodedState,
      cardIndex,
      placementIndex,
      mask: selectedMasks.delay,
    });
    if (sampler) {
      const logProbabilities = maskedLogSoftmax(delayLogits, selectedMasks.delay);
      delayIndex = sampleFromLogProbabilities(logProbabilities, selectedMasks.delay, sampler.rng);
      delayLogProbability = logProbabilities[delayIndex];
    } else {
      delayIndex = maskedArgmax(delayLogits, selectedMasks.delay);
    }
  }

  const decoded = decodeEdgerV2Action({ actor, cardIndex, placementIndex, delayIndex });
  const delayTicks = cadence === EDGER_V2_CADENCES.FIXED_ONE_TICK ? 1 : decoded.delayTicks;
  return {
    action: decoded.action,
    delayTicks,
    indices: {
      card_index: cardIndex,
      placement_index: placementIndex,
      delay_index: delayIndex,
    },
    observation: resolvedObservation,
    cardMask,
    placementMask: selectedMasks.placement,
    delayMask: selectedMasks.delay,
    // The runtime's own masked logits, for descriptive diagnostics only. The
    // delay head is not evaluated under the fixed one-tick cadence.
    logits: {
      card: cardLogits,
      placement: placementLogits,
      delay: delayLogits,
    },
    logProbabilities: sampler
      ? {
          card: cardLogProbability,
          placement: placementLogProbability,
          delay: delayLogProbability,
          joint: cardLogProbability + placementLogProbability + delayLogProbability,
        }
      : null,
  };
}

// The forced decision of a Fireball capture branch (tactical review, ninth
// comparison, Stage 1): Fireball, at the capturing cell the model's own
// placement head ranks highest (first strictly greater logit, so the lowest
// index on ties, as at runtime), with the delay its own delay head picks for
// that card and cell. Deterministic; the same shape as
// decideEdgerV2WithCadence under the learned cadence.
export function decideForcedFireballCapture({ model, engine, actor, legalActions, category }) {
  if (!FIREBALL_OPPORTUNITY_CATEGORIES.includes(category)) {
    throw new Error(`unknown Fireball opportunity category ${category}`);
  }
  const capturing = legalActions.filter((action) =>
    action.cardId === "fireball" && capturesFireballOpportunity(engine, actor, action, category));
  if (capturing.length === 0) {
    throw new Error(`no legal Fireball captures the ${category} opportunity`);
  }
  const observation = buildEdgerV2Observation({ engine, actor });
  const encodedState = encodeEdgerV2PolicyState({ model, observation });
  const cardMask = buildEdgerV2LegalMasks({ actor, legalActions }).card;
  const cardLogits = computeEdgerV2CardLogits({ model, encodedState, mask: cardMask });
  const placementMask = buildEdgerV2LegalMasks({
    actor,
    legalActions: capturing,
    selectedCardIndex: FIREBALL_CARD_INDEX,
  }).placement;
  const placementLogits = computeEdgerV2PlacementLogits({
    model,
    encodedState,
    cardIndex: FIREBALL_CARD_INDEX,
    mask: placementMask,
  });
  const placementIndex = maskedArgmax(placementLogits, placementMask);
  const delayMask = buildEdgerV2LegalMasks({ actor, legalActions, selectedCardIndex: FIREBALL_CARD_INDEX }).delay;
  const delayLogits = computeEdgerV2DelayLogits({
    model,
    encodedState,
    cardIndex: FIREBALL_CARD_INDEX,
    placementIndex,
    mask: delayMask,
  });
  const delayIndex = maskedArgmax(delayLogits, delayMask);
  const decoded = decodeEdgerV2Action({
    actor,
    cardIndex: FIREBALL_CARD_INDEX,
    placementIndex,
    delayIndex,
  });
  if (!capturing.some((action) => action.x === decoded.action.x && action.y === decoded.action.y)) {
    throw new Error("forced Fireball cell is not a capturing legal action");
  }
  return {
    action: decoded.action,
    delayTicks: decoded.delayTicks,
    indices: { card_index: FIREBALL_CARD_INDEX, placement_index: placementIndex, delay_index: delayIndex },
    observation,
    cardMask,
    placementMask,
    delayMask,
    logits: { card: cardLogits, placement: placementLogits, delay: delayLogits },
    logProbabilities: null,
    capturing_cells: capturing.length,
  };
}

// The impact record of a forced cast, from its spell_impact event and the
// entities right after the impact step. A lethal cast landed if it hit at
// least one intended tower; a cluster cast if it hit at least three intended
// troops.
export function forcedFireballImpact({ forced, event, entities }) {
  const impacted = new Set(event.impacted_entity_ids);
  const hit = forced.intended_target_ids.filter((id) => impacted.has(id));
  return {
    impact: {
      tick: event.tick,
      impacted_entity_ids: event.impacted_entity_ids,
      intended_hit_ids: hit,
      intended_fallen_ids: hit.filter((id) => {
        const entity = entities.find((candidate) => candidate.id === id);
        return !entity || entity.hp <= 0;
      }),
    },
    landed: forced.category === "lethal" ? hit.length >= 1 : hit.length >= 3,
  };
}

// Arrows trade-value branches (thirteenth comparison,
// docs/EDGER_ARROWS_BRANCH_EVALUATION.md). Evaluation only.
export const ARROWS_CARD_INDEX = EDGER_V2_CARD_ACTIONS.indexOf("arrows");
// The forecast enemy troop value, in elixir, at the model's own Arrows tile
// that makes a decision an opportunity (owner, December 19, 2026).
export const ARROWS_OPPORTUNITY_MIN_VALUE = 4;

// The model's own Arrows tile at a decision where Arrows is legal: the legal
// tile its placement head ranks highest given Arrows (first strictly greater
// logit, so the lowest index on ties, as at runtime). Its forecast value is
// the enemy troop value a cast there removes at impact if nobody acts in
// between (createImpactForecaster; the playstyle value rule). Decision-time
// information only. Null when Arrows is not legal.
export function arrowsOwnTileForecast({ model, engine, actor, legalActions, forecaster, observation = null }) {
  const masks = buildEdgerV2LegalMasks({ actor, legalActions, selectedCardIndex: ARROWS_CARD_INDEX });
  if (!masks.card[ARROWS_CARD_INDEX]) {
    return null;
  }
  const resolvedObservation = observation ?? buildEdgerV2Observation({ engine, actor });
  const encodedState = encodeEdgerV2PolicyState({ model, observation: resolvedObservation });
  const placementLogits = computeEdgerV2PlacementLogits({
    model,
    encodedState,
    cardIndex: ARROWS_CARD_INDEX,
    mask: masks.placement,
  });
  const placementIndex = maskedArgmax(placementLogits, masks.placement);
  const { action } = decodeEdgerV2Action({ actor, cardIndex: ARROWS_CARD_INDEX, placementIndex, delayIndex: 0 });
  if (!legalActions.some((candidate) =>
    candidate.cardId === "arrows" && candidate.x === action.x && candidate.y === action.y)) {
    throw new Error("the model's own Arrows tile is not a legal action");
  }
  const impactSteps = spellImpactSteps(engine.state, actor, "arrows", action);
  const troops = forecaster.troopsAfter(engine, actor === "blue" ? "red" : "blue", impactSteps);
  const forecastValue = bestSpellCast(troops, CARD_STATS.arrows, [action]).value;
  return {
    observation: resolvedObservation,
    encodedState,
    masks,
    placementLogits,
    placement_index: placementIndex,
    tile: { x: action.x, y: action.y },
    impact_steps: impactSteps,
    forecast_value: forecastValue,
    qualifies: forecastValue >= ARROWS_OPPORTUNITY_MIN_VALUE,
  };
}

// The forced decision of an Arrows branch: Arrows at the model's own tile
// (arrowsOwnTileForecast), with the delay its own delay head picks for
// Arrows there. Deterministic; the same shape as decideEdgerV2WithCadence
// under the learned cadence.
export function decideForcedArrowsCast({ model, opportunity }) {
  const { encodedState, masks } = opportunity;
  const cardLogits = computeEdgerV2CardLogits({ model, encodedState, mask: masks.card });
  const placementIndex = opportunity.placement_index;
  const delayLogits = computeEdgerV2DelayLogits({
    model,
    encodedState,
    cardIndex: ARROWS_CARD_INDEX,
    placementIndex,
    mask: masks.delay,
  });
  const delayIndex = maskedArgmax(delayLogits, masks.delay);
  const decoded = decodeEdgerV2Action({ actor: opportunity.actor, cardIndex: ARROWS_CARD_INDEX, placementIndex, delayIndex });
  if (decoded.action.x !== opportunity.tile.x || decoded.action.y !== opportunity.tile.y) {
    throw new Error("forced Arrows tile is not the model's own tile");
  }
  return {
    action: decoded.action,
    delayTicks: decoded.delayTicks,
    indices: { card_index: ARROWS_CARD_INDEX, placement_index: placementIndex, delay_index: delayIndex },
    observation: opportunity.observation,
    cardMask: masks.card,
    placementMask: masks.placement,
    delayMask: masks.delay,
    logits: { card: cardLogits, placement: opportunity.placementLogits, delay: delayLogits },
    logProbabilities: null,
  };
}

// The empty-tile Arrows placebo (fourteenth comparison, Stage 1,
// docs/EDGER_ARROWS_TRAINING_COMPARISON.md). Among the legal Arrows tiles
// whose cast would hit no enemy troop and no living enemy tower, by the
// engine's rule (an entity is hit when its centre lies within the radius),
// with troops at the positions forecast for the impact
// (createImpactForecaster): the tile farthest from the nearest enemy troop
// or tower, ties to the lowest placement index. Decision-time information
// only. Throws when no legal tile is empty.
export function chooseEmptyArrowsTile({ engine, actor, legalActions, forecaster }) {
  const enemy = actor === "blue" ? "red" : "blue";
  const radiusSquared = ARROWS_CONFIG.radius_tiles * ARROWS_CONFIG.radius_tiles;
  const tiles = legalActions.filter((action) => action.cardId === "arrows");
  if (tiles.length === 0) {
    throw new Error("no empty Arrows tile: Arrows is not legal");
  }
  const troops = forecaster.troopsAfter(engine, enemy, spellImpactSteps(engine.state, actor, "arrows", tiles[0]));
  const towers = engine.state.entities.filter((entity) =>
    entity.team === enemy && entity.entity_type === "tower" && entity.hp > 0);
  const targets = [...troops, ...towers].map((entity) => ({ x: entity.x, y: entity.y }));
  let best = null;
  let emptyTiles = 0;
  for (const tile of tiles) {
    let nearestSquared = Infinity;
    for (const target of targets) {
      const dx = target.x - tile.x;
      const dy = target.y - tile.y;
      nearestSquared = Math.min(nearestSquared, dx * dx + dy * dy);
    }
    if (nearestSquared <= radiusSquared) {
      continue;
    }
    emptyTiles += 1;
    const placementIndex = encodeEdgerV2Action({ actor, action: tile }).placement_index;
    if (best === null || nearestSquared > best.nearestSquared ||
        (nearestSquared === best.nearestSquared && placementIndex < best.placement_index)) {
      best = { tile: { x: tile.x, y: tile.y }, placement_index: placementIndex, nearestSquared };
    }
  }
  if (best === null) {
    throw new Error(`no empty Arrows tile among ${tiles.length} legal tiles`);
  }
  return {
    tile: best.tile,
    placement_index: best.placement_index,
    nearest_distance: Math.sqrt(best.nearestSquared),
    empty_tiles: emptyTiles,
    legal_tiles: tiles.length,
  };
}

// The placebo decision at a branch: Arrows at the empty tile with the
// recorded delay of the real cast. The delay is recomputed from the delay
// head for Arrows at the model's own tile (decideForcedArrowsCast) and must
// equal the recorded one; the same delay index is then kept, so only the
// tile differs from the real cast.
export function decidePlaceboArrowsCast({ model, engine, opportunity, legalActions, forecaster, delayTicks }) {
  const cast = decideForcedArrowsCast({ model, opportunity });
  if (cast.delayTicks !== delayTicks) {
    throw new Error(`placebo delay differs: the delay head gives ${cast.delayTicks} ticks, the recorded cast used ${delayTicks}`);
  }
  const empty = chooseEmptyArrowsTile({ engine, actor: opportunity.actor, legalActions, forecaster });
  const decoded = decodeEdgerV2Action({
    actor: opportunity.actor,
    cardIndex: ARROWS_CARD_INDEX,
    placementIndex: empty.placement_index,
    delayIndex: cast.indices.delay_index,
  });
  if (decoded.action.x !== empty.tile.x || decoded.action.y !== empty.tile.y || decoded.delayTicks !== delayTicks) {
    throw new Error("the placebo decision does not decode to the empty tile and the recorded delay");
  }
  return {
    ...cast,
    action: decoded.action,
    indices: { ...cast.indices, placement_index: empty.placement_index },
    empty,
  };
}

// The forced decision of a lane swap branch (fifteenth comparison, Stage 1):
// the model's own troop play, checked against the record, moved to the
// mirrored tile (18 - x, same row) with the same card and delay.
export function decideLaneSwap({ engine, actor, legalActions, natural, forcedLaneSwap, tick }) {
  const own = natural.action;
  if (tick !== forcedLaneSwap.tick || own.type !== "PLAY_CARD" || own.cardId !== forcedLaneSwap.card_id ||
      own.x !== forcedLaneSwap.x || own.y !== forcedLaneSwap.y || natural.delayTicks !== forcedLaneSwap.delay_ticks ||
      (forcedLaneSwap.state_hash !== undefined && engine.getStateHash() !== forcedLaneSwap.state_hash)) {
    throw new Error(`lane swap branch diverged at decision ${forcedLaneSwap.decision_index} (tick ${tick})`);
  }
  if (CARD_STATS[own.cardId]?.type !== "troop") {
    throw new Error("a lane swap moves a troop play");
  }
  const swapX = EDGER_V2_BOARD_WIDTH - own.x;
  if (!legalActions.some((candidate) => candidate.cardId === own.cardId && candidate.x === swapX && candidate.y === own.y)) {
    throw new Error(`the lane swap tile is not legal at decision ${forcedLaneSwap.decision_index}`);
  }
  const action = { type: "PLAY_CARD", cardId: own.cardId, x: swapX, y: own.y };
  return {
    ...natural,
    action,
    indices: {
      ...natural.indices,
      placement_index: encodeEdgerV2Action({ actor, action, delayTicks: natural.delayTicks }).placement_index,
    },
  };
}

function emptyFireballAim() {
  return Object.fromEntries(FIREBALL_OPPORTUNITY_CATEGORIES.map((category) =>
    [category, { rows: 0, fireball_rows: 0, capture_rows: 0 }]));
}

// Twelfth comparison (docs/EDGER_CARD_VALUE_COMPARISON.md): the signed spell
// trade term, training-only. Each of the candidate's decisions that casts
// Arrows or Fireball earns w x (V - cost) / 75 in its own row's reward, where
// V is the troop value the cast removes when it lands, by the playstyle
// diagnostics' rule (spellTroopValue at the hp each troop has at impact).
// Tower damage is left out, because reward v1 already counts it. A cast that
// has not landed when the match ends has V = 0.
export const SPELL_TRADE_SPELLS = Object.freeze(["arrows", "fireball"]);

export function assertSpellTradeWeight(weight) {
  if (typeof weight !== "number" || !Number.isFinite(weight) || weight < 0) {
    throw new Error(`invalid spell trade weight ${weight}; expected a finite number >= 0`);
  }
  return weight;
}

export function spellTradeTerm(weight, troopValue, spellId) {
  return weight * (troopValue - CARD_STATS[spellId].cost) / EDGER_REWARD_V2_ELIXIR_SCALE;
}

// Each cast's term on its decision row (0 on every other row). `casts` are
// the records runEdgerV2CadenceMatch keeps: row_index, card_id, landed and
// troop_value. Sets each cast's term and returns the per-row terms.
export function spellTradeRowTerms({ weight, casts, rows }) {
  assertSpellTradeWeight(weight);
  const terms = new Array(rows).fill(0);
  const seen = new Set();
  for (const cast of casts) {
    if (!SPELL_TRADE_SPELLS.includes(cast.card_id)) {
      throw new Error(`${cast.card_id} is not a spell trade spell`);
    }
    if (!Number.isInteger(cast.row_index) || cast.row_index < 0 || cast.row_index >= rows || seen.has(cast.row_index)) {
      throw new Error(`spell trade cast row ${cast.row_index} is not a distinct row of ${rows}`);
    }
    seen.add(cast.row_index);
    cast.term = spellTradeTerm(weight, cast.landed ? cast.troop_value : 0, cast.card_id);
    terms[cast.row_index] = cast.term;
  }
  return terms;
}

function emptySpellTradeSpell() {
  return { casts: 0, landed: 0, good: 0, troop_value: 0, tower_damage: 0, term: 0 };
}

// Per-match record of the term: every cast, and totals per spell. A good cast
// is a landed cast whose troop value is at least the spell's cost.
export function spellTradeRecord({ weight, casts }) {
  const bySpell = Object.fromEntries(SPELL_TRADE_SPELLS.map((spellId) => [spellId, emptySpellTradeSpell()]));
  for (const cast of casts) {
    const totals = bySpell[cast.card_id];
    totals.casts += 1;
    totals.landed += cast.landed ? 1 : 0;
    totals.good += cast.landed && cast.troop_value >= CARD_STATS[cast.card_id].cost ? 1 : 0;
    totals.troop_value += cast.troop_value;
    totals.tower_damage += cast.tower_damage;
    totals.term += cast.term;
  }
  return {
    weight,
    term_sum: casts.reduce((total, cast) => total + cast.term, 0),
    by_spell: bySpell,
    casts: casts.map((cast) => ({
      row_index: cast.row_index,
      tick: cast.tick,
      card_id: cast.card_id,
      effect_id: cast.effect_id,
      resolve_tick: cast.resolve_tick,
      landed: cast.landed,
      impact_tick: cast.impact_tick,
      troops_hit: cast.troops_hit,
      troop_value: cast.troop_value,
      tower_damage: cast.tower_damage,
      term: cast.term,
    })),
  };
}

// Same potential and terminal reward as deriveDecisionSequence (reward v1).
export function scorePotentialForActor(engine, actor) {
  return v1PotentialForActor(engine, actor);
}

export function terminalRewardForActor(result, actor) {
  if (!result?.winner) {
    return 0;
  }
  return result.winner === actor ? 1 : -1;
}

// Assign rewards and discounted returns over the actual decision intervals.
// This is the reward loop of deriveDecisionSequence applied to one actor: each
// row's interval runs to the next recorded decision, and the last row's runs
// to result.tick + 1, where the terminal reward is discounted and added.
//
// `spellTradeTerms` (twelfth comparison; null = the earlier rewards exactly)
// adds each row's spell trade term to its reward. Returns follow from the
// rewards by the same recursion, so a term reaches its own row's return and,
// discounted, every earlier row's.
export function assignDecisionRewards({
  rows,
  finalPotential,
  result,
  actor,
  perTickGamma = EDGER_V2_CADENCE_PER_TICK_GAMMA,
  spellTradeTerms = null,
}) {
  if (spellTradeTerms !== null && spellTradeTerms.length !== rows.length) {
    throw new Error("spell trade terms do not cover the rows");
  }
  let nextPotential = finalPotential;
  let nextTick = result.tick + 1;
  const terminal = terminalRewardForActor(result, actor);
  let nextReturn = terminal;
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    const deltaTicks = Math.max(1, nextTick - row.tick);
    const discount = perTickGamma ** deltaTicks;
    const potentialStep = discount * nextPotential - row.potential;
    const shaped = spellTradeTerms === null ? potentialStep : potentialStep + spellTradeTerms[index];
    row.reward = shaped + (index === rows.length - 1 ? discount * terminal : 0);
    row.discounted_return = shaped + discount * nextReturn;
    row.interval_ticks = deltaTicks;
    nextReturn = row.discounted_return;
    nextPotential = row.potential;
    nextTick = row.tick;
  }
  return rows;
}

function sparseBoard(board) {
  const indices = [];
  const values = [];
  for (let index = 0; index < board.length; index += 1) {
    if (board[index] !== 0) {
      indices.push(index);
      values.push(board[index]);
    }
  }
  return { indices, values };
}

function legalIndices(mask) {
  const indices = [];
  for (let index = 0; index < mask.length; index += 1) {
    if (mask[index]) {
      indices.push(index);
    }
  }
  return indices;
}

function botController(seed) {
  return { rng: createRng(seed), nextDecisionTick: 1 };
}

function histogramAdd(histogram, key, amount = 1) {
  histogram[key] = (histogram[key] ?? 0) + amount;
}

export function actionStreamHash(actions) {
  return createHash("sha256").update(JSON.stringify(actions)).digest("hex");
}

// Run one production-arena match of a v2 candidate under a cadence against a
// bot-runtime opponent. Seeds, controller RNG salts and tick loop match
// scripts/edger-v2-evaluation-worker.mjs.
//
// With `opponentModel`, the opponent is a v2 policy model (a snapshot league
// opponent or a head-to-head evaluation) instead of a bot, and
// `opponentBotId` is only its label. It plays as the production league worker
// plays a model: deterministic selectEdgerV2PolicyDecision over legal actions
// enumerated for that model, waiting its own learned delay. Bot opponents are
// unchanged, and their results carry no model-opponent fields.
//
// `edgerBotModel` is the model a bare `edger` bot opponent plays through
// selectBotAction. Left unset it is the live module, as the October
// runtime-cost study's frozen reference expects. The cadence worker and
// convert-collection pass the retired v1 (scripts/edger-harness-opponents.mjs)
// so recorded plans keep their opponent (owner decision, November 28, 2026).
//
// A `punish:<base>` opponent (eleventh comparison; scripts/
// edger-stack-punisher.mjs) needs `punishMargin`: at each of the base bot's
// decision ticks it casts Arrows or Fireball when the best cast on the
// candidate's troops is worth at least cost + margin, otherwise the base bot
// decides; the base's delay roll and random stream are used as before. Its
// result adds stats.punisher (its own casts, at decision and at impact) and
// punish_margin; every other opponent's result is unchanged.
// `punishVariant` (default decision-shared) selects the owner's December 9
// redesign, impact-sole: aim at the forecast position at impact, and the base
// bot chooses from its plays without Arrows and Fireball. Its result also
// records punish_variant, and each cast's impact tick is checked against the
// engine's schedule.
//
// `spellTradeWeight` (twelfth comparison; default 0, which changes nothing)
// adds the spell trade term (spellTradeTerm above) to the rewards of recorded
// rows, so it needs recordRows. The games are unchanged. A non-zero weight
// adds `spell_trade` (spellTradeRecord) to the result.
//
// Fireball diagnostics (ninth comparison), all off by default and absent from
// the result unless requested:
// - `fireballOpportunityLog`: the candidate's first decision of each
//   opportunity class (bank rule, lethal first) and whether its own action
//   captured it.
// - `forcedFireball` ({ decision_index, category }): replace exactly that
//   decision with decideForcedFireballCapture and log the cast's impact. The
//   decision must still be of that class, or the branch has diverged.
// - `recordFireballAim`: per class, the candidate's opportunity decisions,
//   those that chose Fireball and those whose Fireball captured, plus the
//   decisions where the learner's globals rule disagrees with the engine rule.
//
// Arrows diagnostics (thirteenth comparison), off by default and absent from
// the result unless requested; learned-cadence games only:
// - `arrowsOpportunityLog`: the candidate's first decision where its own
//   Arrows tile is forecast at ARROWS_OPPORTUNITY_MIN_VALUE or more
//   (arrowsOwnTileForecast), its own choice there and the Arrows probability.
// - `forcedArrows` ({ decision_index, tick, tile, forecast_value }): replace
//   exactly that decision with decideForcedArrowsCast and record the cast's
//   impact. The decision must still qualify with the same tile and forecast,
//   or the branch has diverged. With `placebo: { delay_ticks }` (fourteenth
//   comparison, Stage 1) the decision is decidePlaceboArrowsCast instead:
//   Arrows at the empty tile with the real cast's recorded delay, and the
//   record also says whether the cast hit anything.
// Both also run in sampled play, for training branches (fourteenth
// comparison, Stage 2; the placebo stays deterministic). The log then also
// records the state hash and the sampled draw at the decision. The forced
// decision first draws as the rollout did, so the sampler stays aligned, and
// checks the state and the draw when given as `state_hash` and
// `sampled_indices`.
//
// Lane mirror (fifteenth comparison, Stage 1,
// docs/EDGER_LANE_VARIETY_COMPARISON.md; scripts/edger-lane-mirror.mjs),
// off by default and absent from the result unless requested:
// - `probe` ({ decision?, step?, finish? }): called with { engine, actor,
//   legalActions, decision, decisionIndex, tick } after each of the
//   candidate's decisions, with { engine } after every engine step, and with
//   the engine after the game. It must only read; the game is unchanged.
// - `forcedLaneSwap` ({ decision_index, tick, card_id, x, y, delay_ticks,
//   state_hash? }): at exactly that decision the model's own choice must be
//   that troop at that tile with that delay (and the state hash, if given),
//   or the branch has diverged; the same card is then played on the mirrored
//   tile (18 - x, same row) with the same delay. Deterministic
//   learned-cadence games only.
//
// Mirrored opponent (exploitability evaluation, Stage 1,
// docs/EDGER_EXPLOITABILITY_EVALUATION.md; createMirrorOpponent in
// scripts/edger-exploitability.mjs), off by default: `mirrorOpponent` makes
// the scripted opponent's choice at the base bot's decision ticks, and the
// base bot's delay is rolled as before. A `mirror:` id without it is refused.
// The lane-pressure bots (scripts/edger-lane-pressure.mjs) use the same hook;
// their `press…:` ids are refused without it too.
export function runEdgerV2CadenceMatch({
  seed,
  candidateActor,
  model,
  cadence,
  opponentBotId,
  opponentModel = null,
  edgerBotModel = undefined,
  punishMargin = null,
  punishVariant = null,
  mode = "deterministic",
  recordRows = false,
  probeStride = 0,
  returnReplay = false,
  maxTicks = EDGER_V2_CADENCE_MAX_TICKS,
  rewardVersion = EDGER_V2_CADENCE_REWARD_VERSION,
  fireballOpportunityLog = false,
  forcedFireball = null,
  recordFireballAim = false,
  spellTradeWeight = 0,
  arrowsOpportunityLog = false,
  forcedArrows = null,
  probe = null,
  forcedLaneSwap = null,
  mirrorOpponent = null,
}) {
  assertCadence(cadence);
  assertRewardVersion(rewardVersion);
  assertSpellTradeWeight(spellTradeWeight);
  if (spellTradeWeight > 0 && !recordRows) {
    throw new Error("a spell trade weight shapes recorded rows; it needs recordRows");
  }
  // The candidate's spell casts, bound to their effects for the impact.
  const spellTrade = spellTradeWeight > 0 ? { pending: null, byEffect: new Map(), casts: [] } : null;
  if (mode !== "deterministic" && mode !== "sample") {
    throw new Error(`unknown cadence match mode ${mode}`);
  }
  if (forcedFireball && (mode !== "deterministic" || cadence !== EDGER_V2_CADENCES.LEARNED)) {
    throw new Error("forced Fireball branches replay deterministic learned-cadence games");
  }
  if ((arrowsOpportunityLog || forcedArrows) && cadence !== EDGER_V2_CADENCES.LEARNED) {
    throw new Error("Arrows branches play learned-cadence games");
  }
  if (forcedArrows?.placebo && mode !== "deterministic") {
    throw new Error("the Arrows placebo replays deterministic games");
  }
  if (forcedArrows && forcedFireball) {
    throw new Error("a branch forces one decision: Arrows or Fireball, not both");
  }
  if (forcedLaneSwap && (mode !== "deterministic" || cadence !== EDGER_V2_CADENCES.LEARNED ||
      forcedArrows || forcedFireball)) {
    throw new Error("a lane swap branch replays a deterministic learned-cadence game and forces nothing else");
  }
  let laneSwapRecord = null;
  const arrowsForecaster = arrowsOpportunityLog || forcedArrows ? createImpactForecaster() : null;
  let firstArrows = null;
  let forcedArrowsRecord = null;
  let forcedArrowsPending = false;
  const classifyDecisions = fireballOpportunityLog || forcedFireball !== null || recordFireballAim;
  const firstOpportunities = { lethal: null, cluster: null };
  const fireballAim = recordFireballAim ? { classes: emptyFireballAim(), global_class_mismatches: 0 } : null;
  let forced = null;
  let forcedCastPending = false;
  let eventCursor = 0;
  const engine = createProductionEngine({ seed });
  const initialCardState = returnReplay ? cloneProductionInitialCardState(engine) : null;
  const opponentActor = candidateActor === "blue" ? "red" : "blue";
  const sampler = mode === "sample" ? { rng: createRng(seed ^ 0xa5a5a5a5) } : null;
  const opponent = botController(seed ^ 0x5f3759df);
  const opponentModelStats = { decisions: 0, illegal_attempts: 0 };
  const punisherBase = stackPunisherBase(opponentBotId);
  if (punisherBase !== null && (opponentModel || typeof punishMargin !== "number" || !(punishMargin >= 0))) {
    throw new Error(`${opponentBotId} is a scripted opponent that needs a punish margin >= 0`);
  }
  if (punisherBase === null && punishMargin !== null) {
    throw new Error(`a punish margin needs a punish:<base> opponent, not ${opponentBotId}`);
  }
  if (punisherBase === null && punishVariant !== null) {
    throw new Error(`a punish variant needs a punish:<base> opponent, not ${opponentBotId}`);
  }
  if ((mirrorOpponent?.id ?? null) !== (WRAPPED_OPPONENT_ID.test(opponentBotId) ? opponentBotId : null) ||
      (mirrorOpponent && opponentModel)) {
    throw new Error(`${opponentBotId} and the mirrored opponent ${mirrorOpponent?.id ?? "(none)"} do not match`);
  }
  const opponentBotBase = mirrorOpponent?.base ?? punisherBase ?? opponentBotId;
  const punisherVariant = punisherBase === null
    ? null
    : parsePunishVariant(punishVariant ?? DEFAULT_STACK_PUNISHER_VARIANT);
  const punisher = punisherBase === null ? null : emptyStackPunisherStats(punisherBase, punishMargin, punisherVariant);
  const forecaster = punisherVariant === STACK_PUNISHER_VARIANTS.IMPACT_SOLE ? createImpactForecaster() : null;
  // The punisher's own casts, by effect id, so their impacts are attributed.
  const punisherEffects = new Map();
  let punisherCast = null;
  let candidateNextTick = 1;
  const rows = [];
  const probes = [];
  const actionStream = [];
  const stats = {
    decisions: 0,
    pass_decisions: 0,
    play_attempts: 0,
    illegal_attempts: 0,
    chosen_delay_histogram: {},
    chosen_delay_after_play_histogram: {},
    decision_ticks_first: null,
    full_elixir_ticks: 0,
    inference_ms: 0,
    policy_diagnostics: emptyPolicyDiagnosticsStats(),
  };
  const decisionTicks = [];
  // Impacts of the punisher's casts (eleventh comparison) and of the
  // candidate's spell trade casts (twelfth), seen through the tracker.
  const recordPunisherImpact = (event, impact) => {
    const own = punisherEffects.get(event.effect_id);
    if (own === undefined) {
      return;
    }
    punisherEffects.delete(event.effect_id);
    const counts = punisher.impacts[own.spellId];
    counts.casts += 1;
    counts.troops_hit += impact.troops_hit;
    counts.troops_killed += impact.troops_killed;
    counts.troop_value += impact.troop_value;
    counts.tower_damage += impact.tower_damage;
    if (forecaster && Math.abs(impact.troop_value - own.value) <= 1e-9) {
      counts.forecast_exact += 1;
    }
  };
  const recordSpellTradeImpact = (event, impact) => {
    const cast = spellTrade.byEffect.get(event.effect_id);
    if (cast === undefined) {
      return;
    }
    spellTrade.byEffect.delete(event.effect_id);
    cast.landed = true;
    cast.impact_tick = event.tick;
    cast.troops_hit = impact.troops_hit;
    cast.troop_value = impact.troop_value;
    cast.tower_damage = impact.tower_damage;
  };
  const recordForcedArrowsImpact = (event, impact) => {
    if (forcedArrowsRecord?.effect_id !== event.effect_id || forcedArrowsRecord.impact !== null) {
      return;
    }
    forcedArrowsRecord.resolved = true;
    forcedArrowsRecord.impact = { tick: event.tick, ...impact };
    forcedArrowsRecord.good = impact.troop_value >= CARD_STATS.arrows.cost;
    if (forcedArrowsRecord.placebo) {
      forcedArrowsRecord.hit = impact.troops_hit > 0 || impact.tower_damage > 0;
    }
  };
  // Descriptive playstyle diagnostics; the tracker only reads engine state.
  const playstyle = createPlaystyleTracker(candidateActor, punisher || spellTrade || forcedArrows
    ? {
        onSpellImpact: (event, impact) => {
          if (punisher) {
            recordPunisherImpact(event, impact);
          }
          if (spellTrade) {
            recordSpellTradeImpact(event, impact);
          }
          if (forcedArrows) {
            recordForcedArrowsImpact(event, impact);
          }
        },
      }
    : {});

  while (engine.state.tick < maxTicks && !engine.getMatchResult()) {
    const tick = engine.state.tick + 1;
    const actions = [];
    if ((engine.state.elixir?.[candidateActor]?.elixir ?? 0) >= 10) {
      stats.full_elixir_ticks += 1;
    }
    if (tick >= candidateNextTick) {
      const legalActions = enumerateLegalCardActions({ engine, actor: candidateActor, model });
      const decisionIndex = stats.decisions;
      const category = classifyDecisions
        ? classifyFireballOpportunity(engine, candidateActor, legalActions)
        : null;
      const forceHere = forcedFireball !== null && decisionIndex === forcedFireball.decision_index;
      if (forceHere && category !== forcedFireball.category) {
        throw new Error(`forced branch diverged: decision ${decisionIndex} is ${category}, not ${forcedFireball.category}`);
      }
      const forceArrowsHere = forcedArrows !== null && decisionIndex === forcedArrows.decision_index;
      const started = performance.now();
      let arrowsBranch = null;
      if (forceArrowsHere) {
        arrowsBranch = arrowsOwnTileForecast({
          model, engine, actor: candidateActor, legalActions, forecaster: arrowsForecaster,
        });
        if (!arrowsBranch?.qualifies || tick !== forcedArrows.tick ||
            arrowsBranch.tile.x !== forcedArrows.tile.x || arrowsBranch.tile.y !== forcedArrows.tile.y ||
            Math.abs(arrowsBranch.forecast_value - forcedArrows.forecast_value) > 1e-9) {
          throw new Error(`forced Arrows branch diverged at decision ${decisionIndex} (tick ${tick})`);
        }
        arrowsBranch.actor = candidateActor;
        if (sampler) {
          // Training branches (fourteenth comparison, Stage 2): draw the
          // decision the rollout drew, so the sampler stays aligned, and
          // check that the branch reached the rollout's state and draw.
          const own = decideEdgerV2WithCadence({ model, engine, actor: candidateActor, legalActions, cadence, sampler });
          if ((forcedArrows.state_hash !== undefined && engine.getStateHash() !== forcedArrows.state_hash) ||
              (forcedArrows.sampled_indices !== undefined &&
                JSON.stringify(own.indices) !== JSON.stringify(forcedArrows.sampled_indices))) {
            throw new Error(`forced Arrows branch diverged at decision ${decisionIndex} (tick ${tick}): ` +
              "the state or the sampled draw differs from the rollout");
          }
        }
      }
      const naturalDecision = forceArrowsHere
        ? forcedArrows.placebo
          ? decidePlaceboArrowsCast({
              model, engine, opportunity: arrowsBranch, legalActions, forecaster: arrowsForecaster,
              delayTicks: forcedArrows.placebo.delay_ticks,
            })
          : decideForcedArrowsCast({ model, opportunity: arrowsBranch })
        : forceHere
        ? decideForcedFireballCapture({
            model,
            engine,
            actor: candidateActor,
            legalActions,
            category,
          })
        : decideEdgerV2WithCadence({
            model,
            engine,
            actor: candidateActor,
            legalActions,
            cadence,
            sampler,
          });
      const decision = forcedLaneSwap !== null && decisionIndex === forcedLaneSwap.decision_index
        ? decideLaneSwap({ engine, actor: candidateActor, legalActions, natural: naturalDecision, forcedLaneSwap, tick })
        : naturalDecision;
      if (decision !== naturalDecision) {
        laneSwapRecord = {
          decision_index: decisionIndex,
          tick,
          card_id: decision.action.cardId,
          own_tile: { x: naturalDecision.action.x, y: naturalDecision.action.y },
          swap_tile: { x: decision.action.x, y: decision.action.y },
          delay_ticks: decision.delayTicks,
          played: false,
        };
      }
      stats.inference_ms += performance.now() - started;
      probe?.decision?.({ engine, actor: candidateActor, legalActions, decision, decisionIndex, tick });
      if (category && fireballOpportunityLog && firstOpportunities[category] === null) {
        firstOpportunities[category] = {
          decision_index: decisionIndex,
          tick,
          own_action: decision.action,
          own_card: EDGER_V2_CARD_ACTIONS[decision.indices.card_index],
          own_captures: capturesFireballOpportunity(engine, candidateActor, decision.action, category),
        };
      }
      if (arrowsOpportunityLog && firstArrows === null) {
        const own = arrowsOwnTileForecast({
          model, engine, actor: candidateActor, legalActions, forecaster: arrowsForecaster,
          observation: decision.observation,
        });
        if (own?.qualifies) {
          const ownCard = EDGER_V2_CARD_ACTIONS[decision.indices.card_index];
          // A sampled Arrows may land on another tile; a deterministic one
          // must be the own tile.
          if (!sampler && ownCard === "arrows" && (decision.action.x !== own.tile.x || decision.action.y !== own.tile.y)) {
            throw new Error(`decision ${decisionIndex} cast Arrows away from the model's own tile`);
          }
          firstArrows = {
            decision_index: decisionIndex,
            tick,
            overtime: Boolean(engine.state.isOvertime),
            tile: own.tile,
            impact_steps: own.impact_steps,
            forecast_value: own.forecast_value,
            own_card: ownCard,
            own_action: decision.action,
            own_delay_ticks: decision.delayTicks,
            own_cast: ownCard === "arrows",
            arrows_probability: Math.exp(maskedLogSoftmax(decision.logits.card, decision.cardMask)[ARROWS_CARD_INDEX]),
            // Sampled play only (training branches): the state and the draw a
            // branch must reproduce. Deterministic logs keep their shape.
            ...(sampler
              ? { state_hash: engine.getStateHash(), sampled_indices: { ...decision.indices } }
              : {}),
          };
        }
      }
      if (forceArrowsHere) {
        forcedArrowsRecord = {
          decision_index: decisionIndex,
          tick,
          overtime: Boolean(engine.state.isOvertime),
          action: decision.action,
          delay_ticks: decision.delayTicks,
          tile: arrowsBranch.tile,
          impact_steps: arrowsBranch.impact_steps,
          forecast_value: arrowsBranch.forecast_value,
          cast_played: false,
          effect_id: null,
          resolve_tick: null,
          resolved: false,
          impact: null,
          good: false,
        };
        if (forcedArrows.placebo) {
          // `tile` stays the model's own tile (the real cast's); the placebo
          // lands at `placebo_tile`.
          Object.assign(forcedArrowsRecord, {
            placebo: true,
            placebo_tile: decision.empty.tile,
            placebo_placement_index: decision.empty.placement_index,
            nearest_distance: decision.empty.nearest_distance,
            empty_tiles: decision.empty.empty_tiles,
            legal_tiles: decision.empty.legal_tiles,
            hit: false,
          });
        }
        forcedArrowsPending = true;
      }
      if (forceHere) {
        const intended = intendedFireballTargets(engine, candidateActor, decision.action, category);
        forced = {
          decision_index: decisionIndex,
          tick,
          category,
          action: decision.action,
          delay_ticks: decision.delayTicks,
          capturing_cells: decision.capturing_cells,
          intended_target_ids: intended.map((entity) => entity.id),
          intended_target_types: intended.map((entity) => entity.entity_type),
          cast_played: false,
          effect_id: null,
          impact: null,
          landed: false,
        };
        forcedCastPending = true;
      }
      if (fireballAim) {
        if (fireballOpportunityFromGlobals(decision.observation.global, decision.cardMask) !== category) {
          fireballAim.global_class_mismatches += 1;
        }
        if (category) {
          const counts = fireballAim.classes[category];
          counts.rows += 1;
          if (decision.indices.card_index === FIREBALL_CARD_INDEX) {
            counts.fireball_rows += 1;
          }
          if (capturesFireballOpportunity(engine, candidateActor, decision.action, category)) {
            counts.capture_rows += 1;
          }
        }
      }
      // Outside the timed region, so inference timings stay comparable.
      addDecisionDiagnostics(
        stats.policy_diagnostics,
        edgerV2DecisionDiagnostics(decision),
        decision.delayTicks,
      );
      stats.decisions += 1;
      decisionTicks.push(tick);
      histogramAdd(stats.chosen_delay_histogram, decision.delayTicks);
      candidateNextTick = tick + decision.delayTicks;
      if (recordRows) {
        const board = sparseBoard(decision.observation.board);
        rows.push({
          tick,
          action: decision.action,
          board_indices: board.indices,
          board_values: board.values,
          global: Array.from(decision.observation.global),
          card_mask: Array.from(decision.cardMask),
          placement_legal: legalIndices(decision.placementMask),
          card_index: decision.indices.card_index,
          placement_index: decision.indices.placement_index,
          delay_index: decision.indices.delay_index,
          delay_ticks: decision.delayTicks,
          behavior_log_probability: decision.logProbabilities?.joint ?? null,
          behavior_card_log_probability: decision.logProbabilities?.card ?? null,
          behavior_placement_log_probability: decision.logProbabilities?.placement ?? null,
          behavior_delay_log_probability: decision.logProbabilities?.delay ?? null,
          potential: potentialForActor(engine, candidateActor, rewardVersion).total,
        });
      }
      if (probeStride > 0 && (stats.decisions - 1) % probeStride === 0) {
        const board = sparseBoard(decision.observation.board);
        // Selected-card placement masks for every card let the drift probe
        // compare placement heads under the parent's own card choice.
        const placementByCard = EDGER_V2_CARD_ACTIONS.map((_, cardIndex) =>
          legalIndices(buildEdgerV2LegalMasks({
            actor: candidateActor,
            legalActions,
            selectedCardIndex: cardIndex,
          }).placement));
        probes.push({
          tick,
          board_indices: board.indices,
          board_values: board.values,
          global: Array.from(decision.observation.global),
          card_mask: Array.from(decision.cardMask),
          placement_by_card: placementByCard,
          card_index: decision.indices.card_index,
          placement_index: decision.indices.placement_index,
        });
      }
      if (decision.action.type === "PLAY_CARD") {
        const legal = legalActions.some((candidate) =>
          candidate.cardId === decision.action.cardId &&
          candidate.x === decision.action.x &&
          candidate.y === decision.action.y);
        if (legal) {
          stats.play_attempts += 1;
          histogramAdd(stats.chosen_delay_after_play_histogram, decision.delayTicks);
          actions.push({
            tick,
            type: "PLAY_CARD",
            actor: candidateActor,
            cardId: decision.action.cardId,
            x: decision.action.x,
            y: decision.action.y,
          });
          if (spellTrade && SPELL_TRADE_SPELLS.includes(decision.action.cardId)) {
            spellTrade.pending = { row_index: rows.length - 1, tick, card_id: decision.action.cardId };
          }
        } else {
          stats.illegal_attempts += 1;
        }
      } else {
        stats.pass_decisions += 1;
      }
    }
    if (opponentModel && tick >= opponent.nextDecisionTick) {
      const legalActions = enumerateLegalCardActions({ engine, actor: opponentActor, model: opponentModel });
      const decision = selectEdgerV2PolicyDecision({
        model: opponentModel,
        engine,
        actor: opponentActor,
        legalActions,
      });
      opponent.nextDecisionTick = tick + decision.delayTicks;
      opponentModelStats.decisions += 1;
      if (decision.action?.type === "PLAY_CARD") {
        const legal = legalActions.some((candidate) =>
          candidate.cardId === decision.action.cardId &&
          candidate.x === decision.action.x &&
          candidate.y === decision.action.y);
        if (legal) {
          actions.push({
            tick,
            type: "PLAY_CARD",
            actor: opponentActor,
            cardId: decision.action.cardId,
            x: decision.action.x,
            y: decision.action.y,
          });
        } else {
          opponentModelStats.illegal_attempts += 1;
        }
      }
    } else if (!opponentModel && tick >= opponent.nextDecisionTick) {
      const legalActions = mirrorOpponent ? [] : enumerateLegalCardActions({ engine, actor: opponentActor });
      let selected = mirrorOpponent
        ? mirrorOpponent.decide({ engine, actor: opponentActor, rng: opponent.rng }) ?? PASS_ACTION
        : null;
      if (punisher) {
        punisher.decisions += 1;
        const cast = selectStackPunisherCast({
          engine, actor: opponentActor, margin: punishMargin, variant: punisherVariant, forecaster,
        });
        if (cast && legalActions.some((candidate) =>
          candidate.cardId === cast.cardId && candidate.x === cast.x && candidate.y === cast.y)) {
          selected = { type: "PLAY_CARD", cardId: cast.cardId, x: cast.x, y: cast.y };
          punisher.casts[cast.cardId].casts += 1;
          punisher.casts[cast.cardId].value_at_decision += cast.value;
          punisherCast = { tick, cardId: cast.cardId, value: cast.value, impactSteps: cast.impactSteps ?? null };
        } else if (cast) {
          punisher.illegal_attempts += 1;
        }
      }
      selected ??= selectBotAction({
        botId: opponentBotBase,
        engine,
        actor: opponentActor,
        legalActions: punisher ? stackPunisherBaseActions(legalActions, punisherVariant) : legalActions,
        rng: opponent.rng,
        edgerModel: edgerBotModel,
      });
      opponent.nextDecisionTick = tick + rollDecisionDelayTicks({
        botId: opponentBotBase,
        rng: opponent.rng,
      });
      if (selected?.type === "PLAY_CARD") {
        actions.push({
          tick,
          type: "PLAY_CARD",
          actor: opponentActor,
          cardId: selected.cardId,
          x: selected.x,
          y: selected.y,
        });
      }
    }
    actionStream.push(...actions);
    playstyleBeforeStep(playstyle, engine, actions);
    const eventsBeforeStep = engine.state.replay.events.length;
    engine.step(actions);
    if (engine.shouldStartOvertime()) {
      engine.setOvertime(true);
    }
    if (punisherCast !== null) {
      // Bind the punisher's cast to its effect before any impact is counted.
      const events = engine.state.replay.events;
      let bound = false;
      for (let index = eventsBeforeStep; index < events.length; index += 1) {
        const event = events[index];
        if (event.type === "card_played" && event.actor === opponentActor && event.tick === punisherCast.tick) {
          if (punisherCast.impactSteps !== null && event.resolve_tick !== punisherCast.tick + punisherCast.impactSteps) {
            throw new Error(`the stack punisher forecast its ${event.card_id} at tick ${punisherCast.tick + punisherCast.impactSteps}, ` +
              `but the engine resolves it at tick ${event.resolve_tick}`);
          }
          punisherEffects.set(event.effect_id, { spellId: event.card_id, value: punisherCast.value });
          bound = true;
        }
      }
      if (!bound) {
        throw new Error(`the engine refused the stack punisher's cast at tick ${punisherCast.tick}`);
      }
      punisherCast = null;
    }
    if (spellTrade?.pending) {
      // Bind the candidate's cast to its effect before any impact is counted.
      const cast = spellTrade.pending;
      const events = engine.state.replay.events;
      let played = null;
      for (let index = eventsBeforeStep; index < events.length; index += 1) {
        const event = events[index];
        if (event.type === "card_played" && event.actor === candidateActor && event.tick === cast.tick &&
            event.card_id === cast.card_id) {
          played = event;
        }
      }
      if (played === null) {
        throw new Error(`the engine refused the candidate's ${cast.card_id} at tick ${cast.tick}`);
      }
      Object.assign(cast, {
        effect_id: played.effect_id,
        resolve_tick: played.resolve_tick,
        landed: false,
        impact_tick: null,
        troops_hit: 0,
        troop_value: 0,
        tower_damage: 0,
        term: 0,
      });
      spellTrade.byEffect.set(played.effect_id, cast);
      spellTrade.casts.push(cast);
      spellTrade.pending = null;
    }
    if (laneSwapRecord !== null && !laneSwapRecord.played) {
      const events = engine.state.replay.events;
      for (let index = eventsBeforeStep; index < events.length; index += 1) {
        const event = events[index];
        if (event.type === "card_played" && event.actor === candidateActor && event.tick === laneSwapRecord.tick &&
            event.card_id === laneSwapRecord.card_id && event.x === laneSwapRecord.swap_tile.x &&
            event.y === laneSwapRecord.swap_tile.y) {
          laneSwapRecord.played = true;
        }
      }
      if (!laneSwapRecord.played) {
        throw new Error(`the engine refused the lane swap at tick ${laneSwapRecord.tick}`);
      }
    }
    if (forcedArrowsPending) {
      // Bind the forced cast to its effect before any impact is counted.
      const events = engine.state.replay.events;
      for (let index = eventsBeforeStep; index < events.length; index += 1) {
        const event = events[index];
        if (event.type === "card_played" && event.actor === candidateActor && event.tick === forcedArrowsRecord.tick &&
            event.card_id === "arrows") {
          if (event.resolve_tick !== forcedArrowsRecord.tick + forcedArrowsRecord.impact_steps) {
            throw new Error(`forced Arrows forecast its impact at tick ${forcedArrowsRecord.tick + forcedArrowsRecord.impact_steps}, ` +
              `but the engine resolves it at tick ${event.resolve_tick}`);
          }
          forcedArrowsRecord.cast_played = true;
          forcedArrowsRecord.effect_id = event.effect_id;
          forcedArrowsRecord.resolve_tick = event.resolve_tick;
        }
      }
      if (!forcedArrowsRecord.cast_played) {
        throw new Error(`the engine refused the forced Arrows at tick ${forcedArrowsRecord.tick}`);
      }
      forcedArrowsPending = false;
    }
    playstyleAfterStep(playstyle, engine);
    probe?.step?.({ engine });
    if (forced) {
      const events = engine.state.replay.events;
      for (; eventCursor < events.length; eventCursor += 1) {
        const event = events[eventCursor];
        if (forcedCastPending && event.type === "card_played" && event.actor === candidateActor &&
            event.card_id === "fireball") {
          forced.cast_played = true;
          forced.effect_id = event.effect_id;
          forced.resolve_tick = event.resolve_tick;
        } else if (forced.effect_id !== null && forced.impact === null && event.type === "spell_impact" &&
            event.effect_id === forced.effect_id) {
          Object.assign(forced, forcedFireballImpact({ forced, event, entities: engine.state.entities }));
        }
      }
      forcedCastPending = false;
    } else if (forcedFireball) {
      eventCursor = engine.state.replay.events.length;
    }
  }
  const result = engine.getMatchResult();
  if (!result) {
    throw new Error(`cadence match seed ${seed} did not finish within ${maxTicks} ticks`);
  }
  if (forcedLaneSwap && laneSwapRecord === null) {
    throw new Error(`the lane swap decision ${forcedLaneSwap.decision_index} was never reached`);
  }
  probe?.finish?.(engine);
  if (recordRows) {
    assignDecisionRewards({
      rows,
      finalPotential: terminalPotentialForActor(engine, candidateActor, rewardVersion),
      result,
      actor: candidateActor,
      spellTradeTerms: spellTrade
        ? spellTradeRowTerms({ weight: spellTradeWeight, casts: spellTrade.casts, rows: rows.length })
        : null,
    });
  }

  const played = engine.state.replay.events.filter(
    (event) => event.type === "card_played" && event.actor === candidateActor,
  );
  const opponentPlayed = engine.state.replay.events.filter(
    (event) => event.type === "card_played" && event.actor === opponentActor,
  );
  const realizedIntervals = {};
  for (let index = 0; index + 1 < decisionTicks.length; index += 1) {
    histogramAdd(realizedIntervals, decisionTicks[index + 1] - decisionTicks[index]);
  }
  const deploymentIntervals = {};
  for (let index = 0; index + 1 < played.length; index += 1) {
    histogramAdd(deploymentIntervals, played[index + 1].tick - played[index].tick);
  }
  const deploymentsByCard = {};
  for (const event of played) {
    histogramAdd(deploymentsByCard, event.card_id);
  }
  const candidatePoint = result.winner === null
    ? 0.5
    : result.winner === candidateActor ? 1 : 0;
  return {
    seed,
    candidate_actor: candidateActor,
    cadence,
    opponent: opponentBotId,
    ...(punisher ? { punish_margin: punisher.punish_margin } : {}),
    ...(punisher?.variant ? { punish_variant: punisher.variant } : {}),
    mode,
    winner: result.winner,
    reason: result.reason,
    candidate_point: candidatePoint,
    tick: result.tick,
    score: result.score,
    stats: {
      ...stats,
      inference_ms: Math.round(stats.inference_ms * 1000) / 1000,
      decision_ticks_first: decisionTicks[0] ?? null,
      successful_deployments: played.length,
      opponent_deployments: opponentPlayed.length,
      first_deployment_tick: played[0]?.tick ?? null,
      realized_interval_histogram: realizedIntervals,
      deployment_interval_histogram: deploymentIntervals,
      deployments_by_card: deploymentsByCard,
      playstyle_diagnostics: finishPlaystyle(playstyle),
      ...(punisher ? { punisher } : {}),
      ...(mirrorOpponent ? { [mirrorOpponent.statsKey ?? "mirror_opponent"]: { ...mirrorOpponent.stats } } : {}),
      ...(opponentModel
        ? {
            opponent_decisions: opponentModelStats.decisions,
            opponent_illegal_attempts: opponentModelStats.illegal_attempts,
          }
        : {}),
    },
    action_stream_hash: actionStreamHash(actionStream),
    final_state_hash: engine.getStateHash(),
    ...(fireballOpportunityLog ? { fireball_opportunities: firstOpportunities } : {}),
    ...(forcedFireball ? { forced_fireball: forced } : {}),
    ...(fireballAim ? { fireball_aim: fireballAim } : {}),
    ...(arrowsOpportunityLog ? { arrows_opportunity: firstArrows } : {}),
    ...(forcedArrows ? { forced_arrows: forcedArrowsRecord } : {}),
    ...(forcedLaneSwap ? { forced_lane_swap: laneSwapRecord } : {}),
    ...(spellTrade ? { spell_trade: spellTradeRecord({ weight: spellTradeWeight, casts: spellTrade.casts }) } : {}),
    rows: recordRows ? rows : null,
    probes: probeStride > 0 ? probes : null,
    replay: returnReplay
      ? {
          initial_card_state: initialCardState,
          actions: engine.state.replay.actions,
          events: engine.state.replay.events,
          result,
        }
      : null,
  };
}

// Compact little-endian binary trajectory: a JSON header describing typed
// arrays in one .bin file. Boards are stored sparse (index, float32 value);
// observations are Float32Array in the runtime, so float32 is lossless.
const ARRAY_SPECS = Object.freeze([
  ["tick", Int32Array, (row) => [row.tick]],
  ["card_index", Int16Array, (row) => [row.card_index]],
  ["placement_index", Int16Array, (row) => [row.placement_index]],
  ["delay_index", Int16Array, (row) => [row.delay_index]],
  ["delay_ticks", Int16Array, (row) => [row.delay_ticks]],
  ["reward", Float64Array, (row) => [row.reward]],
  ["discounted_return", Float64Array, (row) => [row.discounted_return]],
  ["behavior_log_probability", Float64Array, (row) => [row.behavior_log_probability ?? NaN]],
  ["behavior_card_log_probability", Float64Array, (row) => [row.behavior_card_log_probability ?? NaN]],
  ["behavior_placement_log_probability", Float64Array, (row) => [row.behavior_placement_log_probability ?? NaN]],
  ["behavior_delay_log_probability", Float64Array, (row) => [row.behavior_delay_log_probability ?? NaN]],
  ["global", Float32Array, (row) => row.global],
  ["card_mask", Uint8Array, (row) => row.card_mask],
]);

function concatTyped(ArrayType, chunks) {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const output = new ArrayType(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

function offsetsFor(rows, key) {
  const offsets = new Int32Array(rows.length + 1);
  for (let index = 0; index < rows.length; index += 1) {
    offsets[index + 1] = offsets[index] + rows[index][key].length;
  }
  return offsets;
}

export function encodeCadenceEpisode({ rows, meta, rewardVersion = EDGER_V2_CADENCE_REWARD_VERSION }) {
  assertRewardVersion(rewardVersion);
  for (const row of rows) {
    if (row.global.length !== EDGER_V2_GLOBAL_FEATURES || row.card_mask.length !== EDGER_V2_CARD_ACTIONS.length) {
      throw new Error("cadence row has the wrong global/card-mask width");
    }
    if (row.delay_ticks < 1 || row.delay_ticks > EDGER_V2_DELAY_BINS) {
      throw new Error("cadence row delay_ticks out of range");
    }
  }
  const arrays = ARRAY_SPECS.map(([name, ArrayType, pick]) => [
    name,
    concatTyped(ArrayType, rows.map((row) => pick(row))),
  ]);
  arrays.push(["board_offsets", offsetsFor(rows, "board_indices")]);
  arrays.push(["board_indices", Uint16Array.from(rows.flatMap((row) => row.board_indices))]);
  arrays.push(["board_values", Float32Array.from(rows.flatMap((row) => row.board_values))]);
  arrays.push(["placement_offsets", offsetsFor(rows, "placement_legal")]);
  arrays.push(["placement_indices", Uint16Array.from(rows.flatMap((row) => row.placement_legal))]);

  const layout = {};
  let offset = 0;
  const parts = [];
  for (const [name, typed] of arrays) {
    const padding = (8 - (offset % 8)) % 8;
    if (padding) {
      parts.push(Buffer.alloc(padding));
      offset += padding;
    }
    const bytes = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength);
    layout[name] = {
      dtype: typed.constructor.name,
      offset,
      length: typed.length,
    };
    parts.push(bytes);
    offset += bytes.length;
  }
  const body = Buffer.concat(parts);
  const header = {
    schema_version: EDGER_V2_CADENCE_EPISODE_SCHEMA,
    rows: rows.length,
    board_size: EDGER_V2_BOARD_SIZE,
    placements: PLACEMENTS,
    global_features: EDGER_V2_GLOBAL_FEATURES,
    card_actions: EDGER_V2_CARD_ACTIONS.length,
    delay_bins: EDGER_V2_DELAY_BINS,
    per_tick_gamma: EDGER_V2_CADENCE_PER_TICK_GAMMA,
    reward_version: rewardVersion,
    little_endian: true,
    body_sha256: createHash("sha256").update(body).digest("hex"),
    arrays: layout,
    ...meta,
  };
  return { header, body };
}

// Deterministic seed list from a label, independent of the LCG streams used by
// the frozen suites, with explicit exclusions.
export function deriveLabelledSeeds({ label, count, exclude = new Set() }) {
  const seeds = [];
  for (let index = 0; seeds.length < count; index += 1) {
    const digest = createHash("sha256").update(`${label}|${index}`).digest();
    const seed = 1 + (digest.readUInt32BE(0) % 2_000_000_000);
    if (!exclude.has(seed) && !seeds.includes(seed)) {
      seeds.push(seed);
    }
  }
  return seeds;
}

export function lcgSeedPrefix(seed, count) {
  const rng = createRng(seed);
  const seeds = new Set();
  for (let index = 0; index < count; index += 1) {
    seeds.add(1 + Math.floor(rng() * 2_000_000_000));
  }
  return seeds;
}
