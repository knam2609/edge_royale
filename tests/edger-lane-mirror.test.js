// Fifteenth comparison, Stage 1 tooling (docs/EDGER_LANE_VARIETY_COMPARISON.md):
// the engine-state mirror, the corrected observation contract, the mirrored
// replay, the reached-state lane swap and the lane-mirror command.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { enumerateLegalCardActions } from "../src/ai/botRuntime.js";
import { buildEdgerV2Observation } from "../src/ai/v2/observation.js";
import { validateEdgerV2PolicyModel } from "../src/ai/v2/policy.js";
import { createRng } from "../src/sim/random.js";
import { createProductionEngine } from "../src/sim/productionMatch.js";
import {
  EDGER_V2_CADENCES,
  decideEdgerV2WithCadence,
  runEdgerV2CadenceMatch,
} from "../scripts/edger-v2-cadence-core.mjs";
import { EDGER_RETIRED_V1_MODEL } from "../scripts/edger-harness-opponents.mjs";
import {
  createLaneMirrorProbe,
  decisionSituation,
  engineFromState,
  engineView,
  fidelitySnapshot,
  formationMirrorPermutation,
  jointLogProbability,
  legalMirrorMismatches,
  mirrorAction,
  mirrorClass,
  mirrorState,
  observationContract,
  playLane,
  playResponse,
  reflectObservationTensor,
  replayMirroredGame,
  slotPermutedState,
  snapshotDistance,
  uniqueBranches,
} from "../scripts/edger-lane-mirror.mjs";

const { LEARNED } = EDGER_V2_CADENCES;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MODEL_PATH = path.join(ROOT, "artifacts", "edger-training", "promoted", "edger_policy_current.json");
const model = validateEdgerV2PolicyModel(JSON.parse(fs.readFileSync(MODEL_PATH, "utf8")));

const play = (tick, actor, cardId, x, y) => ({ tick, type: "PLAY_CARD", actor, cardId, x, y });

// Step a production engine through `actions` until `ticks`, as the cadence
// runner does (overtime switch after each step).
function playOut(seed, actions, ticks) {
  const engine = createProductionEngine({ seed });
  while (engine.state.tick < ticks && !engine.getMatchResult()) {
    engine.step(actions.filter((action) => action.tick === engine.state.tick + 1));
    if (engine.shouldStartOvertime()) {
      engine.setOvertime(true);
    }
  }
  return engine;
}

// A busy mid-game state: formations, a split deployment, troops in both lanes.
const BUSY = [
  play(1, "blue", "goblins", 8.5, 20.5),
  play(1, "red", "archers", 3.5, 10.5),
  play(30, "blue", "knight", 14.5, 18.5),
  play(40, "red", "giant", 12.5, 8.5),
  play(90, "blue", "archers", 3.5, 24.5),
  play(120, "red", "goblins", 9.5, 12.5),
];

function stripReplay(state) {
  const { replay: _replay, arena: _arena, elixir, ...rest } = state;
  return {
    ...rest,
    elixir: Object.fromEntries(Object.entries(elixir).map(([actor, tracker]) =>
      [actor, [tracker.elixir, tracker.max, tracker.regenAccumulatorTicks]])),
  };
}

test("formation slots mirror into the slot with the opposite x offset", () => {
  assert.deepEqual(formationMirrorPermutation("knight"), [0]);
  assert.deepEqual(formationMirrorPermutation("archers"), [1, 0]);
  assert.deepEqual(formationMirrorPermutation("goblins"), [1, 0, 3, 2]);
});

test("M is an involution on played states and never changes its input", () => {
  for (const ticks of [0, 1, 45, 160, 400]) {
    const engine = playOut(31, BUSY, ticks);
    const before = JSON.stringify(stripReplay(engine.state));
    const twice = mirrorState(mirrorState(engine.state));
    assert.equal(JSON.stringify(stripReplay(engine.state)), before);
    assert.deepEqual(stripReplay(twice), stripReplay(engine.state));
  }
  const engine = playOut(31, BUSY, 160);
  const mirrored = mirrorState(engine.state);
  // Tower ids stay at their positions; the crown towers exchange HP.
  engine.state.entities.find((entity) => entity.id === "red_crown_left").hp = 1234;
  const swapped = mirrorState(engine.state);
  assert.equal(swapped.entities.find((entity) => entity.id === "red_crown_right").hp, 1234);
  assert.equal(swapped.entities.find((entity) => entity.id === "red_crown_right").x, 14.5);
  // Formation members take the id of their mirrored slot.
  const goblins = engine.state.entities.filter((entity) => entity.cardId === "goblins" && entity.team === "blue");
  for (const goblin of goblins) {
    const image = mirrored.entities.find((entity) => Math.abs(entity.x - (18 - goblin.x)) < 1e-9 && entity.y === goblin.y);
    assert.ok(image, `no image for ${goblin.id}`);
    assert.notEqual(image.id, goblin.id);
  }
});

test("the opening state is its own mirror, so the opener is a symmetric decision", () => {
  const engine = createProductionEngine({ seed: 4 });
  for (const actor of ["blue", "red"]) {
    const observation = buildEdgerV2Observation({ engine, actor });
    const mirrored = buildEdgerV2Observation({ engine: engineView(mirrorState(engine.state)), actor });
    assert.deepEqual(Array.from(mirrored.board), Array.from(observation.board));
    assert.deepEqual(Array.from(mirrored.global), Array.from(observation.global));
  }
});

test("the observation of M(s) is built from the reflected state; a column reversal displaces the king towers", () => {
  for (const ticks of [1, 120, 400]) {
    const engine = playOut(31, BUSY, ticks);
    for (const actor of ["blue", "red"]) {
      const observation = buildEdgerV2Observation({ engine, actor });
      const mirroredObservation = buildEdgerV2Observation({ engine: engineView(mirrorState(engine.state)), actor });
      const contract = observationContract({ observation, mirroredObservation, state: engine.state, actor });
      assert.equal(contract.global_mismatches, 0);
      assert.equal(contract.cells_outside, 0);
      // Both king towers (x = 9) differ, in column 9 and column 8.
      assert.equal(contract.exempt_cells_differing, 4);
    }
  }
  // At the opening, M(s) = s, yet the reversed tensor moves the red king
  // (canonical row 3 for red) from column 9 to column 8.
  const engine = createProductionEngine({ seed: 4 });
  const observation = buildEdgerV2Observation({ engine, actor: "red" });
  const reversed = reflectObservationTensor(observation);
  const ownTower = (obs, row, column) => obs.board[(row * 18 + column) * 24 + 2];
  assert.equal(ownTower(observation, 3, 9), 1);
  assert.equal(ownTower(reversed, 3, 9), 0);
  assert.equal(ownTower(reversed, 3, 8), 1);
});

test("legal tiles of M(s) are the mirrored legal tiles of s, pockets included", () => {
  const engine = playOut(31, BUSY, 160);
  engine.state.entities.find((entity) => entity.id === "red_crown_left").hp = 0;
  engine.state.elixir.blue.elixir = 10;
  const legal = enumerateLegalCardActions({ engine, actor: "blue", model });
  const mirrored = enumerateLegalCardActions({ engine: engineView(mirrorState(engine.state)), actor: "blue", model });
  assert.equal(legalMirrorMismatches(legal, mirrored), 0);
  // The pocket is in the destroyed tower's lane on each board.
  const troop = engine.getHand("blue").find((cardId) => ["giant", "knight", "archers", "mini_pekka", "musketeer", "goblins"].includes(cardId));
  const has = (actions, x) => actions.some((action) => action.cardId === troop && action.x === x && action.y === 10.5);
  assert.ok(has(legal, 3.5) && !has(legal, 14.5));
  assert.ok(has(mirrored, 14.5) && !has(mirrored, 3.5));
  assert.ok(legalMirrorMismatches(legal, legal) > 0, "a pocket state's legal tiles are not their own mirror");
});

test("one step commutes with M in open play; the bridge-corner clamp is a listed exception", () => {
  // A knight on the bridge line walks straight: no tie rule fires.
  const straight = playOut(9, [play(1, "blue", "knight", 3.5, 20.5)], 1);
  for (let tick = 0; tick < 120; tick += 1) {
    const stepped = engineFromState(mirrorState(straight.state));
    straight.step([]);
    stepped.step([]);
    assert.equal(snapshotDistance(fidelitySnapshot(mirrorState(straight.state)), fidelitySnapshot(stepped.state)), 0,
      `straight walk diverged at tick ${straight.state.tick}`);
  }
  // A Mini PEKKA from the outer corner reaches the bridge corner, where
  // clampGroundPosition tries its offsets west first: the step stops
  // commuting there.
  const corner = playOut(5, [play(1, "blue", "mini_pekka", 17.5, 17.5)], 1);
  let divergedAt = null;
  for (let tick = 0; tick < 120 && divergedAt === null; tick += 1) {
    const stepped = engineFromState(mirrorState(corner.state));
    corner.step([]);
    stepped.step([]);
    if (snapshotDistance(fidelitySnapshot(mirrorState(corner.state)), fidelitySnapshot(stepped.state)) > 1e-6) {
      divergedAt = corner.state.tick;
    }
  }
  assert.equal(divergedAt, 47);
  const pekka = corner.state.entities.find((entity) => entity.cardId === "mini_pekka");
  assert.ok(Math.abs(pekka.x - 15.5) < 0.05 && Math.abs(pekka.y - 17) < 0.5, "the divergence is at the bridge corner");
});

function recordedGame(seed, actions, maxTicks = 6040) {
  const engine = createProductionEngine({ seed });
  const snapshots = new Map();
  while (engine.state.tick < maxTicks && !engine.getMatchResult()) {
    snapshots.set(engine.state.tick, fidelitySnapshot(mirrorState(engine.state)));
    engine.step(actions.filter((action) => action.tick === engine.state.tick + 1));
    if (engine.shouldStartOvertime()) {
      engine.setOvertime(true);
    }
  }
  return {
    seed,
    actions,
    snapshots,
    finalSnapshot: fidelitySnapshot(mirrorState(engine.state)),
    recordedPlays: engine.state.replay.events.filter((event) => event.type === "card_played"),
    maxTicks,
  };
}

test("a mirrored replay is faithful when no tie rule fires, and reports where it diverges", () => {
  const faithful = replayMirroredGame(recordedGame(9, [play(1, "blue", "knight", 3.5, 20.5)], 400));
  assert.equal(faithful.faithful, false, "the game has no result by tick 400");
  assert.equal(faithful.plays_accepted, true);
  assert.equal(faithful.first_exact_divergence_tick, null);
  assert.equal(faithful.decisions_exact, faithful.decisions_checked);
  assert.equal(faithful.final_exact, true);

  const corner = replayMirroredGame(recordedGame(5, [play(1, "blue", "mini_pekka", 17.5, 17.5)], 400));
  assert.equal(corner.first_exact_divergence_tick, 47);
  assert.equal(corner.decisions_exact, 47);
  assert.equal(corner.plays_accepted, true);
  assert.equal(corner.faithful, false);

  // A mirrored play the engine refuses (no elixir left) breaks acceptance.
  const recorded = recordedGame(9, [play(1, "blue", "knight", 3.5, 20.5)], 50);
  recorded.actions = [...recorded.actions, play(2, "blue", "giant", 3.5, 20.5)];
  assert.equal(replayMirroredGame(recorded).plays_accepted, true, "both games refuse the giant");
  recorded.recordedPlays = [...recorded.recordedPlays, { tick: 2, actor: "blue", card_id: "giant", x: 3.5, y: 20.5 }];
  assert.equal(replayMirroredGame(recorded).plays_accepted, false);
});

test("lanes, split deployments, strata, responses and mirror classes", () => {
  const knight = (x, y = 10.5) => ({ type: "PLAY_CARD", cardId: "knight", x, y });
  const goblins = (x, y = 10.5) => ({ type: "PLAY_CARD", cardId: "goblins", x, y });
  assert.equal(playLane("red", knight(8.5)), "W");
  assert.equal(playLane("red", knight(9.5)), "E");
  assert.equal(playLane("blue", knight(8.5, 21.5)), "E");
  assert.equal(playLane("red", goblins(8.5)), "split");
  assert.equal(playLane("red", goblins(9.5)), "split");
  assert.equal(playLane("red", goblins(7.5)), "W");
  assert.equal(mirrorClass({ actor: "red", own: knight(3.5), ownDelay: 5, mirrored: knight(14.5), mirroredDelay: 5 }), "exact");
  assert.equal(mirrorClass({ actor: "red", own: knight(3.5), ownDelay: 5, mirrored: knight(14.5), mirroredDelay: 6 }), "follow");
  assert.equal(mirrorClass({ actor: "red", own: knight(3.5), ownDelay: 5, mirrored: knight(12.5, 6.5), mirroredDelay: 5 }), "follow");
  assert.equal(mirrorClass({ actor: "red", own: knight(3.5), ownDelay: 5, mirrored: knight(2.5), mirroredDelay: 5 }), "stay");
  assert.equal(mirrorClass({ actor: "red", own: goblins(8.5), ownDelay: 5, mirrored: goblins(9.5), mirroredDelay: 5 }), "split");
  assert.equal(mirrorClass({ actor: "red", own: knight(3.5), ownDelay: 5, mirrored: goblins(3.5), mirroredDelay: 5 }), "card_stay");
  assert.equal(mirrorClass({ actor: "red", own: knight(3.5), ownDelay: 5, mirrored: goblins(14.5), mirroredDelay: 5 }), "card_follow");
  assert.equal(mirrorClass({ actor: "red", own: knight(3.5), ownDelay: 5, mirrored: goblins(8.5), mirroredDelay: 5 }), "card_split");
  assert.equal(mirrorClass({ actor: "red", own: knight(3.5), ownDelay: 5,
    mirrored: { type: "PLAY_CARD", cardId: "arrows", x: 3.5, y: 20.5 }, mirroredDelay: 5 }), "spell");
  assert.equal(mirrorClass({ actor: "red", own: knight(3.5), ownDelay: 5, mirrored: { type: "PASS" }, mirroredDelay: 5 }), "pass");

  const troop = (team, x, y) => ({ entity_type: "troop", team, x, y, hp: 100 });
  const towers = createProductionEngine({ seed: 1 }).state.entities;
  const situation = (troops) => decisionSituation({ entities: [...towers, ...troops] }, "red");
  assert.deepEqual(situation([]), { stratum: "other", threat: [], push: [] });
  assert.deepEqual(situation([troop("blue", 3.5, 12)]), { stratum: "threat", threat: ["W"], push: [] });
  assert.deepEqual(situation([troop("red", 14.5, 20)]), { stratum: "push", threat: [], push: ["E"] });
  assert.deepEqual(situation([troop("blue", 3.5, 12), troop("red", 14.5, 20)]),
    { stratum: "competing", threat: ["W"], push: ["E"] });
  assert.equal(situation([troop("blue", 3.5, 12), troop("red", 3.5, 20)]).stratum, "threat");
  // Blue's canonical frame is turned: real x 3.5 is blue's canonical east.
  assert.deepEqual(decisionSituation({ entities: [...towers, troop("red", 3.5, 20)] }, "blue"),
    { stratum: "threat", threat: ["E"], push: [] });
  const damaged = towers.map((tower) => tower.id === "blue_crown_right" ? { ...tower, hp: 10 } : tower);
  assert.equal(decisionSituation({ entities: damaged }, "red").stratum, "towers");
  const competing = { stratum: "competing", threat: ["W"], push: ["E"] };
  assert.equal(playResponse(competing, "W"), "defend");
  assert.equal(playResponse(competing, "E"), "support");
  assert.equal(playResponse(competing, "split"), "split");
  assert.equal(playResponse({ stratum: "threat", threat: ["W"], push: [] }, "E"), "away");
  assert.equal(playResponse({ stratum: "push", threat: [], push: ["E"] }, "E"), "support");
  assert.equal(playResponse({ stratum: "push", threat: [], push: ["E"] }, "W"), "other_lane");
});

test("the gap's log-probability is the joint the collector records for a sampled draw", () => {
  const engine = playOut(31, BUSY, 160);
  for (const actor of ["blue", "red"]) {
    const legalActions = enumerateLegalCardActions({ engine, actor, model });
    const sampled = decideEdgerV2WithCadence({
      model, engine, actor, legalActions, cadence: LEARNED, sampler: { rng: createRng(5) },
    });
    const joint = jointLogProbability({
      model, observation: sampled.observation, actor, legalActions, action: sampled.action, delayTicks: sampled.delayTicks,
    });
    assert.ok(Math.abs(joint - sampled.logProbabilities.joint) < 1e-9, `${joint} vs ${sampled.logProbabilities.joint}`);
  }
  // The slot permutation changes only the slot globals.
  const permuted = buildEdgerV2Observation({ engine: engineView(slotPermutedState(engine.state)), actor: "red" });
  const own = buildEdgerV2Observation({ engine, actor: "red" });
  assert.deepEqual(Array.from(permuted.board), Array.from(own.board));
  const changed = Array.from(own.global).map((value, index) => (value !== permuted.global[index] ? index : -1))
    .filter((index) => index >= 0);
  assert.ok(changed.length > 0 && changed.every((index) => index >= 76 && index <= 83));
});

const matchArgs = (seed, candidateActor) => ({
  seed, candidateActor, model, cadence: LEARNED, opponentBotId: "aggressive", edgerBotModel: EDGER_RETIRED_V1_MODEL,
});

test("the probe leaves the game unchanged; a lane swap plays the same card on the mirrored tile or refuses", () => {
  const plain = runEdgerV2CadenceMatch(matchArgs(12, "red"));
  const probe = createLaneMirrorProbe({ model });
  const probed = runEdgerV2CadenceMatch({ ...matchArgs(12, "red"), probe });
  assert.equal(probed.action_stream_hash, plain.action_stream_hash);
  assert.equal(probed.final_state_hash, plain.final_state_hash);
  const { record } = probe;
  assert.equal(record.decisions, plain.stats.decisions);
  assert.equal(record.symmetric + record.asymmetric, record.decisions);
  assert.deepEqual(record.contract, { global_mismatches: 0, cells_outside: 0, exempt_cells_differing: record.contract.exempt_cells_differing, legal_mismatches: 0 });
  assert.equal(record.opener.symmetric, true);
  assert.ok(record.snapshots === undefined && probe.snapshots.size === record.decisions && probe.finalSnapshot !== null);
  const branches = uniqueBranches(record.branches);
  assert.ok(branches.length >= 2);
  assert.deepEqual(branches.flatMap((branch) => branch.families).sort(),
    Object.entries(record.branches).filter(([, value]) => value !== null).map(([family]) => family).sort());
  const branch = branches[0];
  const forced = {
    decision_index: branch.decision_index, tick: branch.tick, card_id: branch.card_id, x: branch.x, y: branch.y,
    delay_ticks: branch.delay_ticks, state_hash: branch.state_hash,
  };
  const swap = runEdgerV2CadenceMatch({ ...matchArgs(12, "red"), forcedLaneSwap: forced });
  assert.deepEqual(swap.forced_lane_swap, {
    decision_index: branch.decision_index,
    tick: branch.tick,
    card_id: branch.card_id,
    own_tile: { x: branch.x, y: branch.y },
    swap_tile: { x: 18 - branch.x, y: branch.y },
    delay_ticks: branch.delay_ticks,
    played: true,
  });
  assert.equal(swap.stats.illegal_attempts, 0);
  assert.notEqual(swap.action_stream_hash, plain.action_stream_hash);
  const refuse = (change, pattern) => assert.throws(
    () => runEdgerV2CadenceMatch({ ...matchArgs(12, "red"), forcedLaneSwap: { ...forced, ...change } }), pattern);
  refuse({ x: 18 - branch.x }, /lane swap branch diverged/);
  refuse({ delay_ticks: branch.delay_ticks + 1 }, /lane swap branch diverged/);
  refuse({ state_hash: "00000000" }, /lane swap branch diverged/);
  refuse({ tick: branch.tick + 1 }, /lane swap branch diverged/);
  refuse({ decision_index: 100000 }, /was never reached/);
  assert.throws(() => runEdgerV2CadenceMatch({ ...matchArgs(12, "red"), mode: "sample", forcedLaneSwap: forced }),
    /deterministic learned-cadence/);
  // The mirrored action of a recorded play.
  assert.deepEqual(mirrorAction({ type: "PLAY_CARD", cardId: "knight", x: 3.5, y: 10.5 }),
    { type: "PLAY_CARD", cardId: "knight", x: 14.5, y: 10.5 });
});

test("lane-mirror reproduces a model's evaluation, plays its branches, and fails closed", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "edger-lane-mirror-"));
  try {
    const seedsPath = path.join(directory, "seeds.json");
    const evaluationPath = path.join(directory, "aggressive.json");
    fs.writeFileSync(seedsPath, JSON.stringify({ schema_version: "edger_v2_cadence_seed_plan_v1", development: [12, 13], probe: [], training: [] }));
    const cli = (...args) => spawnSync(process.execPath, [path.join(ROOT, "scripts", "edger-v2-cadence-experiment.mjs"), ...args],
      { cwd: ROOT, encoding: "utf8" });
    const evaluated = cli("evaluate", "--model", MODEL_PATH, "--cadence", LEARNED, "--opponent", "aggressive", "--pairs", "2",
      "--workers", "2", "--seeds", seedsPath, "--seed-set", "development", "--out", evaluationPath);
    assert.equal(evaluated.status, 0, evaluated.stderr);
    const out = path.join(directory, "mirror.json");
    const run = cli("lane-mirror", "--model", MODEL_PATH, "--evaluations", evaluationPath, "--workers", "2", "--out", out);
    assert.equal(run.status, 0, run.stderr);
    const report = JSON.parse(fs.readFileSync(out, "utf8"));
    assert.equal(report.schema_version, "edger_v2_lane_mirror_v1");
    assert.equal(report.instrument.failed, false);
    assert.equal(report.games.length, 4);
    for (const game of report.games) {
      assert.equal(game.identity, true);
      assert.equal(typeof game.fidelity.faithful, "boolean");
      assert.equal(typeof game.mirror.opener.opponent_swap_changed, "boolean");
      assert.ok(game.branches.length >= 1);
      for (const branch of game.branches) {
        assert.equal(branch.delta, game.own.candidate_point - branch.swap.candidate_point);
        assert.equal(branch.state_hash, undefined);
        assert.ok(branch.families.length >= 1);
      }
    }
    // The opener's opponent-hand read uses the other game on the same side.
    const blue = report.games.filter((game) => game.candidate_actor === "blue");
    assert.deepEqual(blue.map((game) => game.seed).sort(), [12, 13]);

    const tampered = JSON.parse(fs.readFileSync(evaluationPath, "utf8"));
    tampered.results[0].final_state_hash = "0".repeat(8);
    fs.writeFileSync(evaluationPath, JSON.stringify(tampered));
    const refused = cli("lane-mirror", "--model", MODEL_PATH, "--evaluations", evaluationPath, "--workers", "2", "--out", out);
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /lane mirror instrument failure: \{"identity":1/);
    const failed = JSON.parse(fs.readFileSync(out, "utf8"));
    assert.equal(failed.instrument.failed, true);
    assert.equal(failed.games[0].fidelity, null);
    assert.deepEqual(failed.games[0].branches, []);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
