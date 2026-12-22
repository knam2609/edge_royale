// Fifteenth comparison, Stage 1: the lane mirror test and the reached-state
// lane-value comparison (docs/EDGER_LANE_VARIETY_COMPARISON.md). Evaluation
// only; never imported by src/, and off unless the `lane-mirror` command or
// its worker uses it.
//
// The mirror M reflects the board through its vertical centre line,
// x -> 18 - x, and is defined on engine states, never on observations:
// - every entity, pending effect and recent combat event moves to its
//   mirrored position; x components of velocities and forced motion change
//   sign; troops' preferred lanes are mirrored;
// - entity ids are relabelled so each id sits where the engine itself puts
//   that id under mirrored play: each side's `*_crown_left` and
//   `*_crown_right` exchange (ids stay at their positions, so the engine's id
//   tie-breaks keep their meaning on the real board), and the members of a
//   multi-unit formation (Archers, Goblins) exchange with their mirrored
//   formation slot; target ids follow;
// - hands, deck queues, elixir, tick, phase, crowns and sequences are kept.
// The mirrored observation is buildEdgerV2Observation of M(s). Reflecting the
// observation tensor instead is not equivalent: board cells are floor(x), so
// an entity on an integer canonical x = k lands in column 18 - k under M,
// while a column reversal puts it in column 17 - k. Both king towers sit at
// x = 9 (M keeps them in column 9; the reversal moves them to 8), and troops
// stop on integer x too. reflectObservationTensor exists only to check that
// contract.
import { enumerateLegalCardActions } from "../src/ai/botRuntime.js";
import {
  EDGER_V2_BOARD_CHANNELS,
  EDGER_V2_BOARD_HEIGHT,
  EDGER_V2_BOARD_WIDTH,
  EDGER_V2_CARD_ACTIONS,
  buildEdgerV2LegalMasks,
  buildEdgerV2Observation,
  encodeEdgerV2Action,
} from "../src/ai/v2/observation.js";
import {
  computeEdgerV2CardLogits,
  computeEdgerV2DelayLogits,
  computeEdgerV2PlacementLogits,
  encodeEdgerV2PolicyState,
} from "../src/ai/v2/policy.js";
import { getCard } from "../src/sim/cards.js";
import { ElixirTracker } from "../src/sim/elixir.js";
import { getScoreSnapshot } from "../src/sim/match.js";
import { createProductionEngine } from "../src/sim/productionMatch.js";
import { EDGER_V2_CADENCES, decideEdgerV2WithCadence, maskedLogSoftmax } from "./edger-v2-cadence-core.mjs";

export const LANE_MIRROR_SCHEMA = "edger_lane_mirror_v1";
export const LANE_MIRROR_WIDTH = EDGER_V2_BOARD_WIDTH;
// Canonical y of the river centre: the model's own half is below it.
const RIVER_CENTRE_Y = 16;
const CENTRE_X = LANE_MIRROR_WIDTH / 2;
// Board channels holding an x component (own and enemy velocity x, target x).
export const OBSERVATION_X_CHANNELS = Object.freeze([10, 12, 14, 16]);
// Globals that name a lane: own/enemy left and right crown towers (destroyed
// flags, HP) and the per-tower spell-lethal flags.
export const OBSERVATION_LANE_GLOBAL_PAIRS = Object.freeze([
  [44, 45], [46, 47], [48, 49], [51, 52], [96, 97], [99, 100],
]);
// Fidelity tolerances (fixed before any population game): positions agree
// "exactly" within 1e-6 tiles and "closely" within 0.05 tiles; HP, ids,
// targets, effects, hands and elixir must agree exactly in both.
export const MIRROR_EXACT_TOLERANCE = 1e-6;
export const MIRROR_CLOSE_TOLERANCE = 0.05;
export const OBSERVATION_TOLERANCE = 1e-6;
export const LANE_BRANCH_FAMILIES = Object.freeze(["any", "stay", "follow", "competing", "threat", "push"]);

function roundCoord(value) {
  return Math.round(value * 10000) / 10000;
}

function negate(value) {
  return value === 0 ? 0 : -value;
}

// A mirrored position, quantized as the engine quantizes positions, so
// M(M(s)) = s exactly for engine-made states.
export function mirrorCoordinate(x) {
  return roundCoord(LANE_MIRROR_WIDTH - x);
}

function otherTeam(actor) {
  return actor === "blue" ? "red" : "blue";
}

// The formation slot each slot mirrors into: the slot whose offset is
// (-x, y). Throws for a formation that is not mirror-symmetric.
export function formationMirrorPermutation(cardId) {
  const offsets = getCard(cardId)?.spawn_offsets ?? [];
  if (offsets.length <= 1) {
    return [0];
  }
  return offsets.map((offset, index) => {
    const match = offsets.findIndex((other) =>
      Math.abs((other.x ?? 0) + (offset.x ?? 0)) <= 1e-12 && Math.abs((other.y ?? 0) - (offset.y ?? 0)) <= 1e-12);
    if (match < 0) {
      throw new Error(`${cardId} slot ${index} has no mirrored slot`);
    }
    return match;
  });
}

export function isMultiUnitCard(cardId) {
  return (getCard(cardId)?.spawn_offsets?.length ?? 1) >= 2;
}

// The id relabelling of M: crown towers left <-> right, formation members by
// formationMirrorPermutation (from the state's troop_deployed events).
export function mirrorIdMap(state) {
  const map = new Map();
  for (const team of ["blue", "red"]) {
    map.set(`${team}_crown_left`, `${team}_crown_right`);
    map.set(`${team}_crown_right`, `${team}_crown_left`);
  }
  for (const event of state.replay?.events ?? []) {
    if (event.type !== "troop_deployed" || event.entity_ids.length <= 1) {
      continue;
    }
    const permutation = formationMirrorPermutation(event.card_id);
    if (permutation.length !== event.entity_ids.length) {
      throw new Error(`a ${event.card_id} formation of ${event.entity_ids.length} has ${permutation.length} slots`);
    }
    event.entity_ids.forEach((id, index) => map.set(id, event.entity_ids[permutation[index]]));
  }
  return map;
}

function relabel(map, id) {
  return id === null || id === undefined ? id : map.get(id) ?? id;
}

function mirrorEntity(entity, map) {
  const mirrored = {
    ...entity,
    id: relabel(map, entity.id),
    x: mirrorCoordinate(entity.x),
    target_entity_id: relabel(map, entity.target_entity_id),
    velocity: { x: negate(entity.velocity?.x ?? 0), y: entity.velocity?.y ?? 0 },
    forced_motion_vector: {
      x: negate(entity.forced_motion_vector?.x ?? 0),
      y: entity.forced_motion_vector?.y ?? 0,
    },
  };
  if (entity.preferred_lane_x !== undefined && entity.preferred_lane_x !== null) {
    mirrored.preferred_lane_x = mirrorCoordinate(entity.preferred_lane_x);
  }
  if (entity.ground_blocker) {
    mirrored.ground_blocker = {
      ...entity.ground_blocker,
      minX: mirrorCoordinate(entity.ground_blocker.maxX),
      maxX: mirrorCoordinate(entity.ground_blocker.minX),
    };
  }
  return mirrored;
}

function mirrorEvent(event, map) {
  const mirrored = { ...event };
  for (const key of ["x", "attacker_x", "target_x"]) {
    if (typeof event[key] === "number") {
      mirrored[key] = mirrorCoordinate(event[key]);
    }
  }
  for (const key of ["attacker_id", "target_id"]) {
    if (key in event) {
      mirrored[key] = relabel(map, event[key]);
    }
  }
  return mirrored;
}

function cloneTracker(tracker) {
  const copy = new ElixirTracker({ initial: tracker.elixir, max: tracker.max });
  copy.regenAccumulatorTicks = tracker.regenAccumulatorTicks;
  return copy;
}

function cloneCardState(cardState, reverseHands = false) {
  const side = (actor) => ({
    hand: reverseHands ? [...cardState[actor].hand].reverse() : [...cardState[actor].hand],
    draw_pile: [...cardState[actor].draw_pile],
  });
  return { blue: side("blue"), red: side("red") };
}

// M(s): a new state object; `state` is never modified. The event log is
// history, not state: only the troop_deployed events that define formations
// are kept (mirrored), so M(M(s)) can relabel again.
export function mirrorState(state) {
  const map = mirrorIdMap(state);
  const entities = state.entities.map((entity) => mirrorEntity(entity, map))
    .sort((left, right) => left.id.localeCompare(right.id));
  return {
    seed: state.seed,
    tick: state.tick,
    arena: state.arena,
    isOvertime: state.isOvertime,
    overtime_start_tick: state.overtime_start_tick,
    entities,
    spawn_sequence: state.spawn_sequence,
    effect_sequence: state.effect_sequence,
    pending_effects: state.pending_effects.map((effect) => ({
      ...effect,
      x: mirrorCoordinate(effect.x),
      ...(typeof effect.launch_x === "number" ? { launch_x: mirrorCoordinate(effect.launch_x) } : {}),
    })),
    recent_combat_events: (state.recent_combat_events ?? []).map((event) => mirrorEvent(event, map)),
    card_state: cloneCardState(state.card_state),
    replay: {
      seed: state.replay?.seed ?? state.seed,
      actions: [],
      events: (state.replay?.events ?? [])
        .filter((event) => event.type === "troop_deployed")
        .map((event) => ({ ...event, x: mirrorCoordinate(event.x), entity_ids: [...event.entity_ids] })),
    },
    match_result: state.match_result ? structuredClone(state.match_result) : null,
    elixir: { blue: cloneTracker(state.elixir.blue), red: cloneTracker(state.elixir.red) },
  };
}

// P(s): both hands' slot order reversed. Slot order records only arrival
// order (cyclePlayedCard), so P changes no rule; only the observation's slot
// globals (76-83) see it.
export function slotPermutedState(state) {
  return { ...state, card_state: cloneCardState(state.card_state, true) };
}

// The read-only engine surface that the observation and legal-action
// builders use, over any state object.
export function engineView(state) {
  return {
    state,
    getHand: (actor) => [...(state.card_state[actor]?.hand ?? [])],
    getDeckQueue: (actor) => [...(state.card_state[actor]?.draw_pile ?? [])],
    getScore: () => getScoreSnapshot(state.entities),
    getMatchResult: () => state.match_result,
  };
}

// A steppable production engine whose state is `fields` (for tests and
// one-step checks). The engine's own arena object is kept.
export function engineFromState(fields) {
  const engine = createProductionEngine({ seed: fields.seed });
  const { arena: _arena, ...rest } = fields;
  Object.assign(engine.state, rest);
  return engine;
}

export function mirrorAction(action) {
  if (!action || action.type !== "PLAY_CARD") {
    return action;
  }
  return { ...action, x: mirrorCoordinate(action.x) };
}

// The contract check's tensor reflection of an observation: columns
// reversed, x channels negated, lane globals exchanged. Not a mirrored
// observation (see the header).
export function reflectObservationTensor(observation) {
  const board = new Float32Array(observation.board.length);
  for (let row = 0; row < EDGER_V2_BOARD_HEIGHT; row += 1) {
    for (let column = 0; column < EDGER_V2_BOARD_WIDTH; column += 1) {
      const from = (row * EDGER_V2_BOARD_WIDTH + column) * EDGER_V2_BOARD_CHANNELS;
      const to = (row * EDGER_V2_BOARD_WIDTH + (EDGER_V2_BOARD_WIDTH - 1 - column)) * EDGER_V2_BOARD_CHANNELS;
      for (let channel = 0; channel < EDGER_V2_BOARD_CHANNELS; channel += 1) {
        const value = observation.board[from + channel];
        board[to + channel] = OBSERVATION_X_CHANNELS.includes(channel) ? negate(value) : value;
      }
    }
  }
  const global = Float32Array.from(observation.global);
  for (const [left, right] of OBSERVATION_LANE_GLOBAL_PAIRS) {
    global[left] = observation.global[right];
    global[right] = observation.global[left];
  }
  return { board, global };
}

function canonicalPoint(actor, x, y) {
  return actor === "blue"
    ? { x: LANE_MIRROR_WIDTH - x, y: EDGER_V2_BOARD_HEIGHT - y }
    : { x, y };
}

// The board cells where obs(M(s)) and the tensor reflection of obs(s) may
// differ: in the row of each living entity or pending effect on an integer
// canonical x = k, column 17 - k (where the reversal puts it) and column
// 18 - k (where M puts it; 17 at k = 0).
export function integerColumnCells(state, actor) {
  const cells = new Set();
  const add = (x, y) => {
    if (Math.abs(x - Math.round(x)) > 1e-9) {
      return;
    }
    const point = canonicalPoint(actor, x, y);
    const row = Math.min(EDGER_V2_BOARD_HEIGHT - 1, Math.max(0, Math.floor(point.y)));
    const column = Math.min(EDGER_V2_BOARD_WIDTH - 1, Math.max(0, Math.round(point.x)));
    cells.add(row * EDGER_V2_BOARD_WIDTH + (EDGER_V2_BOARD_WIDTH - 1 - column));
    cells.add(row * EDGER_V2_BOARD_WIDTH + Math.min(EDGER_V2_BOARD_WIDTH - 1, EDGER_V2_BOARD_WIDTH - column));
  };
  for (const entity of state.entities) {
    if (entity.hp > 0) {
      add(entity.x, entity.y);
    }
  }
  for (const effect of state.pending_effects ?? []) {
    if (Number.isFinite(effect.x) && Number.isFinite(effect.y)) {
      add(effect.x, effect.y);
    }
  }
  return cells;
}

// The corrected observation contract at one state: obs(M(s)) (built from the
// reflected engine state) equals the tensor reflection of obs(s) in every
// global and every board cell, except the integer-column cells.
export function observationContract({ observation, mirroredObservation, state, actor }) {
  const reflected = reflectObservationTensor(observation);
  const exempt = integerColumnCells(state, actor);
  let globalMismatches = 0;
  for (let index = 0; index < reflected.global.length; index += 1) {
    if (Math.abs(reflected.global[index] - mirroredObservation.global[index]) > OBSERVATION_TOLERANCE) {
      globalMismatches += 1;
    }
  }
  let outside = 0;
  let exemptCells = 0;
  for (let cell = 0; cell < EDGER_V2_BOARD_HEIGHT * EDGER_V2_BOARD_WIDTH; cell += 1) {
    let differs = false;
    for (let channel = 0; channel < EDGER_V2_BOARD_CHANNELS; channel += 1) {
      const offset = cell * EDGER_V2_BOARD_CHANNELS + channel;
      if (Math.abs(reflected.board[offset] - mirroredObservation.board[offset]) > OBSERVATION_TOLERANCE) {
        differs = true;
        break;
      }
    }
    if (differs) {
      if (exempt.has(cell)) {
        exemptCells += 1;
      } else {
        outside += 1;
      }
    }
  }
  return { global_mismatches: globalMismatches, cells_outside: outside, exempt_cells_differing: exemptCells };
}

function observationsEqual(left, right) {
  if (left.board.length !== right.board.length || left.global.length !== right.global.length) {
    return false;
  }
  for (let index = 0; index < left.board.length; index += 1) {
    if (left.board[index] !== right.board[index]) {
      return false;
    }
  }
  for (let index = 0; index < left.global.length; index += 1) {
    if (left.global[index] !== right.global[index]) {
      return false;
    }
  }
  return true;
}

function actionKey(action) {
  return `${action.cardId}|${action.x}|${action.y}`;
}

// legal(M(s)) must be M(legal(s)), as sets. Returns the symmetric difference size.
export function legalMirrorMismatches(legalActions, mirroredLegalActions) {
  const expected = new Set(legalActions.map((action) => actionKey(mirrorAction(action))));
  const actual = new Set(mirroredLegalActions.map(actionKey));
  let mismatches = 0;
  for (const key of expected) {
    if (!actual.has(key)) {
      mismatches += 1;
    }
  }
  for (const key of actual) {
    if (!expected.has(key)) {
      mismatches += 1;
    }
  }
  return mismatches;
}

// The canonical lane of a play: "split" for a multi-unit formation on a
// centre column (the engine sends it to both bridges), else W (canonical
// x < 9) or E.
export function playLane(actor, action) {
  if (!action || action.type !== "PLAY_CARD") {
    return null;
  }
  if (isMultiUnitCard(action.cardId) && Math.abs(Math.abs(action.x - CENTRE_X) - 0.5) <= 1e-9) {
    return "split";
  }
  return canonicalPoint(actor, action.x, action.y).x < CENTRE_X ? "W" : "E";
}

export function isTroopCard(cardId) {
  return getCard(cardId)?.type === "troop";
}

// The opener and first plays' depth band, by the tile's canonical y.
export function depthBand(actor, action) {
  const y = canonicalPoint(actor, action.x, action.y).y;
  return y < 9 ? "back" : y >= 14 ? "river" : "between";
}

function entityLanes(canonicalX) {
  if (canonicalX < CENTRE_X) {
    return ["W"];
  }
  return canonicalX > CENTRE_X ? ["E"] : ["W", "E"];
}

// The situation at a decision, from the actor's side (canonical lanes).
// threat: lanes with a living enemy troop on the actor's half; push: lanes
// with a living own troop on the enemy half. Strata: competing (a threat and
// a push in different lanes), threat, push, towers (no threat or push, and
// either side's crown towers differ in HP), other.
export function decisionSituation(state, actor) {
  const threat = new Set();
  const push = new Set();
  for (const entity of state.entities) {
    if (entity.entity_type !== "troop" || entity.hp <= 0) {
      continue;
    }
    const point = canonicalPoint(actor, entity.x, entity.y);
    if (entity.team !== actor && point.y < RIVER_CENTRE_Y) {
      entityLanes(point.x).forEach((lane) => threat.add(lane));
    } else if (entity.team === actor && point.y > RIVER_CENTRE_Y) {
      entityLanes(point.x).forEach((lane) => push.add(lane));
    }
  }
  const competing = [...threat].some((left) => [...push].some((right) => left !== right));
  const crowns = (team) => state.entities.filter((entity) =>
    entity.entity_type === "tower" && entity.team === team && entity.tower_role !== "king");
  const towersDiffer = ["blue", "red"].some((team) => {
    const [first, second] = crowns(team);
    return first && second && Math.max(0, first.hp) !== Math.max(0, second.hp);
  });
  const stratum = competing
    ? "competing"
    : threat.size > 0 ? "threat" : push.size > 0 ? "push" : towersDiffer ? "towers" : "other";
  return { stratum, threat: [...threat].sort(), push: [...push].sort() };
}

// The response of a troop play to its situation.
export function playResponse(situation, lane) {
  if (lane === "split") {
    return "split";
  }
  const threat = new Set(situation.threat);
  const push = new Set(situation.push);
  switch (situation.stratum) {
    case "competing":
      return threat.has(lane) && !push.has(lane)
        ? "defend"
        : push.has(lane) && !threat.has(lane) ? "support" : "both";
    case "threat":
      return threat.has(lane) ? "toward_threat" : "away";
    case "push":
      return push.has(lane) ? "support" : "other_lane";
    default:
      return "none";
  }
}

// The answer at M(s), relative to a troop play `own` at s:
// exact (M(own) with the same delay), follow / stay (the same card, its lane
// the other / the same canonical lane), split (the same card, a split
// deployment at s or M(s)), card_<follow|stay|split> (another troop card),
// spell, pass.
export function mirrorClass({ actor, own, ownDelay, mirrored, mirroredDelay }) {
  if (!mirrored || mirrored.type !== "PLAY_CARD") {
    return "pass";
  }
  if (!isTroopCard(mirrored.cardId)) {
    return "spell";
  }
  const ownLane = playLane(actor, own);
  const mirroredLane = playLane(actor, mirrored);
  const relation = ownLane === "split" || mirroredLane === "split"
    ? "split"
    : ownLane === mirroredLane ? "stay" : "follow";
  if (mirrored.cardId !== own.cardId) {
    return `card_${relation}`;
  }
  const expected = mirrorAction(own);
  if (relation === "follow" && mirrored.x === expected.x && mirrored.y === expected.y && mirroredDelay === ownDelay) {
    return "exact";
  }
  return relation;
}

function sameAction(left, leftDelay, right, rightDelay) {
  if (leftDelay !== rightDelay) {
    return false;
  }
  if (left?.type !== "PLAY_CARD" || right?.type !== "PLAY_CARD") {
    return left?.type === right?.type;
  }
  return left.cardId === right.cardId && left.x === right.x && left.y === right.y;
}

// Joint log-probability of (action, delay) under the model's sampling policy
// at an observation: card + placement (none for PASS) + delay, as the
// collector records behaviour log-probabilities.
export function jointLogProbability({ model, observation, actor, legalActions, action, delayTicks }) {
  const encodedState = encodeEdgerV2PolicyState({ model, observation });
  const indices = encodeEdgerV2Action({ actor, action, delayTicks });
  const cardMask = buildEdgerV2LegalMasks({ actor, legalActions }).card;
  const cardLogits = computeEdgerV2CardLogits({ model, encodedState, mask: cardMask });
  let total = maskedLogSoftmax(cardLogits, cardMask)[indices.card_index];
  const masks = buildEdgerV2LegalMasks({ actor, legalActions, selectedCardIndex: indices.card_index });
  if (indices.card_index !== 0) {
    if (!masks.placement[indices.placement_index]) {
      throw new Error("the action's tile is not legal at this state");
    }
    const placementLogits = computeEdgerV2PlacementLogits({
      model, encodedState, cardIndex: indices.card_index, mask: masks.placement,
    });
    total += maskedLogSoftmax(placementLogits, masks.placement)[indices.placement_index];
  }
  const delayLogits = computeEdgerV2DelayLogits({
    model, encodedState, cardIndex: indices.card_index, placementIndex: indices.placement_index, mask: masks.delay,
  });
  total += maskedLogSoftmax(delayLogits, masks.delay)[indices.delay_index];
  return total;
}

// Compact snapshot of a state for the fidelity comparison.
export function fidelitySnapshot(state) {
  return {
    tick: state.tick,
    isOvertime: state.isOvertime,
    entities: state.entities.map((entity) => ({
      id: entity.id,
      hp: entity.hp,
      x: entity.x,
      y: entity.y,
      target: entity.target_entity_id ?? null,
    })),
    effects: state.pending_effects.map((effect) => ({
      id: effect.effect_id, card: effect.card_id, actor: effect.actor, resolve: effect.resolve_tick, x: effect.x, y: effect.y,
    })),
    elixir: ["blue", "red"].map((actor) => [state.elixir[actor].elixir, state.elixir[actor].regenAccumulatorTicks]),
    cards: JSON.stringify(state.card_state),
    result: state.match_result
      ? { winner: state.match_result.winner, reason: state.match_result.reason, tick: state.match_result.tick }
      : null,
  };
}

// Compare two snapshots. Returns the largest position error, or Infinity
// when anything discrete differs (entity set, HP, targets, effects, elixir,
// hands, result).
export function snapshotDistance(expected, actual) {
  if (expected.tick !== actual.tick || expected.isOvertime !== actual.isOvertime ||
      expected.entities.length !== actual.entities.length || expected.effects.length !== actual.effects.length ||
      expected.cards !== actual.cards || JSON.stringify(expected.elixir) !== JSON.stringify(actual.elixir) ||
      JSON.stringify(expected.result) !== JSON.stringify(actual.result)) {
    return Infinity;
  }
  let worst = 0;
  for (let index = 0; index < expected.entities.length; index += 1) {
    const left = expected.entities[index];
    const right = actual.entities[index];
    if (left.id !== right.id || left.hp !== right.hp || left.target !== right.target) {
      return Infinity;
    }
    worst = Math.max(worst, Math.abs(left.x - right.x), Math.abs(left.y - right.y));
  }
  for (let index = 0; index < expected.effects.length; index += 1) {
    const left = expected.effects[index];
    const right = actual.effects[index];
    if (left.id !== right.id || left.card !== right.card || left.actor !== right.actor || left.resolve !== right.resolve) {
      return Infinity;
    }
    worst = Math.max(worst, Math.abs(left.x - right.x), Math.abs(left.y - right.y));
  }
  return worst;
}

function cardPlays(events) {
  return events.filter((event) => event.type === "card_played")
    .map((event) => `${event.tick}|${event.actor}|${event.card_id}|${event.x}|${event.y}`);
}

// The mirrored whole-game replay (fidelity). Both sides' recorded actions are
// replayed in mirrored form from the start, with no policy, on a fresh
// production engine (the opening state is its own mirror). `snapshots` maps a
// state tick to fidelitySnapshot(M(s)) of the recorded game at that tick (the
// model's decision states); `finalSnapshot` is that of M(final state);
// `recordedPlays` are the recorded game's card_played events. The replay is
// faithful when every mirrored play is accepted exactly when its original
// was, the result (winner, reason, tick) is the same, and the final state is
// the mirror of the recorded one within MIRROR_CLOSE_TOLERANCE.
export function replayMirroredGame({ seed, actions, snapshots, finalSnapshot, recordedPlays, maxTicks }) {
  const engine = createProductionEngine({ seed });
  const byTick = new Map();
  for (const action of actions) {
    const list = byTick.get(action.tick) ?? [];
    list.push(mirrorAction(action));
    byTick.set(action.tick, list);
  }
  let checked = 0;
  let exactThrough = 0;
  let closeThrough = 0;
  let firstExactDivergence = null;
  let firstCloseDivergence = null;
  const compare = (expected) => {
    const distance = snapshotDistance(expected, fidelitySnapshot(engine.state));
    checked += 1;
    if (firstExactDivergence === null && distance > MIRROR_EXACT_TOLERANCE) {
      firstExactDivergence = engine.state.tick;
    }
    if (firstCloseDivergence === null && distance > MIRROR_CLOSE_TOLERANCE) {
      firstCloseDivergence = engine.state.tick;
    }
    if (firstExactDivergence === null) {
      exactThrough += 1;
    }
    if (firstCloseDivergence === null) {
      closeThrough += 1;
    }
  };
  while (engine.state.tick < maxTicks && !engine.getMatchResult()) {
    const expected = snapshots.get(engine.state.tick);
    if (expected) {
      compare(expected);
    }
    engine.step(byTick.get(engine.state.tick + 1) ?? []);
    if (engine.shouldStartOvertime()) {
      engine.setOvertime(true);
    }
  }
  const finalDistance = snapshotDistance(finalSnapshot, fidelitySnapshot(engine.state));
  const mirroredPlays = cardPlays(engine.state.replay.events);
  const expectedPlays = recordedPlays.map((event) =>
    `${event.tick}|${event.actor}|${event.card_id}|${mirrorCoordinate(event.x)}|${event.y}`);
  const playsAccepted = JSON.stringify(mirroredPlays) === JSON.stringify(expectedPlays);
  const result = engine.getMatchResult();
  const outcomeEqual = Boolean(result) && finalSnapshot.result !== null &&
    result.winner === finalSnapshot.result.winner && result.reason === finalSnapshot.result.reason &&
    result.tick === finalSnapshot.result.tick;
  return {
    decisions_checked: checked,
    decisions_exact: exactThrough,
    decisions_close: closeThrough,
    first_exact_divergence_tick: firstExactDivergence,
    first_close_divergence_tick: firstCloseDivergence,
    plays_accepted: playsAccepted,
    outcome_equal: outcomeEqual,
    final_position_error: Number.isFinite(finalDistance) ? finalDistance : null,
    final_exact: finalDistance <= MIRROR_EXACT_TOLERANCE,
    final_close: finalDistance <= MIRROR_CLOSE_TOLERANCE,
    faithful: playsAccepted && outcomeEqual && finalDistance <= MIRROR_CLOSE_TOLERANCE,
    mirrored_winner: result?.winner ?? null,
  };
}

function countAdd(counts, key, amount = 1) {
  counts[key] = (counts[key] ?? 0) + amount;
}

// The per-game probe for runEdgerV2CadenceMatch's `probe` hook. It only
// reads the engine. At each decision of the model it builds M(s) and P(s),
// asks the model at both, checks the observation and legal-action contracts,
// classifies the decision, and picks the game's lane-swap branch decisions:
// the first eligible decision of each family (LANE_BRANCH_FAMILIES). A
// decision is eligible when s is asymmetric (obs(M(s)) != obs(s)), the model
// plays a troop that is not a split deployment, and the same card on the
// mirrored tile (same row) is legal at s.
// `opponentCardState`: another seed's opening hand and queue for the
// opponent, for the opener's opponent-hand read.
export function createLaneMirrorProbe({ model, cadence = EDGER_V2_CADENCES.LEARNED, opponentCardState = null }) {
  const counts = {};
  const record = {
    decisions: 0,
    symmetric: 0,
    asymmetric: 0,
    exact_consistent: 0,
    slot_changed: 0,
    slot_mirror_ties: 0,
    contract: { global_mismatches: 0, cells_outside: 0, exempt_cells_differing: 0, legal_mismatches: 0 },
    // log mu(a|s) - log mu(M(a)|M(s)) at asymmetric decisions.
    gap: { count: 0, sum: 0, sum_abs: 0, sum_squares: 0, above_ln2: 0, max_abs: 0 },
    counts,
    opener: null,
    first_plays: [],
    branches: Object.fromEntries(LANE_BRANCH_FAMILIES.map((family) => [family, null])),
  };
  const snapshots = new Map();
  let finalSnapshot = null;
  const decision = ({ engine, actor, legalActions, decision: own, decisionIndex, tick }) => {
    const state = engine.state;
    const mirrored = mirrorState(state);
    const mirroredView = engineView(mirrored);
    const mirroredObservation = buildEdgerV2Observation({ engine: mirroredView, actor });
    const contract = observationContract({
      observation: own.observation, mirroredObservation, state, actor,
    });
    record.contract.global_mismatches += contract.global_mismatches;
    record.contract.cells_outside += contract.cells_outside;
    record.contract.exempt_cells_differing += contract.exempt_cells_differing;
    const mirroredLegal = enumerateLegalCardActions({ engine: mirroredView, actor, model });
    const legalMismatches = legalMirrorMismatches(legalActions, mirroredLegal);
    record.contract.legal_mismatches += legalMismatches;
    const atMirror = decideEdgerV2WithCadence({
      model, engine: mirroredView, actor, legalActions: mirroredLegal, cadence, observation: mirroredObservation,
    });
    const permutedView = engineView(slotPermutedState(state));
    const permutedObservation = buildEdgerV2Observation({ engine: permutedView, actor });
    const atPermuted = decideEdgerV2WithCadence({
      model, engine: permutedView, actor, legalActions, cadence, observation: permutedObservation,
    });
    snapshots.set(state.tick, fidelitySnapshot(mirrored));
    record.decisions += 1;
    const symmetric = observationsEqual(own.observation, mirroredObservation);
    const ownAction = own.action;
    const slotChanged = !sameAction(ownAction, own.delayTicks, atPermuted.action, atPermuted.delayTicks);
    if (slotChanged) {
      if (symmetric && sameAction(mirrorAction(ownAction), own.delayTicks, atPermuted.action, atPermuted.delayTicks)) {
        record.slot_mirror_ties += 1;
      } else {
        record.slot_changed += 1;
      }
    }
    if (symmetric) {
      record.symmetric += 1;
    } else {
      record.asymmetric += 1;
      if (sameAction(mirrorAction(ownAction), own.delayTicks, atMirror.action, atMirror.delayTicks)) {
        record.exact_consistent += 1;
      }
    }
    if (!symmetric && legalMismatches === 0) {
      // The draft's V-trace denominator error at the model's own action: how
      // far log mu(M(a)|M(s)) is from the probability the action was drawn
      // with, log mu(a|s).
      const gap = jointLogProbability({
        model, observation: own.observation, actor, legalActions, action: ownAction, delayTicks: own.delayTicks,
      }) - jointLogProbability({
        model, observation: mirroredObservation, actor, legalActions: mirroredLegal,
        action: mirrorAction(ownAction), delayTicks: own.delayTicks,
      });
      record.gap.count += 1;
      record.gap.sum += gap;
      record.gap.sum_abs += Math.abs(gap);
      record.gap.sum_squares += gap * gap;
      record.gap.max_abs = Math.max(record.gap.max_abs, Math.abs(gap));
      if (Math.abs(gap) > Math.LN2) {
        record.gap.above_ln2 += 1;
      }
    }
    const isPlay = ownAction.type === "PLAY_CARD";
    if (isPlay && record.opener === null) {
      let opponentSwapChanged = null;
      if (opponentCardState) {
        const enemy = otherTeam(actor);
        const swappedState = {
          ...state,
          card_state: { ...cloneCardState(state.card_state), [enemy]: structuredClone(opponentCardState) },
        };
        const swappedView = engineView(swappedState);
        const atSwap = decideEdgerV2WithCadence({
          model, engine: swappedView, actor, legalActions, cadence,
          observation: buildEdgerV2Observation({ engine: swappedView, actor }),
        });
        opponentSwapChanged = !sameAction(ownAction, own.delayTicks, atSwap.action, atSwap.delayTicks);
      }
      record.opener = {
        decision_index: decisionIndex,
        tick,
        card: ownAction.cardId,
        canonical: canonicalPoint(actor, ownAction.x, ownAction.y),
        lane: playLane(actor, ownAction),
        band: depthBand(actor, ownAction),
        symmetric,
        slot_changed: slotChanged,
        opponent_swap_changed: opponentSwapChanged,
      };
    }
    if (isPlay && record.first_plays.length < 3) {
      const lane = playLane(actor, ownAction);
      const firstLane = record.first_plays[0]?.lane ?? lane;
      record.first_plays.push({
        card: ownAction.cardId,
        band: depthBand(actor, ownAction),
        lane,
        relative: record.first_plays.length === 0
          ? "first"
          : lane === "split" || firstLane === "split" ? "split" : lane === firstLane ? "same" : "other",
      });
    }
    if (!isPlay || !isTroopCard(ownAction.cardId)) {
      countAdd(counts, `${symmetric ? "sym" : "asym"}|${isPlay ? "spell" : "pass"}`);
      return;
    }
    const situation = decisionSituation(state, actor);
    const lane = playLane(actor, ownAction);
    const response = playResponse(situation, lane);
    const mClass = mirrorClass({
      actor, own: ownAction, ownDelay: own.delayTicks, mirrored: atMirror.action, mirroredDelay: atMirror.delayTicks,
    });
    const swapAction = mirrorAction(ownAction);
    const swappable = lane !== "split" && legalActions.some((candidate) =>
      candidate.cardId === swapAction.cardId && candidate.x === swapAction.x && candidate.y === swapAction.y);
    countAdd(counts, `${symmetric ? "sym" : "asym"}|troop|${situation.stratum}|${response}|${mClass}|${swappable ? "swap" : "noswap"}`);
    if (symmetric || !swappable) {
      return;
    }
    const families = [
      "any",
      ...(mClass === "stay" ? ["stay"] : []),
      ...(mClass === "follow" || mClass === "exact" ? ["follow"] : []),
      ...(["competing", "threat", "push"].includes(situation.stratum) ? [situation.stratum] : []),
    ].filter((family) => record.branches[family] === null);
    if (families.length === 0) {
      return;
    }
    const selected = {
      decision_index: decisionIndex,
      tick,
      overtime: Boolean(state.isOvertime),
      card_id: ownAction.cardId,
      x: ownAction.x,
      y: ownAction.y,
      delay_ticks: own.delayTicks,
      lane,
      band: depthBand(actor, ownAction),
      stratum: situation.stratum,
      threat: situation.threat,
      push: situation.push,
      response,
      mirror_class: mClass,
      mirror_card: atMirror.action.type === "PLAY_CARD" ? atMirror.action.cardId : "PASS",
      state_hash: engine.getStateHash(),
    };
    for (const family of families) {
      record.branches[family] = selected;
    }
  };
  const finish = (engine) => {
    finalSnapshot = fidelitySnapshot(mirrorState(engine.state));
  };
  return {
    decision,
    finish,
    record,
    snapshots,
    get finalSnapshot() {
      return finalSnapshot;
    },
  };
}

// The game's unique branch decisions, in decision order, with the families
// each serves.
export function uniqueBranches(branches) {
  const byIndex = new Map();
  for (const family of LANE_BRANCH_FAMILIES) {
    const selected = branches[family];
    if (!selected) {
      continue;
    }
    const entry = byIndex.get(selected.decision_index) ?? { ...selected, families: [] };
    entry.families.push(family);
    byIndex.set(selected.decision_index, entry);
  }
  return [...byIndex.values()].sort((left, right) => left.decision_index - right.decision_index);
}

// The opening hand and queue of `actor` in a production game with `seed`.
export function openingCardState(seed, actor) {
  const engine = createProductionEngine({ seed });
  return { hand: engine.getHand(actor), draw_pile: engine.getDeckQueue(actor) };
}

export { EDGER_V2_CARD_ACTIONS };
