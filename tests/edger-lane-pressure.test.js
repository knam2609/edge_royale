// Sixteenth comparison, Stage 1 tooling
// (docs/EDGER_LANE_ROBUSTNESS_COMPARISON.md): the lane-pressure opponents,
// their log and sampled evaluation.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { validateEdgerV2PolicyModel } from "../src/ai/v2/policy.js";
import { getCard } from "../src/sim/cards.js";
import { createProductionEngine } from "../src/sim/productionMatch.js";
import { createRng } from "../src/sim/random.js";
import { EDGER_V2_CADENCES, runEdgerV2CadenceMatch } from "../scripts/edger-v2-cadence-core.mjs";
import { LANE_ROBUSTNESS_SEED_PLAN_SCHEMA, selectEvaluationSeeds } from "../scripts/edger-v2-cadence-experiment.mjs";
import { runCadenceSpec } from "../scripts/edger-v2-cadence-worker.mjs";
import { createMirrorOpponent, createOpponentLog } from "../scripts/edger-exploitability.mjs";
import { EDGER_RETIRED_V1_MODEL } from "../scripts/edger-harness-opponents.mjs";
import {
  LANE_PRESSURE_HABITS,
  LANE_PRESSURE_WINDOW_TICKS,
  createLanePressureLog,
  createLanePressureOpponent,
  createTroopLedger,
  neglectedLane,
  parseLanePressureOpponent,
} from "../scripts/edger-lane-pressure.mjs";

const { LEARNED } = EDGER_V2_CADENCES;
const BASES = Object.keys(LANE_PRESSURE_HABITS);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const C3_PATH = path.join(ROOT, "artifacts", "edger-training", "promoted", "edger_policy_current.json");
// Games use a variant with a changed card head, never c3 itself.
const variantRecord = JSON.parse(fs.readFileSync(C3_PATH, "utf8"));
variantRecord.model_id = "test-variant-not-c3";
variantRecord.weights.card_head.bias = variantRecord.weights.card_head.bias.map((value, index) => value + (index % 3) - 1);
const variant = validateEdgerV2PolicyModel(variantRecord);

const LEFT = 3.5;
const RIGHT = 14.5;
const event = (tick, cardId, x, actor = "red") => ({ type: "card_played", tick, actor, card_id: cardId, x, y: 10.5 });

function game(opponentBotId, { seed = 77, candidateActor = "red", mode = "deterministic", probe = null } = {}) {
  return runEdgerV2CadenceMatch({
    seed, candidateActor, model: variant, cadence: LEARNED, opponentBotId, edgerBotModel: EDGER_RETIRED_V1_MODEL, mode, probe,
    mirrorOpponent: parseLanePressureOpponent(opponentBotId)
      ? createLanePressureOpponent({ opponentId: opponentBotId, edgerBotModel: EDGER_RETIRED_V1_MODEL })
      : null,
  });
}

// The aim after each given tick, for a scripted list of learner plays.
function aims(opponentId, events, ticks) {
  const opponent = createLanePressureOpponent({ opponentId, edgerBotModel: EDGER_RETIRED_V1_MODEL });
  const engine = createProductionEngine({ seed: 5 });
  engine.state.elixir.blue.elixir = 0;
  const seen = ticks.map((tick) => {
    engine.state.tick = tick;
    engine.state.replay.events = events.filter((item) => item.tick <= tick);
    opponent.decide({ engine, actor: "blue", rng: createRng(1) });
    return opponent.aim();
  });
  return { seen, stats: opponent.stats };
}

test("a lane-pressure id names one of the two training bots", () => {
  assert.equal(parseLanePressureOpponent("edger"), null);
  assert.equal(parseLanePressureOpponent("mirror:edger"), null);
  assert.deepEqual(parseLanePressureOpponent("press:edger"), { base: "edger", target: "neglected" });
  assert.deepEqual(parseLanePressureOpponent("press-busy:edger_heuristic"), { base: "edger_heuristic", target: "busy" });
  assert.deepEqual(parseLanePressureOpponent("press-off:edger"), { base: "edger", target: "off" });
  for (const id of ["press:", "press:aggressive", "press:mirror:edger", "press-other:edger", "press:toString"]) {
    assert.throws(() => parseLanePressureOpponent(id), /a lane-pressure opponent is/);
  }
  const args = { seed: 1, candidateActor: "red", model: variant, cadence: LEARNED };
  const press = createLanePressureOpponent({ opponentId: "press:edger" });
  assert.throws(() => runEdgerV2CadenceMatch({ ...args, opponentBotId: "press:edger" }), /do not match/);
  assert.throws(() => runEdgerV2CadenceMatch({ ...args, opponentBotId: "press-busy:edger", mirrorOpponent: press }), /do not match/);
  assert.throws(() => runEdgerV2CadenceMatch({ ...args, opponentBotId: "edger", mirrorOpponent: press }), /do not match/);
});

test("investment counts full troop cost by the tile's real lane, inside the window only, and no spells", () => {
  const ledger = createTroopLedger("red");
  const events = [event(10, "giant", LEFT), event(20, "arrows", RIGHT), event(30, "goblins", RIGHT), event(40, "knight", LEFT, "blue")];
  ledger.update(events);
  events.push(event(610, "archers", RIGHT));
  ledger.update(events);
  assert.deepEqual(ledger.troops.map((troop) => troop.card_id), ["giant", "goblins", "archers"]);
  assert.deepEqual(ledger.invested(-Infinity, Infinity), { left: 5, right: 5 });
  // (after, through]: the start is open and the end is closed.
  assert.deepEqual(ledger.invested(10, 610), { left: 0, right: 5 });
  assert.deepEqual(ledger.invested(9, 609), { left: 5, right: 2 });
  assert.equal(neglectedLane({ left: 5, right: 2 }), "right");
  assert.equal(neglectedLane({ left: 0, right: 2 }), "left");
  assert.equal(neglectedLane({ left: 3, right: 3 }), null);
});

test("the aim is set at the first troop, read every 600 ticks after it, and kept on a tie", () => {
  assert.equal(LANE_PRESSURE_WINDOW_TICKS, 600);
  const events = [
    event(5, "arrows", RIGHT), // a spell sets nothing
    event(101, "knight", LEFT), // t0 = 101: neglected = right
    event(300, "giant", RIGHT), // seen only at the read at 701
    event(1301, "giant", LEFT), // the read at 1301 covers (701, 1301]
    event(1400, "giant", RIGHT),
    event(1500, "goblins", LEFT), // 1901: left 2 (1301 is outside), right 5
  ];
  const ticks = [50, 100, 101, 300, 700, 701, 1300, 1301, 1900, 1901, 2501, 3101];
  const press = aims("press:edger", events, ticks);
  assert.deepEqual(press.seen,
    [null, null, "right", "right", "right", "left", "left", "right", "right", "left", "left", "left"]);
  // Reads at 101, 701, 1301, 1901, 2501 and 3101; the last two are level.
  assert.deepEqual([press.stats.reads, press.stats.level_reads, press.stats.aim_changes], [6, 2, 3]);
  // The busy version aims at the other lane at every read.
  assert.deepEqual(aims("press-busy:edger", events, ticks).seen,
    press.seen.map((lane) => (lane === null ? null : lane === "left" ? "right" : "left")));
  // The reads do not depend on when the bot decides.
  assert.deepEqual(aims("press:edger", events, [3101]).stats.aim_changes, press.stats.aim_changes);
  // Without a troop there is never an aim.
  assert.deepEqual(aims("press:edger", [event(5, "fireball", LEFT)], [600, 4000]).seen, [null, null]);
});

test("the bot is mirrored exactly while its aim is not its habitual lane", () => {
  let mirroredPlays = 0;
  for (const base of BASES) {
    for (const [x, target, mirrored] of [
      [LEFT, "press:", true], [RIGHT, "press:", false], [LEFT, "press-busy:", false], [RIGHT, "press-busy:", true],
      [LEFT, "press-off:", false], [RIGHT, "press-off:", false],
    ]) {
      const engine = createProductionEngine({ seed: 31 });
      while (engine.state.tick < 160) {
        engine.step([]);
      }
      const troop = engine.getHand("red").find((cardId) => getCard(cardId).type === "troop" && getCard(cardId).cost <= 5);
      engine.step([{ tick: 161, type: "PLAY_CARD", actor: "red", cardId: troop, x, y: 10.5 }]);
      const decide = (opponent) => opponent.decide({ engine, actor: "blue", rng: createRng(9) });
      const press = createLanePressureOpponent({ opponentId: `${target}${base}`, edgerBotModel: EDGER_RETIRED_V1_MODEL });
      const reference = createMirrorOpponent({
        opponentId: `mirror:${mirrored ? "" : "mirror:"}${base}`, edgerBotModel: EDGER_RETIRED_V1_MODEL,
      });
      const before = engine.getStateHash();
      const chosen = decide(press);
      assert.deepEqual(chosen, decide(reference), `${target}${base} ${x}`);
      assert.equal(engine.getStateHash(), before);
      assert.deepEqual([press.stats.decisions, press.stats.mirrored_decisions, press.stats.illegal_attempts], [1, mirrored ? 1 : 0, 0]);
      mirroredPlays += mirrored && chosen !== null ? 1 : 0;
    }
  }
  assert.ok(mirroredPlays > 0);
});

test("switched off, the wrapper plays the ordinary bot's games exactly, sampled or not", () => {
  for (const base of BASES) {
    for (const candidateActor of ["blue", "red"]) {
      for (const mode of ["deterministic", "sample"]) {
        const plain = game(base, { candidateActor, mode });
        const off = game(`press-off:${base}`, { candidateActor, mode });
        assert.equal(off.action_stream_hash, plain.action_stream_hash);
        assert.equal(off.final_state_hash, plain.final_state_hash);
        assert.equal(off.stats.lane_pressure_opponent.illegal_attempts, 0);
        assert.ok(off.stats.lane_pressure_opponent.reads > 0);
        assert.equal(plain.stats.lane_pressure_opponent, undefined);
      }
    }
  }
});

test("pressure games are legal and repeatable, and the log only reads them", () => {
  for (const base of BASES) {
    for (const target of ["press:", "press-busy:"]) {
      const probe = createLanePressureLog({ candidateActor: "red" });
      const logged = game(`${target}${base}`, { mode: "sample", probe });
      const bare = game(`${target}${base}`, { mode: "sample" });
      assert.equal(logged.action_stream_hash, bare.action_stream_hash);
      assert.equal(logged.final_state_hash, bare.final_state_hash);
      assert.equal(logged.stats.lane_pressure_opponent.illegal_attempts, 0);
      assert.ok(logged.stats.lane_pressure_opponent.mirrored_decisions > 0);
      // Every arrival is classified once, and the inner log is the old one.
      const { attack } = probe.opponentLog;
      const arrived = Object.values(probe.record.arrivals).reduce((sum, value) => sum + value, 0);
      assert.ok(Math.abs(arrived - (attack.opponent.left + attack.opponent.right + attack.opponent.centre)) < 1e-9);
      const old = createOpponentLog({ candidateActor: "red" });
      game(`${target}${base}`, { mode: "sample", probe: old });
      assert.deepEqual(probe.opponentLog, old.record);
      assert.equal(typeof probe.record.first_troop.tick, "number");
    }
  }
});

test("an arrival is judged by the candidate's investment over the 600 ticks up to it", () => {
  const log = createLanePressureLog({ candidateActor: "red" });
  const troop = (id, x) => ({ id, team: "blue", cardId: "knight", entity_type: "troop", x, y: 15, hp: 10 });
  const step = (tick, entities, events) => log.step({
    engine: { state: { tick, entities, elixir: {}, replay: { events } } },
  });
  const events = [];
  step(50, [troop("a", LEFT)], events); // no investment yet: level
  events.push(event(100, "giant", LEFT));
  step(100, [troop("b", RIGHT)], events); // neglected lane
  step(699, [troop("c", LEFT)], events); // busy lane, tick 100 still inside
  step(700, [troop("d", LEFT)], events); // tick 100 is outside: level
  step(701, [troop("e", 9)], events);
  assert.deepEqual(log.record.arrivals, { neglected: 3, busy: 3, level: 6, centre: 3 });
});

test("a sampled evaluation plays the training rollout's games, and only evaluations may use the tooling", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "edger-lane-pressure-"));
  try {
    const modelPath = path.join(dir, "variant.json");
    fs.writeFileSync(modelPath, JSON.stringify(variantRecord));
    const spec = { spec_id: 0, pair_id: "pair-0", seed: 91, candidate_actor: "blue", model_path: modelPath, cadence: LEARNED, opponent: "edger" };
    const collected = runCadenceSpec({ ...spec, kind: "collect", episode_id: "e", out_dir: dir, model_sha256: "x" });
    const sampled = runCadenceSpec({ ...spec, kind: "evaluate", sampled: true });
    const deterministic = runCadenceSpec({ ...spec, kind: "evaluate" });
    assert.equal(sampled.action_stream_hash, collected.action_stream_hash);
    assert.equal(sampled.final_state_hash, collected.final_state_hash);
    assert.equal(sampled.mode, "sample");
    assert.equal(deterministic.mode, "deterministic");
    assert.notEqual(sampled.action_stream_hash, deterministic.action_stream_hash);
    for (const extra of [{ opponent: "press:edger" }, { lane_pressure_log: true }, { sampled: true }]) {
      assert.throws(() => runCadenceSpec({ ...spec, kind: "probe", probe_stride: 1, ...extra }), /for evaluate specs only/);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the evaluate command records the pressure bot, its log and sampled play", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "edger-lane-pressure-"));
  try {
    const plan = { schema_version: LANE_ROBUSTNESS_SEED_PLAN_SCHEMA, lane_robustness: [1_900_000_001] };
    assert.deepEqual(selectEvaluationSeeds(plan, { set: "lane_robustness", pairs: 1 }), plan.lane_robustness);
    const modelPath = path.join(dir, "variant.json");
    const seeds = path.join(dir, "seeds.json");
    fs.writeFileSync(modelPath, JSON.stringify(variantRecord));
    fs.writeFileSync(seeds, JSON.stringify(plan));
    const run = (opponent, out, ...extra) => spawnSync(process.execPath, [
      path.join(ROOT, "scripts", "edger-v2-cadence-experiment.mjs"), "evaluate", "--seeds", seeds, "--seed-set", "lane_robustness",
      "--pairs", "1", "--cadence", "learned", "--model", modelPath, "--opponent", opponent, "--workers", "2", "--out", out, ...extra,
    ], { encoding: "utf8" });
    const out = path.join(dir, "press.json");
    const result = run("press:edger", out, "--sampled", "--lane-pressure-log");
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(fs.readFileSync(out, "utf8"));
    assert.deepEqual(report.lane_pressure_opponent, { base: "edger", target: "neglected" });
    assert.deepEqual([report.sampled, report.sampling_temperature, report.deterministic_choices, report.lane_pressure_log], [true, 1, false, true]);
    for (const entry of report.results) {
      assert.equal(entry.mode, "sample");
      assert.equal(entry.lane_pressure_log.schema_version, "edger_lane_pressure_log_v1");
      assert.equal(entry.opponent_log.schema_version, "edger_opponent_log_v1");
    }
    // Without the options a report has none of the new keys.
    const plain = path.join(dir, "plain.json");
    assert.equal(run("edger", plain).status, 0);
    const plainReport = JSON.parse(fs.readFileSync(plain, "utf8"));
    assert.equal(plainReport.deterministic_choices, true);
    for (const key of ["sampled", "sampling_temperature", "lane_pressure_log", "lane_pressure_opponent"]) {
      assert.equal(key in plainReport, false);
    }
    const refused = run("press:aggressive", path.join(dir, "refused.json"));
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /a lane-pressure opponent is/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
