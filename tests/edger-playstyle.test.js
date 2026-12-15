import assert from "node:assert/strict";
import test from "node:test";

import { EDGER_POLICY_MODEL } from "../src/ai/generated/edgerPolicyCurrent.js";
import { createEdgerV2BootstrapModel, validateEdgerV2PolicyModel } from "../src/ai/v2/policy.js";
import { getMatchPhase } from "../src/sim/config.js";
import { DEFAULT_DECK } from "../src/sim/cards.js";
import { createProductionArena, createProductionEngine } from "../src/sim/productionMatch.js";
import { createRng } from "../src/sim/random.js";
import { CARD_STATS } from "../src/sim/stats.js";
import {
  EDGER_V2_PLAYSTYLE_DIAGNOSTICS_SCHEMA,
  EDGER_V2_PLAYSTYLE_DIAGNOSTICS_SCHEMA_V1,
  EDGER_V2_PLAYSTYLE_DIAGNOSTICS_SCHEMA_V2,
  PLAYSTYLE_CHECKPOINT_TERMS,
  arenaTileCentres,
  bestSpellCast,
  createPlaystyleTracker,
  emptyPlaystyleStats,
  finishPlaystyle,
  playstyleAfterStep,
  playstyleBeforeStep,
} from "../scripts/edger-playstyle-core.mjs";
import {
  EDGER_REWARD_V2_COUNTERS,
  EDGER_REWARD_VERSIONS,
  counterCredit,
  potentialForActor,
} from "../scripts/edger-reward-core.mjs";
import { EDGER_V2_CADENCES, runEdgerV2CadenceMatch } from "../scripts/edger-v2-cadence-core.mjs";
import { summarizePlaystyleDiagnostics } from "../scripts/edger-v2-cadence-experiment.mjs";

const WINDOW = 100;

function randomModel(seed, { scale = 0.35, passBias = 0, spellBias = 0 } = {}) {
  const model = createEdgerV2BootstrapModel({ modelId: `playstyle-test-${seed}` });
  const rng = createRng(seed);
  const fill = (values) => {
    for (let index = 0; index < values.length; index += 1) {
      values[index] = (rng() * 2 - 1) * scale;
    }
  };
  for (const layer of Object.values(model.weights)) {
    if (Array.isArray(layer)) {
      fill(layer);
    } else {
      fill(layer.weights);
      fill(layer.bias);
    }
  }
  // A PASS bias makes the candidate wait, so it reaches the elixir cap.
  model.weights.card_head.bias[0] += passBias;
  // A spell bias makes it cast Arrows and Fireball (card indices 7 and 8).
  model.weights.card_head.bias[7] += spellBias;
  model.weights.card_head.bias[8] += spellBias;
  return validateEdgerV2PolicyModel(model);
}

function classify(threatCardId, cardId) {
  const counters = EDGER_REWARD_V2_COUNTERS[threatCardId];
  if (counters.strong.includes(cardId)) {
    return "strong";
  }
  return counters.partial.includes(cardId) ? "partial" : "other";
}

function affordable(context, cardIds) {
  return cardIds.some((cardId) => context.hand.includes(cardId) && context.elixir >= CARD_STATS[cardId].cost);
}

// An independent recount of the definitions in edger-playstyle-core.mjs: it
// replays the match's actions on a fresh engine for the state-dependent parts
// and classifies responses offline from the replay events.
function recount(match) {
  const candidate = match.candidate_actor;
  const opponent = candidate === "blue" ? "red" : "blue";
  const events = match.replay.events.filter((event) => event.type === "card_played");
  const isThreat = (event) => event.actor === opponent && EDGER_REWARD_V2_COUNTERS[event.card_id];
  const threats = events.filter(isThreat);
  const plays = events.filter((event) => event.actor === candidate);
  const giantTicks = new Set(plays.filter((event) => event.card_id === "giant").map((event) => event.tick));
  const threatTicks = new Set(threats.map((event) => event.tick));
  const actionsByTick = new Map();
  for (const action of match.replay.actions) {
    actionsByTick.set(action.tick, [...(actionsByTick.get(action.tick) ?? []), action]);
  }

  const engine = createProductionEngine({ seed: match.seed });
  const towerHpAtStart = new Map(engine.state.entities.filter((entity) => entity.entity_type === "tower")
    .map((entity) => [entity.id, { team: entity.team, hp: entity.hp }]));
  const capped = { normal: 0, double: 0, overtime: 0 };
  const giantContexts = [];
  const handAfter = new Map();
  const checkpoints = { "60s": null, "120s": null };
  const sides = { candidate, opponent };
  const v2 = recountV2Start();
  while (!engine.getMatchResult()) {
    const tick = engine.state.tick + 1;
    const hpBefore = new Map(engine.state.entities.map((entity) => [entity.id, entity.hp]));
    const eventsBefore = engine.state.replay.events.length;
    if (engine.state.elixir[candidate].elixir >= 10) {
      capped[getMatchPhase({ tick, isOvertime: engine.state.isOvertime })] += 1;
    }
    if (giantTicks.has(tick)) {
      giantContexts.push({
        hand: engine.getHand(opponent),
        nextInQueue: engine.getDeckQueue(opponent)[0] ?? null,
        elixir: engine.state.elixir[opponent].elixir,
      });
    }
    engine.step(actionsByTick.get(tick) ?? []);
    if (engine.shouldStartOvertime()) {
      engine.setOvertime(true);
    }
    if (threatTicks.has(tick)) {
      handAfter.set(tick, engine.getHand(candidate));
    }
    recountV2Step(v2, engine, sides, hpBefore, engine.state.replay.events.slice(eventsBefore));
    const label = { 1200: "60s", 2400: "120s" }[tick];
    if (label && !engine.getMatchResult()) {
      const parts = potentialForActor(engine, candidate, EDGER_REWARD_VERSIONS.V2);
      checkpoints[label] = Object.fromEntries(PLAYSTYLE_CHECKPOINT_TERMS.map((key) => [key, parts[key]]));
    }
  }
  assert.equal(engine.getStateHash(), match.final_state_hash, "the replay reproduces the match");
  // Every tower hp lost is a spell's or an attack's: the v3 accounting of
  // min(hp, damage) per hit, spells first within a step, misses none.
  for (const team of ["blue", "red"]) {
    const side = team === candidate ? "candidate" : "opponent";
    const other = side === "candidate" ? "opponent" : "candidate";
    const lost = [...towerHpAtStart].filter(([, tower]) => tower.team === team).reduce((total, [id, tower]) =>
      total + tower.hp - engine.state.entities.find((entity) => entity.id === id).hp, 0);
    const spells = v2.sides[other].casts.arrows.tower_damage + v2.sides[other].casts.fireball.tower_damage;
    assert.ok(Math.abs(lost - spells - v2.towerAttackDamage[team]) < 1e-9, `${team} tower hp is accounted for`);
  }

  const expected = emptyPlaystyleStats();
  expected.capped_ticks = capped;
  expected.wasted_elixir = 0 + capped.normal / 56 + capped.double / 28 + capped.overtime / 20;
  expected.checkpoints = checkpoints;
  const counts = expected.counter_responses;
  const add = (bucket, best) => {
    bucket.threats += 1;
    bucket[best] += 1;
  };
  for (const threat of threats) {
    if (threat.tick + WINDOW > match.tick) {
      counts.censored += 1;
      continue;
    }
    const classes = plays
      .filter((play) => play.tick > threat.tick && play.tick <= threat.tick + WINDOW)
      .map((play) => ({ tick: play.tick, kind: classify(threat.card_id, play.card_id) }));
    const best = ["strong", "partial", "other"].find((kind) => classes.some((item) => item.kind === kind)) ?? "none";
    add(counts, best);
    if (EDGER_REWARD_V2_COUNTERS[threat.card_id].strong.some((cardId) => handAfter.get(threat.tick).includes(cardId))) {
      add(counts.strong_counter_in_hand, best);
    }
    counts.by_threat_card[threat.card_id] ??= { threats: 0, strong: 0, partial: 0, other: 0, none: 0 };
    add(counts.by_threat_card[threat.card_id], best);
    const firstCounter = classes.find((item) => item.kind !== "other");
    if (firstCounter) {
      counts.counter_delay_ticks_sum += firstCounter.tick - threat.tick;
    }
  }
  const giant = expected.giant_plays;
  for (const context of giantContexts) {
    const strong = affordable(context, EDGER_REWARD_V2_COUNTERS.giant.strong);
    giant.plays += 1;
    giant.into_affordable_strong_answer += strong ? 1 : 0;
    giant.into_affordable_answer += strong || affordable(context, EDGER_REWARD_V2_COUNTERS.giant.partial) ? 1 : 0;
    giant.opponent_counter_credit_sum += counterCredit(context, "giant");
  }
  giant.tower_damage = v2.giantTowerDamage;
  recountV2Finish(v2, expected, match, sides);
  return expected;
}

// The v2 fields, recounted with brute force over every tile centre of the
// 18x32 board and offline response windows.
const CENTRES = Array.from({ length: 32 * 18 }, (_, index) => ({ x: (index % 18) + 0.5, y: Math.floor(index / 18) + 0.5 }));

function unitValue(entity, hp, spell) {
  const card = CARD_STATS[entity.cardId];
  return (card.cost / card.spawn_count) * Math.min(hp, spell.troop_damage) / entity.maxHp;
}

function bruteBestCast(entities, team, spell) {
  const troops = entities.filter((entity) => entity.team === team && entity.entity_type === "troop" && entity.hp > 0);
  let value = 0;
  let count = 0;
  for (const centre of CENTRES) {
    const hit = troops.filter((troop) =>
      (troop.x - centre.x) * (troop.x - centre.x) + (troop.y - centre.y) * (troop.y - centre.y) <= spell.radius_tiles * spell.radius_tiles);
    value = Math.max(value, hit.reduce((total, troop) => total + unitValue(troop, troop.hp, spell), 0));
    count = Math.max(count, hit.length);
  }
  return { value, troops: count };
}

function recountV2Start() {
  return {
    samples: 0,
    sides: { candidate: emptySide(), opponent: emptySide() },
    openings: { candidate: [], opponent: [] },
    plays: { candidate: [], opponent: [] },
    candidatePlays: [],
    giantTowerDamage: 0,
    towerAttackDamage: { blue: 0, red: 0 },
  };
}

function emptySide() {
  return emptyPlaystyleStats().sides.candidate;
}

function recountV2Step(v2, engine, sides, hpBefore, events) {
  const state = engine.state;
  const working = new Map(hpBefore);
  for (const event of events) {
    if (event.type === "card_played") {
      const side = event.actor === sides.candidate ? "candidate" : "opponent";
      v2.plays[side].push(event);
      if (side === "candidate") {
        v2.candidatePlays.push(event.actor === "blue"
          ? [event.tick, event.card_id, 18 - event.x, 32 - event.y]
          : [event.tick, event.card_id, event.x, event.y]);
      }
    } else if (event.type === "spell_impact") {
      const side = event.actor === sides.candidate ? "candidate" : "opponent";
      const spell = CARD_STATS[event.source_spell];
      const casts = v2.sides[side].casts[event.source_spell];
      casts.casts += 1;
      let value = 0;
      let destroyed = 0;
      for (const id of event.impacted_entity_ids) {
        const entity = state.entities.find((item) => item.id === id);
        const hp = working.has(id) ? working.get(id) : entity.maxHp;
        if (hp <= 0) {
          continue;
        }
        const damage = entity.entity_type === "tower" ? spell.tower_damage : spell.troop_damage;
        if (entity.entity_type === "tower") {
          casts.tower_damage += Math.min(hp, damage);
          destroyed += hp <= damage ? 1 : 0;
        } else {
          casts.troops_hit += 1;
          casts.troops_killed += hp <= damage ? 1 : 0;
          casts.troop_value += unitValue(entity, hp, spell);
          value += unitValue(entity, hp, spell);
        }
        working.set(id, Math.max(0, hp - damage));
      }
      casts.good_casts += value >= spell.cost ? 1 : 0;
      casts.lethal_casts += destroyed > 0 ? 1 : 0;
    }
  }
  // Combat follows the step's spell impacts; a tower hit loses min(hp, damage).
  for (const attack of state.recent_combat_events) {
    const target = state.entities.find((entity) => entity.id === attack.target_id);
    if (target.entity_type !== "tower") {
      continue;
    }
    const hp = working.get(attack.target_id);
    const damage = Math.min(hp, attack.damage);
    working.set(attack.target_id, hp - damage);
    v2.towerAttackDamage[target.team] += damage;
    if (attack.attacker_card_id === "giant" && attack.attacker_team === sides.candidate) {
      v2.giantTowerDamage += damage;
    }
  }
  if (engine.getMatchResult() || state.tick % 20 !== 0) {
    return;
  }
  v2.samples += 1;
  const best = {};
  for (const side of ["candidate", "opponent"]) {
    best[side] = {
      arrows: bruteBestCast(state.entities, sides[side], CARD_STATS.arrows),
      fireball: bruteBestCast(state.entities, sides[side], CARD_STATS.fireball),
    };
  }
  for (const side of ["candidate", "opponent"]) {
    const other = side === "candidate" ? "opponent" : "candidate";
    const counts = v2.sides[side];
    const hand = engine.getHand(sides[side]);
    const elixir = state.elixir[sides[side]].elixir;
    for (const cardId of hand) {
      counts.hand_samples[cardId] += 1;
    }
    for (const spellId of ["arrows", "fireball"]) {
      counts.exposure[spellId].value_sum += best[side][spellId].value;
      counts.exposure[spellId].max_troops_sum += best[side][spellId].troops;
      counts.exposure[spellId].profitable_samples += best[side][spellId].value >= CARD_STATS[spellId].cost ? 1 : 0;
      if (hand.includes(spellId) && elixir >= CARD_STATS[spellId].cost) {
        const lethal = state.entities.some((entity) => entity.team === sides[other] && entity.entity_type === "tower" &&
          entity.hp > 0 && entity.hp <= CARD_STATS[spellId].tower_damage);
        if (lethal || best[other][spellId].value >= CARD_STATS[spellId].cost) {
          v2.openings[side].push({ card: spellId, tick: state.tick, lethal });
        }
      }
    }
    if (hand.includes("giant") && elixir >= CARD_STATS.giant.cost &&
        !affordable({ hand: engine.getHand(sides[other]), elixir: state.elixir[sides[other]].elixir }, EDGER_REWARD_V2_COUNTERS.giant.strong)) {
      v2.openings[side].push({ card: "giant", tick: state.tick, lethal: false });
    }
  }
}

function recountV2Finish(v2, expected, match, sides) {
  expected.samples = v2.samples;
  expected.plays = v2.candidatePlays;
  for (const side of ["candidate", "opponent"]) {
    const counts = v2.sides[side];
    for (const opening of v2.openings[side]) {
      const target = counts.opportunities[opening.card];
      if (opening.tick + WINDOW > match.tick) {
        target.censored += 1;
        continue;
      }
      const taken = v2.plays[side].some((play) =>
        play.card_id === opening.card && play.tick > opening.tick && play.tick <= opening.tick + WINDOW);
      target.opportunities += 1;
      target.taken += taken ? 1 : 0;
      if (opening.lethal) {
        target.lethal += 1;
        target.lethal_taken += taken ? 1 : 0;
      }
    }
    expected.sides[side] = counts;
  }
}

test("match playstyle diagnostics equal an independent recount from the replay", () => {
  const coverage = {
    strong: 0, partial: 0, other: 0, none: 0, censored: 0, giant: 0, affordable: 0, unaffordable: 0, capped: 0, at60: 0, at120: 0,
    candidate_casts: 0, candidate_profitable: 0, candidate_taken: 0, candidate_missed: 0,
    opponent_casts: 0, opponent_profitable: 0, opponent_taken: 0, opponent_missed: 0,
    tower_damage: 0, plays: 0, kills: 0, good_casts: 0, casts_below_cost: 0, lethal_casts: 0, giant_tower_damage: 0,
  };
  const games = [
    [20261111, "blue", "edger_heuristic", 31],
    [20261112, "red", "aggressive", 32],
    [20261113, "blue", "defender", 33],
    [20261114, "red", "random", 34, 4],
    // Live c3 stacks troops the heuristic spells, so spells kill troops.
    [20261115, "red", "edger_heuristic", "live"],
    // A spell-biased candidate; the heuristic's spell finishes a tower (v3).
    [20261125, "blue", "edger_heuristic", 44, 0, 3],
  ];
  for (const [seed, candidateActor, opponentBotId, modelSeed, passBias = 0, spellBias = 0] of games) {
    const live = modelSeed === "live";
    const match = runEdgerV2CadenceMatch({
      seed,
      candidateActor,
      model: live ? EDGER_POLICY_MODEL : randomModel(modelSeed, { passBias, spellBias }),
      cadence: EDGER_V2_CADENCES.LEARNED,
      opponentBotId,
      mode: live ? "deterministic" : "sample",
      returnReplay: true,
    });
    const stats = match.stats.playstyle_diagnostics;
    assert.deepEqual(stats, recount(match), `seed ${seed}`);
    assert.equal(
      stats.capped_ticks.normal + stats.capped_ticks.double + stats.capped_ticks.overtime,
      match.stats.full_elixir_ticks,
      "capped ticks are the full-elixir ticks",
    );
    for (const kind of ["strong", "partial", "other", "none", "censored"]) {
      coverage[kind] += stats.counter_responses[kind];
    }
    coverage.giant += stats.giant_plays.plays;
    coverage.giant_tower_damage += stats.giant_plays.tower_damage;
    coverage.affordable += stats.giant_plays.into_affordable_strong_answer;
    coverage.unaffordable += stats.giant_plays.plays - stats.giant_plays.into_affordable_answer;
    coverage.capped += match.stats.full_elixir_ticks;
    coverage.at60 += stats.checkpoints["60s"] ? 1 : 0;
    coverage.at120 += stats.checkpoints["120s"] ? 1 : 0;
    for (const side of ["candidate", "opponent"]) {
      const sideStats = stats.sides[side];
      for (const spellId of ["arrows", "fireball"]) {
        coverage[`${side}_casts`] += sideStats.casts[spellId].casts;
        coverage.kills += sideStats.casts[spellId].troops_killed;
        coverage.good_casts += sideStats.casts[spellId].good_casts;
        coverage.casts_below_cost += sideStats.casts[spellId].casts - sideStats.casts[spellId].good_casts;
        coverage.lethal_casts += sideStats.casts[spellId].lethal_casts;
        coverage[`${side}_profitable`] += sideStats.exposure[spellId].profitable_samples;
      }
      for (const cardId of ["arrows", "fireball", "giant"]) {
        const counts = sideStats.opportunities[cardId];
        coverage[`${side}_taken`] += counts.taken;
        coverage[`${side}_missed`] += counts.opportunities - counts.taken;
      }
      coverage.tower_damage += sideStats.casts.arrows.tower_damage + sideStats.casts.fireball.tower_damage;
    }
    coverage.plays += stats.plays.length;
  }
  for (const [key, value] of Object.entries(coverage)) {
    assert.ok(value > 0, `fixture must cover ${key}`);
  }
});

// A scripted stand-in for the engine: only the fields the tracker reads.
function scriptedEngine() {
  const state = {
    tick: 0,
    isOvertime: false,
    elixir: { blue: { elixir: 5, max: 10 }, red: { elixir: 5, max: 10 } },
    replay: { events: [] },
    entities: [],
    arena: createProductionArena(),
  };
  const engine = {
    state,
    hands: { blue: ["knight", "archers", "arrows", "fireball"], red: ["goblins", "knight", "arrows", "fireball"] },
    queues: { blue: ["giant"], red: ["mini_pekka"] },
    result: null,
    getHand: (actor) => [...engine.hands[actor]],
    getDeckQueue: (actor) => [...engine.queues[actor]],
    getMatchResult: () => engine.result,
  };
  return engine;
}

function runScript(engine, tracker, ticks, script) {
  for (const tick of ticks) {
    const entries = script[tick] ?? [];
    const actions = entries
      .filter((entry) => entry.actor)
      .map((entry) => ({ tick, type: "PLAY_CARD", actor: entry.actor, cardId: entry.card, x: 0, y: 0 }));
    engine.state.tick = tick - 1;
    for (const entry of entries.filter((item) => item.before)) {
      entry.before(engine);
    }
    playstyleBeforeStep(tracker, engine, actions);
    engine.state.tick = tick;
    for (const action of actions) {
      engine.state.replay.events.push({ type: "card_played", tick, actor: action.actor, card_id: action.cardId });
    }
    engine.state.replay.events.push({ type: "effect_scheduled", tick });
    playstyleAfterStep(tracker, engine);
  }
}

test("the tracker applies the response window, censoring and Giant answers exactly", () => {
  const engine = scriptedEngine();
  const tracker = createPlaystyleTracker("blue");
  const range = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => from + index);
  const capAt = (value) => ({ before: (target) => { target.state.elixir.blue.elixir = value; } });
  const blueHand = (...hand) => ({ before: (target) => { target.hands.blue = hand; } });
  runScript(engine, tracker, range(1, 999), {
    // Blue sits at the cap for ticks 2 and 3 (normal time).
    2: [capAt(10)],
    4: [capAt(9)],
    // Red's Giant, with Mini PEKKA (strong) in blue's hand: blue's Knight at
    // the same tick is not a response; a later Knight (partial) sets the
    // delay, and a later Mini PEKKA upgrades the response to strong.
    10: [blueHand("mini_pekka", "knight", "archers", "fireball"), { actor: "red", card: "giant" }, { actor: "blue", card: "knight" }],
    50: [{ actor: "blue", card: "knight" }],
    80: [{ actor: "blue", card: "mini_pekka" }],
    // Red's Archers, with Arrows (strong) in blue's hand, get no response
    // within 100 ticks: blue's Arrows at 221 are one tick late.
    120: [blueHand("mini_pekka", "knight", "arrows", "fireball"), { actor: "red", card: "archers" }],
    221: [{ actor: "blue", card: "arrows" }],
    // Red's Goblins, with no strong counter in blue's hand: Fireball at
    // exactly 100 ticks counts, as "other".
    300: [blueHand("mini_pekka", "knight", "archers", "fireball"), { actor: "red", card: "goblins" }],
    400: [{ actor: "blue", card: "fireball" }],
    // Spells are not threats.
    450: [{ actor: "red", card: "arrows" }],
    // Blue's Giants: red has Goblins (strong) but 1 elixir; then 3 elixir with
    // Knight only (partial); then Goblins and 2 elixir (affordable strong).
    500: [
      { before: (target) => { target.state.elixir.red.elixir = 1; } },
      { actor: "blue", card: "giant" },
    ],
    600: [
      { before: (target) => { target.state.elixir.red.elixir = 3; target.hands.red = ["knight", "archers", "arrows", "fireball"]; } },
      { actor: "blue", card: "giant" },
    ],
    700: [
      { before: (target) => { target.state.elixir.red.elixir = 2; target.hands.red = ["goblins", "knight", "arrows", "fireball"]; } },
      { actor: "blue", card: "giant" },
    ],
  });
  // Double elixir (tick >= 2400, past the checkpoints), then overtime, where
  // red's Knight one tick before the end is censored.
  runScript(engine, tracker, [2501, 2502], { 2501: [capAt(10)] });
  engine.state.isOvertime = true;
  runScript(engine, tracker, [3801, 3802, 3803], { 3802: [{ actor: "red", card: "knight" }] });
  engine.result = { tick: 3803 };
  const stats = finishPlaystyle(tracker);

  assert.deepEqual(stats.capped_ticks, { normal: 2, double: 2, overtime: 3 });
  assert.equal(stats.wasted_elixir, 2 / 56 + 2 / 28 + 3 / 20);
  const counts = stats.counter_responses;
  assert.deepEqual(
    [counts.threats, counts.strong, counts.partial, counts.other, counts.none, counts.censored],
    [3, 1, 0, 1, 1, 1],
  );
  assert.equal(counts.counter_delay_ticks_sum, 40, "delay to the first counter, the Knight");
  assert.deepEqual(counts.strong_counter_in_hand, { threats: 2, strong: 1, partial: 0, other: 0, none: 1 },
    "the Giant and the Archers, not the Goblins");
  assert.deepEqual(Object.keys(counts.by_threat_card), ["archers", "giant", "goblins"]);
  assert.deepEqual(counts.by_threat_card.giant, { threats: 1, strong: 1, partial: 0, other: 0, none: 0 });
  assert.deepEqual(stats.giant_plays, {
    plays: 3,
    into_affordable_strong_answer: 1,
    into_affordable_answer: 2,
    opponent_counter_credit_sum: 0.5 + 0.5 + 1,
    tower_damage: 0,
  });
  assert.deepEqual(stats.checkpoints, { "60s": null, "120s": null });
});

test("the tracker refuses a Giant play it did not see decided", () => {
  const engine = scriptedEngine();
  const tracker = createPlaystyleTracker("blue");
  playstyleBeforeStep(tracker, engine, []);
  engine.state.tick = 1;
  engine.state.replay.events.push({ type: "card_played", tick: 1, actor: "blue", card_id: "giant" });
  assert.throws(() => playstyleAfterStep(tracker, engine), /missed the decision state/);
});

test("pooled playstyle diagnostics count every threat and Giant play once", () => {
  const game = (tick, overrides) => {
    const stats = emptyPlaystyleStats();
    Object.assign(stats, overrides);
    return { tick, stats: { playstyle_diagnostics: stats } };
  };
  const parts = (material) => ({ v1: 0.1, phase_factor: 1, material, threat: 1, readiness: -1, support: 0, position: material + 1, total: 0 });
  const results = [
    game(1200, {
      wasted_elixir: 3,
      counter_responses: {
        threats: 4, strong: 1, partial: 1, other: 1, none: 1, censored: 2, counter_delay_ticks_sum: 60,
        strong_counter_in_hand: { threats: 2, strong: 1, partial: 0, other: 1, none: 0 },
        by_threat_card: { giant: { threats: 4, strong: 1, partial: 1, other: 1, none: 1 } },
      },
      giant_plays: {
        plays: 2, into_affordable_strong_answer: 1, into_affordable_answer: 2, opponent_counter_credit_sum: 1.5, tower_damage: 300,
      },
      checkpoints: { "60s": null, "120s": null },
    }),
    game(3600, {
      wasted_elixir: 1,
      counter_responses: {
        threats: 2, strong: 2, partial: 0, other: 0, none: 0, censored: 0, counter_delay_ticks_sum: 30,
        strong_counter_in_hand: { threats: 0, strong: 0, partial: 0, other: 0, none: 0 },
        by_threat_card: { knight: { threats: 2, strong: 2, partial: 0, other: 0, none: 0 } },
      },
      checkpoints: { "60s": parts(2), "120s": parts(4) },
    }),
  ];
  const summary = summarizePlaystyleDiagnostics(results);
  assert.equal(summary.schema_version, EDGER_V2_PLAYSTYLE_DIAGNOSTICS_SCHEMA);
  assert.equal(summary.games, 2);
  assert.deepEqual(summary.wasted_elixir, { per_game: { mean: 2, p05: 1, p50: 1, p95: 1 }, per_minute: 4 / 4 });
  const responses = summary.counter_responses;
  assert.equal(responses.window_ticks, WINDOW);
  assert.equal(responses.threats, 6);
  assert.deepEqual(responses.shares, { strong: 3 / 6, partial: 1 / 6, other: 1 / 6, none: 1 / 6 });
  assert.equal(responses.censored, 2);
  assert.equal(responses.counter_response_delay_ticks_mean, 90 / 4);
  assert.deepEqual(responses.given_strong_counter_in_hand, { threats: 2, shares: { strong: 0.5, partial: 0, other: 0.5, none: 0 } });
  assert.deepEqual(Object.keys(responses.by_threat_card), ["giant", "knight"]);
  assert.deepEqual(summary.giant_plays, {
    plays: 2,
    plays_per_game: 1,
    into_affordable_strong_answer_fraction: 0.5,
    into_affordable_answer_fraction: 1,
    opponent_counter_credit_mean: 0.75,
    tower_damage: 300,
    tower_damage_per_play: 150,
  });
  assert.equal(summary.checkpoints["60s"].games, 1);
  assert.deepEqual(summary.checkpoints["120s"].terms.material, { mean: 4, p05: 4, p50: 4, p95: 4 });
  assert.equal(summary.checkpoints["60s"].terms.readiness.mean, -1, "R is reported though its weight is 0");

  const empty = summarizePlaystyleDiagnostics([game(100, {})]);
  assert.deepEqual(empty.counter_responses.shares, { strong: null, partial: null, other: null, none: null });
  assert.equal(empty.counter_responses.counter_response_delay_ticks_mean, null);
  assert.equal(empty.giant_plays.into_affordable_strong_answer_fraction, null);
  assert.equal(empty.giant_plays.tower_damage_per_play, null);
  assert.equal(empty.checkpoints["60s"].terms, null);
  assert.throws(() => summarizePlaystyleDiagnostics([{ tick: 1, stats: {} }]), /no playstyle diagnostics/);
});

test("the best spell cast covers every tile centre with the engine's radius rule", () => {
  const centres = arenaTileCentres(createProductionArena());
  assert.equal(centres.length, 18 * 32);
  assert.deepEqual([centres[0], centres.at(-1)], [{ x: 0.5, y: 0.5 }, { x: 17.5, y: 31.5 }]);
  const troop = (id, cardId, x, y, hp = CARD_STATS[cardId].hp) =>
    ({ id, cardId, team: "red", entity_type: "troop", x, y, hp, maxHp: CARD_STATS[cardId].hp });
  // Two Archers 7 tiles apart: one Arrows (radius 3.5) reaches both from the
  // midpoint tile centre, exactly on the radius; one Fireball cannot.
  const archers = [troop("a", "archers", 2, 5.5), troop("b", "archers", 9, 5.5)];
  assert.deepEqual(bestSpellCast(archers, CARD_STATS.arrows, centres), { value: 3, troops: 2, tile: { x: 5.5, y: 5.5 } });
  // The first tile row by row within 2.5 of the Archer at (2, 5.5).
  assert.deepEqual(bestSpellCast(archers, CARD_STATS.fireball, centres), { value: 1.5, troops: 1, tile: { x: 0.5, y: 3.5 } });
  // A Giant is worth the share of its hp a spell removes; the most valuable
  // cast and the cast reaching most troops are separate maxima.
  const mixed = [
    troop("g", "giant", 2.5, 20.5),
    troop("m", "musketeer", 14.5, 20.5),
    troop("p", "goblins", 10.5, 28.5),
    troop("q", "goblins", 11.5, 28.5),
    troop("r", "goblins", 10.5, 29.5),
  ];
  const fireball = bestSpellCast(mixed, CARD_STATS.fireball, centres);
  assert.equal(fireball.value, 4 * 688 / 721, "the lone Musketeer, not the Goblins (1.5) or the Giant");
  assert.equal(fireball.troops, 3);
  // The first row within 2.5 of the Musketeer at (14.5, 20.5) is y = 18.5
  // (dy = 2, so |dx| <= 1.5), and its first such tile is x = 13.5.
  assert.deepEqual(fireball.tile, { x: 13.5, y: 18.5 });
  assert.deepEqual(bestSpellCast([], CARD_STATS.arrows, centres), { value: 0, troops: 0, tile: null });
});

test("the tracker applies opportunity windows, spell impact hp and canonical plays exactly", () => {
  const engine = scriptedEngine();
  const tracker = createPlaystyleTracker("blue");
  const red = (id, cardId, x, y, hp = CARD_STATS[cardId].hp) =>
    ({ id, cardId, team: "red", entity_type: "troop", x, y, hp, maxHp: CARD_STATS[cardId].hp });
  const tower = { id: "red_tower", team: "red", entity_type: "tower", x: 9, y: 3.5, hp: 500, maxHp: 3052 };
  const corpse = { ...red("corpse", "knight", 9.5, 12.5), hp: 0 };
  engine.state.entities.push(
    red("g1", "goblins", 9.5, 10.5),
    red("g2", "goblins", 9.5, 11.5, 100),
    red("a1", "archers", 10.5, 10.5),
    red("a2", "archers", 10.5, 11.5),
    corpse,
    tower,
  );
  engine.hands.blue = ["arrows", "knight", "archers", "mini_pekka"];
  const withArrows = ["arrows", "knight", "archers", "mini_pekka"];
  const without = ["knight", "archers", "mini_pekka", "fireball"];
  const plays = { 130: { x: 9.5, y: 10.5 }, 250: { x: 3.5, y: 4.5 } };
  const musketeer = red("m", "musketeer", 12.5, 12.5);
  for (let tick = 1; tick <= 320; tick += 1) {
    engine.state.tick = tick - 1;
    if (tick === 130 || tick === 250) {
      engine.hands.blue = without;
    }
    if (tick === 130) {
      engine.state.elixir.blue.elixir = 3;
    }
    if (tick === 200 || tick === 300) {
      engine.hands.blue = withArrows;
      engine.state.elixir.blue.elixir = 5;
      tower.hp = 90;
    }
    const play = plays[tick];
    const actions = play ? [{ tick, type: "PLAY_CARD", actor: "blue", cardId: "arrows", ...play }] : [];
    playstyleBeforeStep(tracker, engine, actions);
    engine.state.tick = tick;
    if (play) {
      engine.state.replay.events.push({ type: "card_played", tick, actor: "blue", card_id: "arrows", ...play });
    }
    if (tick === 150) {
      // Arrows, then Fireball, land in the same step; the Musketeer spawned
      // earlier in the step, so it is not in the hp snapshot.
      engine.state.entities.push(musketeer);
      engine.state.replay.events.push(
        { type: "spell_impact", tick, actor: "blue", source_spell: "arrows", impacted_entity_ids: ["g1", "g2", "a1", "a2", "corpse", "m", "red_tower"] },
        { type: "spell_impact", tick, actor: "blue", source_spell: "fireball", impacted_entity_ids: ["a1", "red_tower"] },
      );
      for (const id of ["g1", "g2", "a1", "a2"]) {
        engine.state.entities.find((entity) => entity.id === id).hp = 0;
      }
      musketeer.hp = 721 - 366;
      tower.hp = 500 - 93 - 207;
    }
    if (tick === 310) {
      // A Fireball (its play is not in this script) finishes the 90-hp tower.
      engine.state.replay.events.push(
        { type: "spell_impact", tick, actor: "blue", source_spell: "fireball", impacted_entity_ids: ["red_tower"] },
      );
      tower.hp = 0;
    }
    if (tick === 320) {
      engine.result = { tick };
    }
    playstyleAfterStep(tracker, engine);
  }
  const stats = finishPlaystyle(tracker);

  assert.equal(stats.samples, 15, "ticks 20 to 300; none at the final tick");
  assert.deepEqual(stats.plays, [[130, "arrows", 8.5, 21.5], [250, "arrows", 14.5, 27.5]]);
  const blue = stats.sides.candidate;
  // Windows at 40-120 are taken by the Arrows at 130; the window at 20 closed
  // at tick 120. The lethal windows at 200-240 are taken at 250; the window
  // at 300 is still open at the end.
  assert.deepEqual(blue.opportunities.arrows, { opportunities: 9, taken: 8, censored: 1, lethal: 3, lethal_taken: 3 });
  // From 250 blue holds an affordable Fireball against the 90-hp tower: the
  // lethal windows at 260 and 280 are still open at the end.
  assert.deepEqual(blue.opportunities.fireball, { opportunities: 0, taken: 0, censored: 2, lethal: 0, lethal_taken: 0 });
  assert.equal(blue.hand_samples.arrows, 10);
  assert.equal(blue.hand_samples.fireball, 5);
  assert.deepEqual(blue.casts.arrows, {
    casts: 1,
    troops_hit: 5,
    troops_killed: 4,
    troop_value: 0.5 + 0.5 * 100 / 202 + 1.5 + 1.5 + 4 * 366 / 721,
    tower_damage: 93,
    good_casts: 1,
    lethal_casts: 0,
  });
  // The tick-150 Fireball leaves the tower at 200 hp; the tick-310 one
  // destroys it (min(90, 207) = its hp), so one lethal cast.
  assert.deepEqual(blue.casts.fireball,
    { casts: 2, troops_hit: 0, troops_killed: 0, troop_value: 0, tower_damage: 207 + 90, good_casts: 0, lethal_casts: 1 });
  assert.deepEqual(blue.exposure.arrows, { value_sum: 0, max_troops_sum: 0, profitable_samples: 0 });
  const redExposure = stats.sides.opponent.exposure;
  let valueSum = 0;
  for (let sample = 0; sample < 7; sample += 1) {
    valueSum += 0.5 + 0.5 * 100 / 202 + 1.5 + 1.5;
  }
  for (let sample = 0; sample < 8; sample += 1) {
    valueSum += 4 * 355 / 721;
  }
  assert.deepEqual(redExposure.arrows, { value_sum: valueSum, max_troops_sum: 7 * 4 + 8, profitable_samples: 7 });
  assert.equal(redExposure.fireball.profitable_samples, 0, "the damaged Goblin keeps the cluster under 4 elixir");
  assert.deepEqual(stats.sides.opponent.opportunities.arrows.opportunities, 0, "blue has no troops or towers here");
});

test("the tracker counts the candidate's Giant tower damage after the step's spells, capped at the tower's hp", () => {
  const engine = scriptedEngine();
  const tracker = createPlaystyleTracker("blue");
  const redTower = { id: "red_tower", cardId: "tower", team: "red", entity_type: "tower", x: 9, y: 3.5, hp: 250, maxHp: 3052 };
  const blueTower = { id: "blue_tower", cardId: "tower", team: "blue", entity_type: "tower", x: 9, y: 28.5, hp: 400, maxHp: 3052 };
  engine.state.entities.push(redTower, blueTower);
  const attack = (attacker, team, target, damage) => ({
    attacker_id: `${team}_${attacker}`, attacker_card_id: attacker, attacker_team: team,
    target_id: target, target_card_id: target.endsWith("tower") ? "tower" : "archers", damage,
  });
  const steps = {
    // The Fireball lands first (250 -> 43), then the Knight (-> 23), then the
    // Giant's 120 removes the last 23. Red's Giant and a troop target count
    // for nothing.
    1: {
      events: [{ type: "spell_impact", tick: 1, actor: "blue", source_spell: "fireball", impacted_entity_ids: ["red_tower"] }],
      combat: [
        attack("knight", "blue", "red_tower", 20),
        attack("giant", "blue", "red_tower", 120),
        attack("giant", "red", "blue_tower", 120),
        attack("giant", "blue", "red_archers", 120),
      ],
      after: () => {
        redTower.hp = 0;
        blueTower.hp = 280;
      },
    },
    // A destroyed tower takes no more damage from spells or attacks.
    2: {
      events: [{ type: "spell_impact", tick: 2, actor: "blue", source_spell: "arrows", impacted_entity_ids: ["red_tower"] }],
      combat: [attack("giant", "blue", "red_tower", 120)],
      after: () => {},
    },
  };
  for (const [tick, step] of Object.entries(steps).map(([key, value]) => [Number(key), value])) {
    engine.state.tick = tick - 1;
    playstyleBeforeStep(tracker, engine, []);
    engine.state.tick = tick;
    engine.state.replay.events.push(...step.events);
    engine.state.recent_combat_events = step.combat.map((item) => ({ ...item, tick }));
    step.after();
    playstyleAfterStep(tracker, engine);
  }
  const stats = finishPlaystyle(tracker);
  assert.equal(stats.giant_plays.tower_damage, 23);
  assert.deepEqual([stats.sides.candidate.casts.fireball.tower_damage, stats.sides.candidate.casts.fireball.lethal_casts], [207, 0]);
  assert.deepEqual([stats.sides.candidate.casts.arrows.casts, stats.sides.candidate.casts.arrows.lethal_casts], [1, 0]);

  engine.state.tick = 2;
  playstyleBeforeStep(tracker, engine, []);
  engine.state.tick = 3;
  engine.state.recent_combat_events = [{ ...attack("giant", "blue", "ghost_tower", 120), tick: 3 }];
  assert.throws(() => playstyleAfterStep(tracker, engine), /attack on tower ghost_tower it did not track/);
});

test("pooled v3 playstyle diagnostics summarize sides and diversity, and refuse a mixture of versions", () => {
  const game = (tick, samples, plays, fill) => {
    const stats = emptyPlaystyleStats();
    stats.samples = samples;
    stats.plays = plays;
    fill(stats.sides);
    return { tick, stats: { playstyle_diagnostics: stats } };
  };
  const results = [
    game(1200, 60, [[5, "knight", 3.5, 4.5], [40, "archers", 14.5, 4.5], [90, "arrows", 9.5, 20.5], [120, "knight", 3.5, 4.5]], (sides) => {
      sides.candidate.hand_samples.giant = 60;
      sides.candidate.exposure.arrows = { value_sum: 120, max_troops_sum: 90, profitable_samples: 30 };
      sides.candidate.opportunities.arrows = { opportunities: 4, taken: 1, censored: 1, lethal: 2, lethal_taken: 1 };
      sides.opponent.casts.fireball = {
        casts: 2, troops_hit: 5, troops_killed: 2, troop_value: 7, tower_damage: 100, good_casts: 1, lethal_casts: 1,
      };
    }),
    game(1800, 90, [[5, "knight", 3.5, 4.5], [50, "goblins", 3.5, 6.5], [70, "archers", 4.5, 4.5]], (sides) => {
      sides.candidate.hand_samples.giant = 90;
      sides.candidate.exposure.arrows = { value_sum: 30, max_troops_sum: 60, profitable_samples: 0 };
      sides.candidate.opportunities.giant = { opportunities: 3, taken: 0, censored: 0 };
      sides.opponent.casts.fireball = {
        casts: 1, troops_hit: 1, troops_killed: 1, troop_value: 2, tower_damage: 0, good_casts: 0, lethal_casts: 0,
      };
    }),
  ];
  results[0].stats.playstyle_diagnostics.giant_plays.plays = 2;
  results[0].stats.playstyle_diagnostics.giant_plays.tower_damage = 600;
  results[1].stats.playstyle_diagnostics.giant_plays.plays = 1;
  const summary = summarizePlaystyleDiagnostics(results);
  assert.equal(summary.schema_version, EDGER_V2_PLAYSTYLE_DIAGNOSTICS_SCHEMA);
  assert.equal(summary.samples, 150);
  const candidate = summary.sides.candidate;
  assert.equal(candidate.hand_share.giant, 1);
  assert.equal(candidate.hand_share.knight, 0);
  assert.deepEqual(candidate.exposure.arrows, {
    mean_best_value: 1,
    mean_max_troops: 1,
    profitable_share: 0.2,
    profitable_share_per_game: { mean: 0.25, p05: 0, p50: 0, p95: 0 },
  });
  assert.deepEqual(candidate.opportunities.arrows,
    { opportunities: 4, share_of_samples: 4 / 150, taken_share: 0.25, censored: 1, lethal: 2, lethal_taken_share: 0.5 });
  assert.deepEqual(candidate.opportunities.giant, { opportunities: 3, share_of_samples: 0.02, taken_share: 0, censored: 0 });
  assert.equal(candidate.opportunities.fireball.taken_share, null);
  assert.deepEqual(summary.sides.opponent.casts.fireball, {
    casts: 3,
    casts_per_game: 1.5,
    troops_hit_per_cast: 2,
    troops_killed_per_cast: 1,
    troop_value_per_cast: 3,
    tower_damage_per_cast: 100 / 3,
    good_casts: 1,
    good_casts_per_game: 0.5,
    lethal_casts: 1,
    lethal_casts_per_game: 0.5,
  });
  assert.equal(candidate.casts.arrows.troop_value_per_cast, null);
  assert.deepEqual([candidate.casts.arrows.good_casts, candidate.casts.arrows.lethal_casts_per_game], [0, 0]);
  assert.deepEqual([summary.giant_plays.plays, summary.giant_plays.tower_damage, summary.giant_plays.tower_damage_per_play],
    [3, 600, 200]);
  const diversity = summary.diversity;
  assert.deepEqual(diversity.first_play, { distinct: 1, modal: "knight@3.5,4.5", modal_share: 1 });
  assert.deepEqual(diversity.first_three_cards, { distinct: 2, modal: "knight>archers>arrows", modal_share: 0.5 });
  assert.equal(diversity.first_three_plays.distinct, 2);
  assert.deepEqual(diversity.placements.knight, { plays: 3, distinct_tiles: 1, entropy_bits: 0, modal_tile_share: 1 });
  assert.deepEqual(diversity.placements.archers, { plays: 2, distinct_tiles: 2, entropy_bits: 1, modal_tile_share: 0.5 });
  assert.deepEqual(diversity.placements.giant, { plays: 0, distinct_tiles: 0, entropy_bits: null, modal_tile_share: null });
  // Troop plays only: game one 2 of 3 west (the Archers at 14.5 are east),
  // game two 3 of 3.
  assert.equal(diversity.troop_lanes.west_share, 5 / 6);
  assert.equal(diversity.troop_lanes.first_troop_play_west_share, 1);
  assert.deepEqual(diversity.troop_lanes.west_share_per_game, { mean: (2 / 3 + 1) / 2, p05: 2 / 3, p50: 2 / 3, p95: 2 / 3 });

  const v1 = (result) => {
    const stats = { ...result.stats.playstyle_diagnostics };
    for (const key of ["schema_version", "samples", "sides", "plays"]) {
      delete stats[key];
    }
    return { ...result, stats: { playstyle_diagnostics: stats } };
  };
  assert.throws(() => summarizePlaystyleDiagnostics([results[0], v1(results[1])]),
    /mix playstyle diagnostics edger_v2_playstyle_diagnostics_v3 and edger_v2_playstyle_diagnostics_v1/);
  // v2 results (before December 15, 2026) keep their summary: no v3 field.
  const v2 = (result) => {
    const stats = structuredClone(result.stats.playstyle_diagnostics);
    stats.schema_version = EDGER_V2_PLAYSTYLE_DIAGNOSTICS_SCHEMA_V2;
    delete stats.giant_plays.tower_damage;
    for (const side of Object.values(stats.sides)) {
      for (const casts of Object.values(side.casts)) {
        delete casts.good_casts;
        delete casts.lethal_casts;
      }
    }
    return { ...result, stats: { playstyle_diagnostics: stats } };
  };
  assert.throws(() => summarizePlaystyleDiagnostics([results[0], v2(results[1])]), /mix playstyle diagnostics/);
  const older = summarizePlaystyleDiagnostics(results.map(v2));
  assert.equal(older.schema_version, EDGER_V2_PLAYSTYLE_DIAGNOSTICS_SCHEMA_V2);
  const withoutV3 = (value) => JSON.parse(JSON.stringify(value, (key, item) =>
    (["good_casts", "good_casts_per_game", "lethal_casts", "lethal_casts_per_game", "tower_damage", "tower_damage_per_play"]
      .includes(key) ? undefined : item)));
  assert.deepEqual(older.sides, withoutV3(summary.sides));
  assert.deepEqual(older.giant_plays, withoutV3(summary.giant_plays));
  assert.equal("good_casts" in older.sides.opponent.casts.fireball, false);
  const legacy = summarizePlaystyleDiagnostics(results.map(v1));
  assert.equal(legacy.schema_version, EDGER_V2_PLAYSTYLE_DIAGNOSTICS_SCHEMA_V1);
  assert.deepEqual([legacy.samples, legacy.sides, legacy.diversity], [null, null, null]);
  assert.equal(legacy.counter_responses.threats, summary.counter_responses.threats);
  assert.deepEqual(DEFAULT_DECK.filter((cardId) => !(cardId in candidate.hand_share)), []);
});
