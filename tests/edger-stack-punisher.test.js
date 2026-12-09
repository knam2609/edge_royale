import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { enumerateLegalCardActions } from "../src/ai/botRuntime.js";
import { validateEdgerV2PolicyModel } from "../src/ai/v2/policy.js";
import { DEFAULT_DECK } from "../src/sim/cards.js";
import { createProductionArena, createProductionEngine } from "../src/sim/productionMatch.js";
import { CARD_STATS } from "../src/sim/stats.js";
import { EDGER_RETIRED_V1_MODEL } from "../scripts/edger-harness-opponents.mjs";
import { arenaTileCentres, spellTroopValue } from "../scripts/edger-playstyle-core.mjs";
import {
  STACK_PUNISHER_BASES,
  STACK_PUNISHER_VARIANTS,
  STACK_PUNISH_MIX,
  bestImpactSpellCast,
  copyEngineForForecast,
  createImpactForecaster,
  parsePunishMargin,
  parsePunishVariant,
  punishMarginFromRecord,
  punishMarginRecord,
  selectStackPunisherCast,
  spellImpactSteps,
  stackPunisherBase,
  stackPunisherBaseActions,
  stackPunisherId,
} from "../scripts/edger-stack-punisher.mjs";
import { EDGER_V2_CADENCES, runEdgerV2CadenceMatch } from "../scripts/edger-v2-cadence-core.mjs";
import {
  OPPONENT_MIXES,
  buildCadenceSeedPlan,
  collectionSpecs,
  evaluationPunishMargin,
  evaluationPunishVariant,
  summarizeStackPunisher,
} from "../scripts/edger-v2-cadence-experiment.mjs";
import { spawnNativePython } from "../scripts/python-runtime.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const C3_MODEL_PATH = path.join(ROOT, "artifacts", "edger-training", "promoted", "edger_policy_current.json");
const C3_MODEL = validateEdgerV2PolicyModel(JSON.parse(fs.readFileSync(C3_MODEL_PATH, "utf8")));
const ARENA = createProductionArena();

// A constructed board: red is the punisher; `troops` are entities of any team.
function board({ hand = ["arrows", "fireball", "knight", "giant"], elixir = 10, troops = [] }) {
  return {
    state: { arena: ARENA, entities: troops, elixir: { red: { elixir }, blue: { elixir: 0 } } },
    getHand: (actor) => (actor === "red" ? [...hand] : []),
  };
}

function troop(id, cardId, x, y, { team = "blue", hp = CARD_STATS[cardId].hp, maxHp = CARD_STATS[cardId].hp } = {}) {
  return { id, cardId, team, entity_type: "troop", x, y, hp, maxHp };
}

// Independent brute force: every tile centre in arena order, the engine's
// radius rule (troop centre within the spell radius), first maximum kept.
function bruteBest(troops, spellId) {
  const spell = CARD_STATS[spellId];
  let best = { value: 0, tile: null };
  for (const centre of arenaTileCentres(ARENA)) {
    let value = 0;
    for (const entity of troops) {
      if (Math.hypot(entity.x - centre.x, entity.y - centre.y) <= spell.radius_tiles + 1e-12) {
        value += spellTroopValue(entity, entity.hp, spell);
      }
    }
    if (value > best.value) {
      best = { value, tile: centre };
    }
  }
  return best;
}

test("the punisher casts at the best tile, the first in arena order among equals", () => {
  // Two Archers over two Goblins: Arrows (radius 3.5) takes all four, 4.0
  // elixir; the first such tile row by row is (4.5, 18.5), the first row
  // within 3.5 of the Goblins at y = 21.5 where |dx| <= sqrt(12.25 - 9).
  const stack = [
    troop("a1", "archers", 4.5, 20.5), troop("a2", "archers", 5.5, 20.5),
    troop("g1", "goblins", 4.5, 21.5), troop("g2", "goblins", 5.5, 21.5),
  ];
  assert.deepEqual(bruteBest(stack, "arrows"), { value: 4, tile: { x: 4.5, y: 18.5 } });
  for (const margin of [0, 0.5, 1]) {
    // Fireball also reaches all four (4.0) but gains 0 against Arrows' 1.
    assert.deepEqual(selectStackPunisherCast({ engine: board({ troops: stack }), actor: "red", margin }),
      { cardId: "arrows", x: 4.5, y: 18.5, value: 4, gain: 1 }, `m = ${margin}`);
  }
  assert.equal(selectStackPunisherCast({ engine: board({ troops: stack }), actor: "red", margin: 1.01 }), null);
  // The same stack mirrored to a later row and a larger x loses the tie.
  const later = stack.map((entity) => ({ ...entity, id: `${entity.id}b`, x: entity.x + 8, y: entity.y + 4 }));
  assert.deepEqual(selectStackPunisherCast({ engine: board({ troops: [...later, ...stack] }), actor: "red", margin: 1 }),
    { cardId: "arrows", x: 4.5, y: 18.5, value: 4, gain: 1 });
  const sameRow = stack.map((entity) => ({ ...entity, id: `${entity.id}c`, x: entity.x + 8 }));
  assert.deepEqual(selectStackPunisherCast({ engine: board({ troops: [...sameRow, ...stack] }), actor: "red", margin: 1 }),
    { cardId: "arrows", x: 4.5, y: 18.5, value: 4, gain: 1 });
  const shifted = selectStackPunisherCast({ engine: board({ troops: sameRow }), actor: "red", margin: 1 });
  assert.deepEqual([shifted.x, shifted.y], [12.5, 18.5]);
});

test("Fireball wins on a larger gain, Arrows on a tie, and the cost + margin bar is inclusive", () => {
  // A Musketeer between two Archers: Fireball 4 * 688 / 721 + 3 = 6.82
  // (gain 2.82) beats Arrows 4 * 366 / 721 + 3 = 5.03 (gain 2.03).
  const musketeer = [
    troop("m", "musketeer", 10.5, 15.5), troop("a1", "archers", 9.5, 15.5), troop("a2", "archers", 11.5, 15.5),
  ];
  const fireball = bruteBest(musketeer, "fireball");
  assert.ok(Math.abs(fireball.value - (4 * 688 / 721 + 3)) < 1e-12);
  assert.deepEqual(selectStackPunisherCast({ engine: board({ troops: musketeer }), actor: "red", margin: 1 }),
    { cardId: "fireball", ...fireball.tile, value: fireball.value, gain: fireball.value - 4 });
  // A Musketeer given max hp 488: Arrows takes exactly 4 * 366 / 488 = 3,
  // Fireball exactly 4; both gain 0, so at m = 0 Arrows casts.
  const even = [troop("m", "musketeer", 10.5, 15.5, { hp: 488, maxHp: 488 })];
  assert.deepEqual(selectStackPunisherCast({ engine: board({ troops: even }), actor: "red", margin: 0 }),
    { cardId: "arrows", ...bruteBest(even, "arrows").tile, value: 3, gain: 0 });
  // With an Archer beside it both gain 1.5: still Arrows; at m = 1.5 both
  // reach the bar exactly, and above it neither does.
  const evenPlus = [...even, troop("a", "archers", 10.5, 16.5)];
  for (const margin of [0, 1.5]) {
    assert.deepEqual(selectStackPunisherCast({ engine: board({ troops: evenPlus }), actor: "red", margin }),
      { cardId: "arrows", ...bruteBest(evenPlus, "arrows").tile, value: 4.5, gain: 1.5 }, `m = ${margin}`);
  }
  assert.equal(selectStackPunisherCast({ engine: board({ troops: evenPlus }), actor: "red", margin: 1.5000001 }), null);
  // Without Arrows in hand, Fireball casts at the same bar.
  assert.deepEqual(selectStackPunisherCast({
    engine: board({ hand: ["fireball", "knight", "giant", "goblins"], troops: evenPlus }), actor: "red", margin: 1.5,
  }), { cardId: "fireball", ...bruteBest(evenPlus, "fireball").tile, value: 5.5, gain: 1.5 });
});

test("the punisher casts only affordable spells in hand, at the other side's living troops", () => {
  const musketeer = [
    troop("m", "musketeer", 10.5, 15.5), troop("a1", "archers", 9.5, 15.5), troop("a2", "archers", 11.5, 15.5),
  ];
  const cast = (options, margin = 1) =>
    selectStackPunisherCast({ engine: board({ troops: musketeer, ...options }), actor: "red", margin })?.cardId ?? null;
  assert.equal(cast({}), "fireball");
  assert.equal(cast({ elixir: 3.99 }), "arrows", "Fireball is unaffordable");
  assert.equal(cast({ elixir: 2.99 }), null, "neither is affordable");
  assert.equal(cast({ hand: ["arrows", "knight", "giant", "goblins"] }), "arrows");
  assert.equal(cast({ hand: ["knight", "giant", "goblins", "archers"] }), null);
  assert.equal(cast({}, Infinity), null, "m = inf never casts");
  // Its own troops, towers and dead troops are never targets.
  const ignored = [
    ...musketeer.map((entity) => ({ ...entity, team: "red" })),
    { ...troop("dead", "musketeer", 10.5, 15.5), hp: 0 },
    { id: "tower", cardId: null, team: "blue", entity_type: "tower", x: 10.5, y: 15.5, hp: 100, maxHp: 3052 },
  ];
  assert.equal(selectStackPunisherCast({ engine: board({ troops: ignored }), actor: "red", margin: 0 }), null);
  assert.throws(() => selectStackPunisherCast({ engine: board({}), actor: "red", margin: -1 }), /invalid punish margin/);
});

test("punisher ids, margins and the stack-punish mix are parsed strictly", () => {
  assert.deepEqual(STACK_PUNISHER_BASES, ["edger", "edger_heuristic"]);
  assert.equal(stackPunisherId("edger_heuristic"), "punish:edger_heuristic");
  assert.equal(stackPunisherBase("punish:edger"), "edger");
  assert.equal(stackPunisherBase("edger"), null);
  assert.equal(stackPunisherBase(undefined), null);
  // The bot runtime would play an unknown id as Edger, so it is refused.
  for (const id of ["punish:random", "punish:aggressive", "punish:"]) {
    assert.throws(() => stackPunisherBase(id), /a stack punisher wraps one of edger, edger_heuristic/, id);
  }
  assert.equal(parsePunishMargin("1"), 1);
  assert.equal(parsePunishMargin("0"), 0);
  assert.equal(parsePunishMargin("inf"), Infinity);
  assert.equal(parsePunishMargin("Infinity"), Infinity);
  for (const value of ["-1", "x", "", "NaN", true]) {
    assert.throws(() => parsePunishMargin(value), /--punish-margin must be a non-negative number or inf/, String(value));
  }
  assert.equal(punishMarginRecord(Infinity), "inf");
  assert.equal(punishMarginRecord(2), 2);
  assert.equal(punishMarginFromRecord("inf"), Infinity);
  assert.equal(punishMarginFromRecord(1), 1);
  assert.ok(OPPONENT_MIXES.includes(STACK_PUNISH_MIX));
  assert.equal(evaluationPunishMargin({ opponent: "edger", margin: undefined }), null);
  assert.equal(evaluationPunishMargin({ opponent: "punish:edger", margin: "2" }), 2);
  assert.equal(evaluationPunishMargin({ opponent: "punish:edger", margin: "inf" }), "inf");
  assert.throws(() => evaluationPunishMargin({ opponent: "punish:edger", margin: undefined }), /needs --punish-margin/);
  assert.throws(() => evaluationPunishMargin({ opponent: "edger", margin: "1" }), /--punish-margin needs --opponent punish/);
  assert.throws(() => evaluationPunishMargin({ opponent: "x", opponentModelPath: "/m.json", margin: "1" }),
    /--punish-margin needs --opponent punish/);
  const game = { seed: 1, candidateActor: "red", model: C3_MODEL, cadence: EDGER_V2_CADENCES.LEARNED, maxTicks: 40 };
  assert.throws(() => runEdgerV2CadenceMatch({ ...game, opponentBotId: "punish:edger" }), /needs a punish margin/);
  assert.throws(() => runEdgerV2CadenceMatch({ ...game, opponentBotId: "edger", punishMargin: 1 }),
    /a punish margin needs a punish:<base> opponent/);
});

test("stack-punish collections wrap every plan opponent and name its base as the critic stratum", () => {
  const plan = {
    training: [11, 12, 13, 14],
    training_opponents: ["edger", "edger_heuristic", "edger", "edger"],
  };
  const options = {
    plan, iteration: 1, pairsPerIteration: 2, modelPath: "/m.json", modelSha256: "s", cadence: "learned", outDir: "/o",
  };
  const plain = collectionSpecs(options);
  const wrapped = collectionSpecs({ ...options, punishMargin: 1 });
  assert.deepEqual(wrapped.map((spec) => [spec.seed, spec.candidate_actor, spec.opponent, spec.opponent_stratum, spec.punish_margin]), [
    [13, "blue", "punish:edger", "edger", 1], [13, "red", "punish:edger", "edger", 1],
    [14, "blue", "punish:edger", "edger", 1], [14, "red", "punish:edger", "edger", 1],
  ]);
  // Everything else about each game is the plan's.
  assert.deepEqual(
    wrapped.map(({ opponent, opponent_stratum, punish_margin, ...rest }) => rest),
    plain.map(({ opponent, ...rest }) => rest),
  );
  assert.equal(collectionSpecs({ ...options, iteration: 0, punishMargin: "inf" })[2].opponent, "punish:edger_heuristic");
  assert.throws(() => collectionSpecs({ ...options, plan: { ...plan, training_opponents: ["random", "edger", "edger", "edger"] }, iteration: 0, punishMargin: 1 }),
    /a stack punisher wraps one of/);
  assert.throws(() => collectionSpecs({ ...options, punishMargin: 1, selections: [{}, {}] }), /no snapshot league selections/);
});

function match(opponentBotId, { seed, candidateActor, punishMargin = null, punishVariant = null, returnReplay = false }) {
  return runEdgerV2CadenceMatch({
    seed,
    candidateActor,
    model: C3_MODEL,
    cadence: EDGER_V2_CADENCES.LEARNED,
    opponentBotId,
    edgerBotModel: EDGER_RETIRED_V1_MODEL,
    punishMargin,
    punishVariant,
    returnReplay,
  });
}

test("with m = inf the wrapped bot plays the base bot's games exactly", () => {
  for (const base of STACK_PUNISHER_BASES) {
    for (const [seed, candidateActor] of [[1836353410, "blue"], [1991499719, "red"]]) {
      const plain = match(base, { seed, candidateActor });
      const wrapped = match(stackPunisherId(base), { seed, candidateActor, punishMargin: Infinity });
      const label = `${base} ${seed} ${candidateActor}`;
      assert.equal(wrapped.action_stream_hash, plain.action_stream_hash, label);
      assert.equal(wrapped.final_state_hash, plain.final_state_hash, label);
      assert.equal(wrapped.candidate_point, plain.candidate_point, label);
      const { punisher, ...stats } = wrapped.stats;
      const { inference_ms: _wrappedMs, ...wrappedStats } = stats;
      const { inference_ms: _plainMs, ...plainStats } = plain.stats;
      assert.deepEqual(wrappedStats, plainStats, label);
      assert.equal(wrapped.opponent, `punish:${base}`);
      assert.equal(wrapped.punish_margin, "inf");
      assert.equal(punisher.base, base);
      assert.equal(punisher.punish_margin, "inf");
      assert.ok(punisher.decisions > 0);
      assert.deepEqual([punisher.casts.arrows.casts, punisher.casts.fireball.casts, punisher.illegal_attempts], [0, 0, 0]);
      assert.equal("punisher" in plain.stats, false);
      assert.equal("punish_margin" in plain, false);
    }
  }
});

test("the punisher's casts are legal, accepted, attributed at impact and repeatable", () => {
  const seen = { casts: 0, landed: 0 };
  const games = [];
  for (const base of STACK_PUNISHER_BASES) {
    for (const [seed, candidateActor] of [[1836353410, "blue"], [1991499719, "red"]]) {
      const game = match(stackPunisherId(base), { seed, candidateActor, punishMargin: 0, returnReplay: true });
      const repeat = match(stackPunisherId(base), { seed, candidateActor, punishMargin: 0 });
      assert.equal(repeat.action_stream_hash, game.action_stream_hash);
      assert.equal(repeat.final_state_hash, game.final_state_hash);
      games.push(game);
      const { punisher } = game.stats;
      assert.equal(punisher.illegal_attempts, 0);
      const opponentActor = candidateActor === "blue" ? "red" : "blue";
      const played = game.replay.events.filter((event) => event.type === "card_played" && event.actor === opponentActor);
      const impacts = game.stats.playstyle_diagnostics.sides.opponent.casts;
      for (const spellId of ["arrows", "fireball"]) {
        const own = punisher.casts[spellId];
        const landed = punisher.impacts[spellId];
        // Every punisher cast was played by the engine; base casts add to them.
        assert.ok(played.filter((event) => event.card_id === spellId).length >= own.casts);
        assert.ok(landed.casts <= own.casts, `${spellId}: a cast may still fly at the end`);
        assert.ok(landed.casts <= impacts[spellId].casts);
        assert.ok(landed.troop_value <= impacts[spellId].troop_value + 1e-9);
        assert.ok(landed.tower_damage <= impacts[spellId].tower_damage);
        assert.ok(own.value_at_decision >= own.casts * CARD_STATS[spellId].cost);
        seen.casts += own.casts;
        seen.landed += landed.casts;
      }
    }
  }
  assert.ok(seen.casts > 0 && seen.landed > 0, "c3 stacks, so m = 0 punishes in these games");
  const summary = summarizeStackPunisher(games.filter((game) => game.stats.punisher.base === "edger"));
  assert.equal(summary.base, "edger");
  assert.equal(summary.punish_margin, 0);
  assert.equal(summary.games, 2);
  // A training collection mixes the plan's opponents: the summary pools them
  // and keeps each base apart.
  const mixed = summarizeStackPunisher(games);
  assert.equal("base" in mixed, false);
  assert.deepEqual(mixed.bases, ["edger", "edger_heuristic"]);
  assert.deepEqual(mixed.by_base.edger, summary);
  assert.equal(mixed.games, games.length);
  for (const spellId of ["arrows", "fireball"]) {
    for (const key of ["casts", "landed_casts"]) {
      assert.equal(mixed.spells[spellId][key],
        mixed.by_base.edger.spells[spellId][key] + mixed.by_base.edger_heuristic.spells[spellId][key]);
    }
  }
  const otherMargin = match("punish:edger", { seed: 1836353410, candidateActor: "blue", punishMargin: 1 });
  assert.throws(() => summarizeStackPunisher([games[0], otherMargin]), /one margin and variant/);
});

// A live production engine on which blue (the punished side) has deployed
// `plays` ([tick, cardId, x, y]) and `ticks` have passed; red is the punisher.
function liveBoard({ seed = 3, plays, ticks, redHand = ["arrows", "fireball", "knight", "giant"] }) {
  const rest = (hand) => DEFAULT_DECK.filter((card) => !hand.includes(card));
  const blueHand = ["archers", "goblins", "knight", "musketeer"];
  const engine = createProductionEngine({
    seed,
    initialCardState: {
      blue: { hand: blueHand, draw_pile: rest(blueHand) },
      red: { hand: redHand, draw_pile: rest(redHand) },
    },
  });
  engine.state.elixir.blue.elixir = 10;
  engine.state.elixir.red.elixir = 10;
  while (engine.state.tick < ticks) {
    const tick = engine.state.tick + 1;
    engine.step(plays.filter((play) => play[0] === tick).map(([, cardId, x, y]) =>
      ({ type: "PLAY_CARD", tick, actor: "blue", cardId, x, y })));
    engine.state.elixir.blue.elixir = 10;
    engine.state.elixir.red.elixir = 10;
  }
  return engine;
}

function troopsNow(engine, team) {
  return engine.state.entities
    .filter((entity) => entity.team === team && entity.entity_type === "troop" && entity.hp > 0)
    .map(({ id, cardId, x, y, hp, maxHp }) => ({ id, team, cardId, x, y, hp, maxHp }));
}

// Blue's troops walking toward red's side: a moving stack, so decision-time
// and impact-time aims differ.
const MARCH = [[1, "archers", 4.5, 24.5], [1, "goblins", 5.5, 24.5], [2, "knight", 4.5, 25.5], [3, "musketeer", 6.5, 26.5]];

test("the forecast copy steps exactly as the live engine with no action, and leaves it untouched", () => {
  const engine = liveBoard({ plays: MARCH, ticks: 30 });
  const before = engine.getStateHash();
  const copy = copyEngineForForecast(engine);
  assert.equal(engine.getStateHash(), before);
  assert.ok(troopsNow(engine, "blue").length >= 5);
  for (let step = 1; step <= 80; step += 1) {
    copy.step([]);
    engine.step([]);
    for (const team of ["blue", "red"]) {
      assert.deepEqual(troopsNow(copy, team), troopsNow(engine, team), `step ${step} ${team}`);
    }
    assert.deepEqual(copy.state.pending_effects, engine.state.pending_effects);
  }
  // The forecaster reuses its copy until an action is played and checks the
  // live troops against its forecast before each reuse.
  const live = liveBoard({ plays: MARCH, ticks: 30 });
  const forecaster = createImpactForecaster();
  const ahead = forecaster.troopsAfter(live, "blue", 16);
  for (let step = 1; step <= 16; step += 1) {
    live.step([]);
    assert.deepEqual(forecaster.troopsAfter(live, "blue", 0), troopsNow(live, "blue"), `step ${step}`);
  }
  assert.deepEqual(troopsNow(live, "blue"), ahead);
  live.state.entities.find((entity) => entity.team === "blue" && entity.entity_type === "troop").hp -= 1;
  live.step([]);
  assert.throws(() => forecaster.troopsAfter(live, "blue", 0), /forecast diverged from the live engine/);
});

test("impact timing matches the engine's schedule for Arrows and every Fireball tile", () => {
  const engine = liveBoard({ plays: MARCH, ticks: 20 });
  const centres = arenaTileCentres(ARENA);
  assert.equal(spellImpactSteps(engine.state, "red", "arrows", centres[0]), CARD_STATS.arrows.cast_delay_ticks);
  const steps = new Set();
  for (const centre of centres) {
    for (const spellId of ["arrows", "fireball"]) {
      const copy = copyEngineForForecast(engine);
      copy.state.card_state.red.hand = [spellId, "knight", "giant", "goblins"];
      copy.state.elixir.red.elixir = 10;
      const tick = copy.state.tick + 1;
      const expected = spellImpactSteps(copy.state, "red", spellId, centre);
      copy.step([{ type: "PLAY_CARD", tick, actor: "red", cardId: spellId, x: centre.x, y: centre.y }]);
      const played = copy.state.replay.events.find((event) => event.type === "card_played" && event.actor === "red");
      assert.ok(played, `${spellId} at ${centre.x},${centre.y}`);
      assert.equal(played.resolve_tick - tick, expected, `${spellId} at ${centre.x},${centre.y}`);
      steps.add(`${spellId}:${expected}`);
    }
  }
  assert.ok([...steps].filter((key) => key.startsWith("fireball")).length > 10, "Fireball travel varies by tile");
});

test("the impact-sole punisher aims at forecast positions and lands the forecast value", () => {
  const engine = liveBoard({ plays: MARCH, ticks: 24, redHand: ["arrows", "knight", "giant", "goblins"] });
  const forecaster = createImpactForecaster();
  const steps = CARD_STATS.arrows.cast_delay_ticks;
  const atImpact = forecaster.troopsAfter(engine, "blue", steps);
  // Brute force over the forecast troops, as the decision-time rule over current ones.
  const spell = CARD_STATS.arrows;
  let expected = { value: 0, tile: null };
  for (const centre of arenaTileCentres(ARENA)) {
    let value = 0;
    for (const entity of atImpact) {
      if (Math.hypot(entity.x - centre.x, entity.y - centre.y) <= spell.radius_tiles + 1e-12) {
        value += spellTroopValue(entity, entity.hp, spell);
      }
    }
    if (value > expected.value) {
      expected = { value, tile: centre };
    }
  }
  assert.ok(expected.value >= 3, "the march is worth an Arrows cast at impact");
  const best = bestImpactSpellCast({ engine, actor: "red", spellId: "arrows", forecaster });
  assert.deepEqual(best, { ...expected, steps });
  const decisionAim = selectStackPunisherCast({ engine, actor: "red", margin: 0 });
  const cast = selectStackPunisherCast({
    engine, actor: "red", margin: 0, variant: STACK_PUNISHER_VARIANTS.IMPACT_SOLE, forecaster,
  });
  assert.deepEqual(cast, { cardId: "arrows", ...expected.tile, value: expected.value, gain: expected.value - 3, impactSteps: steps });
  assert.notDeepEqual([decisionAim.x, decisionAim.y], [cast.x, cast.y], "the troops move before impact");
  // Cast it and play nothing else: the spell lands on the forecast troops.
  const tick = engine.state.tick + 1;
  engine.step([{ type: "PLAY_CARD", tick, actor: "red", cardId: "arrows", x: cast.x, y: cast.y }]);
  while (engine.state.tick < tick + steps - 1) {
    engine.step([]);
  }
  const hpBefore = new Map(troopsNow(engine, "blue").map((entity) => [entity.id, entity]));
  engine.step([]);
  const impact = engine.state.replay.events.find((event) => event.type === "spell_impact" && event.source_spell === "arrows");
  assert.equal(impact.tick, tick + steps);
  const landed = impact.impacted_entity_ids.filter((id) => hpBefore.has(id))
    .reduce((total, id) => total + spellTroopValue(hpBefore.get(id), hpBefore.get(id).hp, spell), 0);
  assert.ok(Math.abs(landed - cast.value) < 1e-9, `${landed} vs ${cast.value}`);
  assert.throws(() => selectStackPunisherCast({ engine, actor: "red", margin: 0, variant: "impact-sole" }), /needs a forecaster/);
  assert.throws(() => selectStackPunisherCast({ engine, actor: "red", margin: 0, variant: "x" }), /unknown stack punisher variant/);
});

test("the impact-sole variant is parsed strictly and removes only the spells from the base's plays", () => {
  assert.equal(parsePunishVariant("impact-sole"), "impact-sole");
  assert.equal(parsePunishVariant("decision-shared"), "decision-shared");
  for (const value of ["", "impact", "sole", true]) {
    assert.throws(() => parsePunishVariant(value), /--punish-variant must be one of decision-shared, impact-sole/, String(value));
  }
  assert.equal(evaluationPunishVariant({ punishMargin: 1, variant: undefined }), null);
  assert.equal(evaluationPunishVariant({ punishMargin: 1, variant: "decision-shared" }), null);
  assert.equal(evaluationPunishVariant({ punishMargin: "inf", variant: "impact-sole" }), "impact-sole");
  assert.throws(() => evaluationPunishVariant({ punishMargin: null, variant: "impact-sole" }), /--punish-variant needs --opponent punish/);
  assert.throws(() => evaluationPunishVariant({ punishMargin: 1, variant: true }), /needs a value/);
  const actions = [
    { type: "PLAY_CARD", cardId: "arrows", x: 1, y: 1 }, { type: "PLAY_CARD", cardId: "knight", x: 2, y: 2 },
    { type: "PLAY_CARD", cardId: "fireball", x: 3, y: 3 }, { type: "PASS" },
  ];
  assert.equal(stackPunisherBaseActions(actions, "decision-shared"), actions);
  assert.deepEqual(stackPunisherBaseActions(actions, "impact-sole"), [actions[1], actions[3]]);
  const game = { seed: 1, candidateActor: "red", model: C3_MODEL, cadence: EDGER_V2_CADENCES.LEARNED, maxTicks: 40 };
  assert.throws(() => runEdgerV2CadenceMatch({ ...game, opponentBotId: "edger", punishVariant: "impact-sole" }),
    /a punish variant needs a punish:<base> opponent/);
  assert.throws(() => runEdgerV2CadenceMatch({ ...game, opponentBotId: "punish:edger", punishMargin: 1, punishVariant: "x" }),
    /--punish-variant must be one of/);
});

test("under impact-sole the punisher is the only spell caster, its forecasts are checked, and games repeat", () => {
  const seen = { casts: 0, landed: 0, exact: 0 };
  const games = [];
  for (const base of STACK_PUNISHER_BASES) {
    for (const [seed, candidateActor] of [[1836353410, "blue"], [1991499719, "red"]]) {
      const options = { seed, candidateActor, punishVariant: "impact-sole", returnReplay: true };
      const game = match(stackPunisherId(base), { ...options, punishMargin: 0 });
      const repeat = match(stackPunisherId(base), { ...options, punishMargin: 0 });
      assert.equal(repeat.action_stream_hash, game.action_stream_hash);
      assert.equal(repeat.final_state_hash, game.final_state_hash);
      games.push(game);
      const { punisher } = game.stats;
      assert.equal(game.punish_variant, "impact-sole");
      assert.equal(punisher.variant, "impact-sole");
      assert.equal(punisher.illegal_attempts, 0);
      const opponentActor = candidateActor === "blue" ? "red" : "blue";
      const played = game.replay.events.filter((event) => event.type === "card_played" && event.actor === opponentActor);
      for (const spellId of ["arrows", "fireball"]) {
        const own = punisher.casts[spellId];
        const landed = punisher.impacts[spellId];
        // Every spell the opponent played is the punisher's.
        assert.equal(played.filter((event) => event.card_id === spellId).length, own.casts, `${base} ${spellId}`);
        assert.equal(landed.casts, game.stats.playstyle_diagnostics.sides.opponent.casts[spellId].casts);
        assert.ok(landed.forecast_exact <= landed.casts);
        assert.ok(own.value_at_decision >= own.casts * CARD_STATS[spellId].cost);
        seen.casts += own.casts;
        seen.landed += landed.casts;
        seen.exact += landed.forecast_exact;
      }
      // At m = inf the opponent plays no spell at all.
      const silent = match(stackPunisherId(base), { ...options, punishMargin: Infinity });
      assert.equal(silent.replay.events.filter((event) => event.type === "card_played" && event.actor === opponentActor &&
        ["arrows", "fireball"].includes(event.card_id)).length, 0);
    }
  }
  assert.ok(seen.casts > 0 && seen.exact > 0, "c3 stacks, so m = 0 punishes in these games");
  const summary = summarizeStackPunisher(games.filter((game) => game.stats.punisher.base === "edger"));
  assert.equal(summary.variant, "impact-sole");
  assert.equal(summary.spells.arrows.forecast_exact_landed_casts + summary.spells.fireball.forecast_exact_landed_casts > 0, true);
  const december8 = match("punish:edger", { seed: 1836353410, candidateActor: "blue", punishMargin: 0 });
  assert.equal("variant" in december8.stats.punisher, false);
  assert.equal("punish_variant" in december8, false);
  assert.throws(() => summarizeStackPunisher([games[0], december8]), /one margin and variant/);
});

test("the shipped bot runtime and client never import the stack punisher", () => {
  const files = [];
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.(m?js)$/.test(entry.name)) {
        files.push(full);
      }
    }
  };
  walk(path.join(ROOT, "src"));
  assert.ok(files.length > 10);
  for (const file of files) {
    assert.doesNotMatch(fs.readFileSync(file, "utf8"), /stack-punisher|punish:/, file);
  }
  // The legal action list for a spell is every tile centre the punisher scans.
  const engineLike = { state: { arena: ARENA, elixir: { red: { elixir: 10 } }, entities: [] }, getHand: () => ["arrows"] };
  const targets = enumerateLegalCardActions({ engine: engineLike, actor: "red" }).map((action) => `${action.x}|${action.y}`);
  assert.deepEqual(new Set(targets), new Set(arenaTileCentres(ARENA).map((centre) => `${centre.x}|${centre.y}`)));
});

test("evaluate plays a punisher at its margin and refuses a margin without one", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "edger-stack-punisher-evaluate-"));
  try {
    const planPath = path.join(directory, "plan.json");
    fs.writeFileSync(planPath, JSON.stringify(buildCadenceSeedPlan({ development: 1, probe: 1, training: 1 })));
    const evaluate = (extra) => spawnSync(process.execPath, [
      path.join(ROOT, "scripts", "edger-v2-cadence-experiment.mjs"), "evaluate", "--model", C3_MODEL_PATH,
      "--cadence", "learned", "--seeds", planPath, "--seed-set", "development", "--pairs", "1", "--workers", "2", ...extra,
    ], { cwd: ROOT, encoding: "utf8" });
    const out = path.join(directory, "punisher.json");
    const result = evaluate(["--opponent", "punish:edger_heuristic", "--punish-margin", "1", "--out", out]);
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(fs.readFileSync(out, "utf8"));
    assert.equal(report.opponent, "punish:edger_heuristic");
    assert.equal(report.punish_margin, 1);
    assert.equal(report.summary.punisher.base, "edger_heuristic");
    assert.equal(report.summary.punisher.punish_margin, 1);
    assert.equal(report.summary.punisher.illegal_attempts, 0);
    for (const game of report.results) {
      assert.equal(game.opponent, "punish:edger_heuristic");
      assert.equal(game.punish_margin, 1);
    }
    const plainOut = path.join(directory, "plain.json");
    assert.equal(evaluate(["--opponent", "edger_heuristic", "--out", plainOut]).status, 0);
    assert.equal("punisher" in JSON.parse(fs.readFileSync(plainOut, "utf8")).summary, false);
    const refused = evaluate(["--opponent", "edger", "--punish-margin", "1", "--out", path.join(directory, "x.json")]);
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /--punish-margin needs --opponent punish/);
    const missing = evaluate(["--opponent", "punish:edger", "--out", path.join(directory, "y.json")]);
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /needs --punish-margin/);
    const soleOut = path.join(directory, "sole.json");
    const sole = evaluate(["--opponent", "punish:edger", "--punish-margin", "2", "--punish-variant", "impact-sole", "--out", soleOut]);
    assert.equal(sole.status, 0, sole.stderr);
    const soleReport = JSON.parse(fs.readFileSync(soleOut, "utf8"));
    assert.equal(soleReport.punish_variant, "impact-sole");
    assert.equal(soleReport.summary.punisher.variant, "impact-sole");
    for (const game of soleReport.results) {
      assert.equal(game.punish_variant, "impact-sole");
    }
    assert.equal("punish_variant" in report, false, "the December 8 punisher records no variant");
    const strayVariant = evaluate(["--opponent", "edger", "--punish-variant", "impact-sole", "--out", path.join(directory, "z.json")]);
    assert.notEqual(strayVariant.status, 0);
    assert.match(strayVariant.stderr, /--punish-variant needs --opponent punish/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("train-arm refuses a stack-punish arm without a valid margin before doing any work", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "edger-stack-punisher-arm-"));
  try {
    const planPath = path.join(directory, "plan.json");
    fs.writeFileSync(planPath, JSON.stringify(buildCadenceSeedPlan({ development: 1, probe: 1, training: 1 })));
    const randomPlanPath = path.join(directory, "random-plan.json");
    fs.writeFileSync(randomPlanPath, JSON.stringify({ training: [5], training_opponents: ["random"] }));
    const work = path.join(directory, "arm");
    const trainArm = (extra, seeds = planPath) => spawnSync(process.execPath, [
      path.join(ROOT, "scripts", "edger-v2-cadence-experiment.mjs"), "train-arm", "--arm", "B-test",
      "--cadence", "learned", "--seeds", seeds, "--parent-checkpoint", path.join(directory, "p.pt"),
      "--parent-model", path.join(directory, "p.json"), "--work-dir", work, ...extra,
    ], { cwd: ROOT, encoding: "utf8" });
    const cases = [
      [["--opponent-mix", "stack-punish"], /--punish-margin goes with --opponent-mix stack-punish/],
      [["--punish-margin", "1"], /--punish-margin goes with --opponent-mix stack-punish/],
      [["--opponent-mix", "snapshot-league", "--punish-margin", "1"], /--punish-margin goes with --opponent-mix stack-punish/],
      [["--opponent-mix", "stack-punish", "--punish-margin", "-1"], /--punish-margin must be a non-negative number or inf/],
      [["--opponent-mix", "stack-punish", "--punish-margin", "1", "--snapshot-every", "1"], /--snapshot-every needs --opponent-mix snapshot-league/],
      [["--punish-variant", "impact-sole"], /--punish-variant goes with --opponent-mix stack-punish/],
      [["--opponent-mix", "stack-punish", "--punish-margin", "1", "--punish-variant", "x"], /--punish-variant must be one of/],
      [["--opponent-mix", "stack-punish", "--punish-margin", "1", "--punish-variant"], /--punish-variant needs a value/],
    ];
    for (const [extra, pattern] of cases) {
      const result = trainArm(extra);
      assert.notEqual(result.status, 0, extra.join(" "));
      assert.match(result.stderr, pattern, extra.join(" "));
    }
    const random = trainArm(["--opponent-mix", "stack-punish", "--punish-margin", "1"], randomPlanPath);
    assert.notEqual(random.status, 0);
    assert.match(random.stderr, /a stack punisher wraps one of edger, edger_heuristic, not random/);
    assert.equal(fs.existsSync(work), false);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("a stack-punish arm records its margin and variant, refuses another on resume, and at m = inf trains as the plan arm", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "edger-stack-punisher-train-"));
  try {
    const python = (argv) => {
      const result = spawnNativePython(argv, {
        cwd: ROOT, encoding: "utf8", env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
      });
      assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
      return result.stdout;
    };
    // A small random legacy parent, initialized to the full grid as in the comparison.
    python(["-c", [
      "import importlib.util, sys, torch",
      `spec = importlib.util.spec_from_file_location("t", ${JSON.stringify(path.join(ROOT, "scripts", "edger-v2-training.py"))})`,
      "t = importlib.util.module_from_spec(spec); sys.modules['t'] = t; spec.loader.exec_module(t)",
      "torch.manual_seed(7); m = t.EdgerV2Policy(5)",
      "vocab = {'aggressive': 0, 'defender': 1, 'edger': 2, 'edger_heuristic': 3, 'random': 4}",
      "p = t.checkpoint_payload(model=m, optimizer=torch.optim.Adam(m.parameters()), phase='behavior_cloning', seed=7, manifest_hash='test', dataset_checksum='test', parent_checkpoint=None, vocab=vocab, metrics={})",
      `t.save_checkpoint(${JSON.stringify(path.join(directory, "parent.pt"))}, p)`,
    ].join("\n")]);
    const initial = path.join(directory, "initial.pt");
    const initialModel = path.join(directory, "initial.json");
    python([path.join(ROOT, "scripts", "edger-v2-training.py"), "initialize-full-grid",
      "--checkpoint", path.join(directory, "parent.pt"), "--out", initial, "--model-out", initialModel]);
    const planPath = path.join(directory, "plan.json");
    fs.writeFileSync(planPath, JSON.stringify({
      schema_version: "edger_v2_cadence_seed_plan_v1", training: [9101, 9102],
      training_opponents: ["edger_heuristic", "edger"],
    }));
    const trainArm = (work, iterations, extra, pairs = 1) => spawnSync(process.execPath, [
      path.join(ROOT, "scripts", "edger-v2-cadence-experiment.mjs"), "train-arm", "--arm", path.basename(work),
      "--cadence", "learned", "--seeds", planPath, "--iterations", String(iterations), "--pairs-per-iteration", String(pairs),
      "--workers", "2", "--torch-seed", "20260926", "--parent-checkpoint", initial, "--parent-model", initialModel,
      "--work-dir", work, "--prune-episodes", ...extra,
    ], { cwd: ROOT, encoding: "utf8" });
    const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
    const games = (work) => read(path.join(work, "iter0", "collection.json")).episodes.map((episode) => ({
      seed: episode.seed,
      actor: episode.candidate_actor,
      action_stream_hash: episode.action_stream_hash,
      final_state_hash: episode.final_state_hash,
      body: read(path.join(work, "iter0", "episode-headers", path.basename(episode.header))).body_sha256,
    }));

    const plan = path.join(directory, "A");
    assert.equal(trainArm(plan, 1, []).status, 0);
    const inf = path.join(directory, "B-inf");
    const infRun = trainArm(inf, 1, ["--opponent-mix", "stack-punish", "--punish-margin", "inf"]);
    assert.equal(infRun.status, 0, infRun.stderr);
    // The wrapper at m = inf changes nothing: same games, rows and update.
    assert.deepEqual(games(inf), games(plan));
    assert.deepEqual(read(path.join(inf, "iter0", "model.json")).weights, read(path.join(plan, "iter0", "model.json")).weights);
    const infStatus = read(path.join(inf, "arm-status.json"));
    assert.deepEqual([infStatus.opponent_mix, infStatus.punish_margin], ["stack-punish", "inf"]);
    assert.equal("opponent_mix" in read(path.join(plan, "arm-status.json")), false);
    assert.deepEqual(infStatus.iterations[0].punisher_casts, { arrows: 0, fireball: 0 });

    const punish = path.join(directory, "B-m0");
    const extra = ["--opponent-mix", "stack-punish", "--punish-margin", "0"];
    assert.equal(trainArm(punish, 2, [...extra, "--interrupt-after-iteration", "0"]).status, 75);
    const other = trainArm(punish, 2, ["--opponent-mix", "stack-punish", "--punish-margin", "1", "--start-iteration", "1"]);
    assert.notEqual(other.status, 0);
    assert.match(other.stderr, /cannot resume: the opponent mix or snapshot settings differ/);
    const plain = trainArm(punish, 2, ["--start-iteration", "1"]);
    assert.notEqual(plain.status, 0);
    assert.match(plain.stderr, /cannot resume: the opponent mix or snapshot settings differ/);
    const resumed = trainArm(punish, 2, [...extra, "--start-iteration", "1"]);
    assert.equal(resumed.status, 0, resumed.stderr);
    const status = read(path.join(punish, "arm-status.json"));
    assert.equal(status.stop_reason, "completed");
    assert.deepEqual([status.opponent_mix, status.punish_margin], ["stack-punish", 0]);
    for (const [iteration, base] of [[0, "edger_heuristic"], [1, "edger"]]) {
      const collection = read(path.join(punish, `iter${iteration}`, "collection.json"));
      assert.deepEqual([collection.opponent_mix, collection.punish_margin], ["stack-punish", 0]);
      for (const episode of collection.episodes) {
        assert.deepEqual([episode.opponent, episode.opponent_stratum, episode.punish_margin, episode.punisher_illegal_attempts],
          [`punish:${base}`, base, 0, 0]);
        const header = read(path.join(punish, `iter${iteration}`, "episode-headers", path.basename(episode.header)));
        assert.deepEqual([header.opponent, header.opponent_stratum, header.punish_margin], [`punish:${base}`, base, 0]);
      }
      assert.deepEqual(Object.keys(status.iterations[iteration].punisher_casts), ["arrows", "fireball"]);
      const learner = read(path.join(punish, `iter${iteration}`, "learner-metrics.json"));
      assert.deepEqual([learner.opponent_mix, learner.punish_margin], ["stack-punish", 0]);
    }
    const recorded = python(["-c", [
      "import json, torch",
      `c = torch.load(${JSON.stringify(path.join(punish, "iter1", "checkpoint.pt"))}, map_location='cpu', weights_only=False)`,
      `p = torch.load(${JSON.stringify(path.join(plan, "iter0", "checkpoint.pt"))}, map_location='cpu', weights_only=False)`,
      "print(json.dumps([c.get('opponent_mix'), c.get('punish_margin'), 'opponent_mix' in p, 'punish_margin' in p]))",
    ].join("\n")]);
    assert.deepEqual(JSON.parse(recorded), ["stack-punish", 0, false, false]);

    // The December 9 redesign: the variant is recorded wherever the margin is,
    // fixed across a resume, and every opponent spell is the punisher's.
    const sole = path.join(directory, "B-sole");
    const soleExtra = ["--opponent-mix", "stack-punish", "--punish-margin", "0", "--punish-variant", "impact-sole"];
    assert.equal(trainArm(sole, 2, [...soleExtra, "--interrupt-after-iteration", "0"]).status, 75);
    for (const switched of [extra, ["--opponent-mix", "stack-punish", "--punish-margin", "0", "--punish-variant", "decision-shared"]]) {
      const refused = trainArm(sole, 2, [...switched, "--start-iteration", "1"]);
      assert.notEqual(refused.status, 0);
      assert.match(refused.stderr, /cannot resume: the opponent mix or snapshot settings differ/);
    }
    const soleResumed = trainArm(sole, 2, [...soleExtra, "--start-iteration", "1"]);
    assert.equal(soleResumed.status, 0, soleResumed.stderr);
    const soleStatus = read(path.join(sole, "arm-status.json"));
    assert.equal(soleStatus.stop_reason, "completed");
    assert.deepEqual([soleStatus.opponent_mix, soleStatus.punish_margin, soleStatus.punish_variant], ["stack-punish", 0, "impact-sole"]);
    assert.equal("punish_variant" in status, false, "the December 8 arm records no variant");
    let soleCasts = 0;
    for (const [iteration, base] of [[0, "edger_heuristic"], [1, "edger"]]) {
      const collection = read(path.join(sole, `iter${iteration}`, "collection.json"));
      assert.deepEqual([collection.opponent_mix, collection.punish_margin, collection.punish_variant], ["stack-punish", 0, "impact-sole"]);
      for (const episode of collection.episodes) {
        assert.deepEqual([episode.opponent, episode.opponent_stratum, episode.punish_margin, episode.punish_variant, episode.punisher_illegal_attempts],
          [`punish:${base}`, base, 0, "impact-sole", 0]);
        const header = read(path.join(sole, `iter${iteration}`, "episode-headers", path.basename(episode.header)));
        assert.deepEqual([header.opponent, header.opponent_stratum, header.punish_margin, header.punish_variant],
          [`punish:${base}`, base, 0, "impact-sole"]);
      }
      const opponentSpells = collection.sampled_play_summary.playstyle_diagnostics.sides.opponent.casts;
      const punisherSpells = collection.sampled_play_summary.punisher.spells;
      for (const spellId of ["arrows", "fireball"]) {
        assert.equal(opponentSpells[spellId].casts, punisherSpells[spellId].landed_casts, `${iteration} ${spellId}`);
        soleCasts += punisherSpells[spellId].casts;
      }
      const learner = read(path.join(sole, `iter${iteration}`, "learner-metrics.json"));
      assert.deepEqual([learner.opponent_mix, learner.punish_margin, learner.punish_variant], ["stack-punish", 0, "impact-sole"]);
    }
    assert.ok(soleCasts > 0, "m = 0 punishes the sampled parent's troops");
    const soleRecorded = python(["-c", [
      "import json, torch",
      `c = torch.load(${JSON.stringify(path.join(sole, "iter1", "checkpoint.pt"))}, map_location='cpu', weights_only=False)`,
      "print(json.dumps([c.get('opponent_mix'), c.get('punish_margin'), c.get('punish_variant')]))",
    ].join("\n")]);
    assert.deepEqual(JSON.parse(soleRecorded), ["stack-punish", 0, "impact-sole"]);

    // One collection that mixes the plan's opponents, as every real iteration
    // does (the December 9 preflight found train-arm refused to summarize it).
    const mixed = path.join(directory, "B-mixed");
    const mixedRun = trainArm(mixed, 1, soleExtra, 2);
    assert.equal(mixedRun.status, 0, mixedRun.stderr);
    assert.equal(read(path.join(mixed, "arm-status.json")).stop_reason, "completed");
    const mixedSummary = read(path.join(mixed, "iter0", "collection.json")).sampled_play_summary;
    assert.deepEqual(mixedSummary.punisher.bases, ["edger", "edger_heuristic"]);
    assert.deepEqual(Object.keys(mixedSummary.punisher.by_base), ["edger", "edger_heuristic"]);
    for (const spellId of ["arrows", "fireball"]) {
      assert.equal(mixedSummary.playstyle_diagnostics.sides.opponent.casts[spellId].casts,
        mixedSummary.punisher.spells[spellId].landed_casts, spellId);
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
