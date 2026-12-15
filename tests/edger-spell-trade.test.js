// The twelfth comparison's spell trade term (docs/EDGER_CARD_VALUE_COMPARISON.md):
// training-only, w x (V - cost) / 75 on each of the candidate's Arrows and
// Fireball rows, with returns following from the rewards.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { EDGER_V2_CARD_ACTIONS } from "../src/ai/v2/observation.js";
import { createEdgerV2BootstrapModel, validateEdgerV2PolicyModel } from "../src/ai/v2/policy.js";
import { createProductionEngine } from "../src/sim/productionMatch.js";
import { createRng } from "../src/sim/random.js";
import { CARD_STATS } from "../src/sim/stats.js";
import {
  EDGER_V2_CADENCE_PER_TICK_GAMMA,
  assertSpellTradeWeight,
  assignDecisionRewards,
  encodeCadenceEpisode,
  runEdgerV2CadenceMatch,
  spellTradeRecord,
  spellTradeRowTerms,
  spellTradeTerm,
} from "../scripts/edger-v2-cadence-core.mjs";
import {
  readCadenceEpisode,
  spellTradeIterationZeroCheck,
  spellTradeReturnChanges,
  spellTradeWeightRecord,
  summarizeSpellTrade,
} from "../scripts/edger-v2-cadence-experiment.mjs";
import { spawnNativePython } from "../scripts/python-runtime.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GAMMA = EDGER_V2_CADENCE_PER_TICK_GAMMA;

// A random policy biased toward Arrows and Fireball, so sampled games cast.
function spellModel(seed, bias = 3) {
  const model = createEdgerV2BootstrapModel({ modelId: `spell-trade-test-${seed}` });
  const rng = createRng(seed);
  const fill = (values) => {
    for (let index = 0; index < values.length; index += 1) {
      values[index] = (rng() * 2 - 1) * 0.35;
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
  for (const spellId of ["arrows", "fireball"]) {
    model.weights.card_head.bias[EDGER_V2_CARD_ACTIONS.indexOf(spellId)] += bias;
  }
  return validateEdgerV2PolicyModel(model);
}

// [match seed, candidate, model seed]; 9016's last Fireball is still in the
// air when the king tower falls.
const GAMES = [[9001, "blue", 1], [9003, "blue", 3], [9016, "red", 16]];

function gameOptions([seed, candidateActor, modelSeed]) {
  return {
    seed,
    candidateActor,
    model: spellModel(modelSeed),
    cadence: "learned",
    opponentBotId: "edger_heuristic",
    mode: "sample",
    recordRows: true,
  };
}

function withoutRewards(row) {
  const { reward, discounted_return: discountedReturn, ...rest } = row;
  return rest;
}

test("the term is w x (V - cost) / 75, an unlanded cast counts V = 0, and weights are parsed strictly", () => {
  assert.equal(spellTradeTerm(1, 5, "arrows"), 2 / 75);
  assert.equal(spellTradeTerm(10, 1, "arrows"), -20 / 75);
  assert.equal(spellTradeTerm(3, 4, "fireball"), 0);
  const casts = [
    { row_index: 1, tick: 30, card_id: "arrows", effect_id: "e1", resolve_tick: 46, landed: true, impact_tick: 46,
      troops_hit: 3, troop_value: 5, tower_damage: 93 },
    { row_index: 3, tick: 90, card_id: "fireball", effect_id: "e2", resolve_tick: 120, landed: false, impact_tick: null,
      troops_hit: 0, troop_value: 0, tower_damage: 0 },
  ];
  assert.deepEqual(spellTradeRowTerms({ weight: 3, casts, rows: 5 }), [0, 3 * 2 / 75, 0, 3 * -4 / 75, 0]);
  assert.equal(casts[1].term, 3 * -4 / 75, "an unlanded Fireball earns -w x 4 / 75");
  const record = spellTradeRecord({ weight: 3, casts });
  assert.equal(record.weight, 3);
  assert.equal(record.term_sum, 3 * 2 / 75 + 3 * -4 / 75);
  assert.deepEqual(record.by_spell.arrows, { casts: 1, landed: 1, good: 1, troop_value: 5, tower_damage: 93, term: 6 / 75 });
  assert.deepEqual(record.by_spell.fireball, { casts: 1, landed: 0, good: 0, troop_value: 0, tower_damage: 0, term: -12 / 75 });
  assert.deepEqual(record.casts.map((cast) => cast.row_index), [1, 3]);
  // A good cast reaches the spell's cost; one below it is not good.
  const edge = spellTradeRecord({ weight: 1, casts: [
    { ...casts[0], troop_value: 3, term: 0 }, { ...casts[0], row_index: 2, troop_value: 2.999, term: 0 },
  ] });
  assert.equal(edge.by_spell.arrows.good, 1);

  assert.throws(() => spellTradeRowTerms({ weight: 1, casts: [casts[0], { ...casts[0] }], rows: 5 }), /not a distinct row/);
  assert.throws(() => spellTradeRowTerms({ weight: 1, casts: [{ ...casts[0], row_index: 5 }], rows: 5 }), /not a distinct row/);
  assert.throws(() => spellTradeRowTerms({ weight: 1, casts: [{ ...casts[0], card_id: "giant" }], rows: 5 }), /not a spell trade spell/);
  for (const weight of [-1, Number.NaN, Infinity, "1", null]) {
    assert.throws(() => assertSpellTradeWeight(weight), /invalid spell trade weight/, String(weight));
  }
  assert.equal(spellTradeWeightRecord(undefined), null);
  assert.equal(spellTradeWeightRecord("0"), null, "weight 0 is recorded by omission");
  assert.equal(spellTradeWeightRecord("3"), 3);
  assert.equal(spellTradeWeightRecord("0.5"), 0.5);
  assert.throws(() => spellTradeWeightRecord(true), /needs one value/);
  assert.throws(() => spellTradeWeightRecord(["1", "3"]), /needs one value/);
  for (const value of ["-1", "x", "", " ", "Infinity", "NaN"]) {
    assert.throws(() => spellTradeWeightRecord(value), /must be a non-negative number/, value);
  }
  assert.throws(() => runEdgerV2CadenceMatch({ ...gameOptions(GAMES[0]), recordRows: false, spellTradeWeight: 1 }),
    /needs recordRows/);
});

test("a term changes only its row's reward, and returns carry it to every earlier row by the discount recursion", () => {
  const ticks = [1, 21, 22, 60, 61, 200];
  const rows = () => ticks.map((tick, index) => ({ tick, potential: 0.01 * ((index * 7) % 5) - 0.02 }));
  const options = { finalPotential: 0.05, result: { tick: 250, winner: "red" }, actor: "red" };
  const base = assignDecisionRewards({ rows: rows(), ...options });
  assert.deepEqual(assignDecisionRewards({ rows: rows(), ...options, spellTradeTerms: null }), base,
    "no terms is the earlier rewards exactly");
  const terms = [0, 0.04, 0, -0.08, 0, 0];
  const shaped = assignDecisionRewards({ rows: rows(), ...options, spellTradeTerms: terms });
  const changes = spellTradeReturnChanges({ terms, ticks, resultTick: 250, perTickGamma: GAMMA });
  for (let index = 0; index < ticks.length; index += 1) {
    if (terms[index] === 0) {
      assert.equal(shaped[index].reward, base[index].reward, `row ${index} casts nothing`);
    } else {
      assert.ok(Math.abs(shaped[index].reward - base[index].reward - terms[index]) <= 1e-15, `row ${index}`);
    }
    assert.ok(Math.abs(shaped[index].discounted_return - base[index].discounted_return - changes[index]) <= 1e-15,
      `row ${index}`);
  }
  // Rows after the last cast keep their returns exactly.
  assert.deepEqual(shaped.slice(4), base.slice(4));
  // Earlier rows carry the later terms, discounted per tick: the draft's
  // "only the casting rows change" was wrong (owner correction, December 15).
  assert.ok(Math.abs(changes[0] - (GAMMA ** 20 * 0.04 + GAMMA ** 59 * -0.08)) <= 1e-15);
  assert.ok(Math.abs(changes[2] - GAMMA ** 38 * -0.08) <= 1e-15);
  assert.notEqual(shaped[0].discounted_return, base[0].discounted_return);
  assert.notEqual(shaped[2].discounted_return, base[2].discounted_return);
  // The interval is at least one tick, and the last row's runs to the end.
  assert.deepEqual(spellTradeReturnChanges({ terms: [0, 1], ticks: [5, 5], resultTick: 5, perTickGamma: 0.5 }), [0.5, 1]);
  assert.throws(() => assignDecisionRewards({ rows: rows(), ...options, spellTradeTerms: [0] }), /do not cover the rows/);
});

// The troop value of each of the candidate's spell impacts, recounted by
// replaying the match on a fresh engine: unit cost x min(hp, troop damage) /
// max hp at the hp before the step, lowered by earlier impacts in the step.
function recountImpactValues(match) {
  const engine = createProductionEngine({ seed: match.seed });
  const byTick = new Map();
  for (const action of match.replay.actions) {
    byTick.set(action.tick, [...(byTick.get(action.tick) ?? []), action]);
  }
  const values = new Map();
  while (!engine.getMatchResult()) {
    const tick = engine.state.tick + 1;
    const working = new Map(engine.state.entities.map((entity) => [entity.id, entity.hp]));
    const before = engine.state.replay.events.length;
    engine.step(byTick.get(tick) ?? []);
    if (engine.shouldStartOvertime()) {
      engine.setOvertime(true);
    }
    for (const event of engine.state.replay.events.slice(before)) {
      if (event.type !== "spell_impact") {
        continue;
      }
      const spell = CARD_STATS[event.source_spell];
      let value = 0;
      for (const id of event.impacted_entity_ids) {
        const entity = engine.state.entities.find((item) => item.id === id);
        const hp = working.get(id) ?? entity.maxHp;
        if (hp <= 0) {
          continue;
        }
        const damage = entity.entity_type === "tower" ? spell.tower_damage : spell.troop_damage;
        if (entity.entity_type !== "tower") {
          const card = CARD_STATS[entity.cardId];
          value += (card.cost / card.spawn_count) * Math.min(hp, damage) / entity.maxHp;
        }
        working.set(id, Math.max(0, hp - damage));
      }
      if (event.actor === match.candidate_actor) {
        values.set(event.effect_id, value);
      }
    }
  }
  assert.equal(engine.getStateHash(), match.final_state_hash);
  return values;
}

test("in matches the term changes rewards, not games, and pays each candidate cast w x (V - cost) / 75 at impact", () => {
  const weight = 3;
  const coverage = { good: 0, below_cost: 0, unlanded: 0, opponent_spells: 0, troop_rows: 0, pass_rows: 0, earlier_rows: 0 };
  const traded = [];
  for (const game of GAMES) {
    const plain = runEdgerV2CadenceMatch(gameOptions(game));
    const match = runEdgerV2CadenceMatch({ ...gameOptions(game), spellTradeWeight: weight, returnReplay: true });
    assert.equal(match.action_stream_hash, plain.action_stream_hash, "the term changes no game");
    assert.equal(match.final_state_hash, plain.final_state_hash);
    assert.equal("spell_trade" in plain, false, "weight 0 adds nothing to the result");
    const { inference_ms: _a, ...plainStats } = plain.stats;
    const { inference_ms: _b, ...tradedStats } = match.stats;
    assert.deepEqual(tradedStats, plainStats);
    assert.deepEqual(match.rows.map(withoutRewards), plain.rows.map(withoutRewards));
    traded.push(match);

    // Every candidate spell play is one cast on the row that chose it; the
    // opponent's spells are not.
    const values = recountImpactValues(match);
    const plays = match.replay.events.filter((event) => event.type === "card_played" && CARD_STATS[event.card_id].type === "spell");
    coverage.opponent_spells += plays.filter((event) => event.actor !== match.candidate_actor).length;
    const expected = plays.filter((event) => event.actor === match.candidate_actor).map((event) => {
      const rowIndex = match.rows.findIndex((row) => row.tick === event.tick);
      assert.equal(match.rows[rowIndex].action.cardId, event.card_id);
      const landed = values.has(event.effect_id);
      const value = landed ? values.get(event.effect_id) : 0;
      return { row_index: rowIndex, card_id: event.card_id, landed, value, term: weight * (value - CARD_STATS[event.card_id].cost) / 75 };
    });
    const casts = match.spell_trade.casts;
    assert.equal(match.spell_trade.weight, weight);
    assert.deepEqual(casts.map((cast) => [cast.row_index, cast.card_id, cast.landed]),
      expected.map((cast) => [cast.row_index, cast.card_id, cast.landed]));
    for (const [index, cast] of casts.entries()) {
      assert.ok(Math.abs(cast.troop_value - expected[index].value) <= 1e-12, `cast ${index} troop value`);
      assert.ok(Math.abs(cast.term - expected[index].term) <= 1e-12, `cast ${index} term`);
      const cost = CARD_STATS[cast.card_id].cost;
      coverage.unlanded += cast.landed ? 0 : 1;
      coverage.good += cast.landed && cast.troop_value >= cost ? 1 : 0;
      coverage.below_cost += cast.landed && cast.troop_value < cost ? 1 : 0;
    }
    assert.ok(Math.abs(match.spell_trade.term_sum - expected.reduce((sum, cast) => sum + cast.term, 0)) <= 1e-12);

    const terms = new Array(match.rows.length).fill(0);
    for (const cast of casts) {
      terms[cast.row_index] = cast.term;
    }
    const changes = spellTradeReturnChanges({
      terms, ticks: match.rows.map((row) => row.tick), resultTick: match.tick, perTickGamma: GAMMA,
    });
    for (const [index, row] of match.rows.entries()) {
      if (terms[index] === 0) {
        assert.equal(row.reward, plain.rows[index].reward, `row ${index}: troop plays and PASS earn no term`);
        coverage.troop_rows += row.card_index !== 0 ? 1 : 0;
        coverage.pass_rows += row.card_index === 0 ? 1 : 0;
        coverage.earlier_rows += changes[index] !== 0 ? 1 : 0;
      } else {
        assert.ok(Math.abs(row.reward - plain.rows[index].reward - terms[index]) <= 1e-12, `row ${index}`);
      }
      assert.ok(Math.abs(row.discounted_return - plain.rows[index].discounted_return - changes[index]) <= 1e-12, `row ${index}`);
    }
  }
  for (const [key, value] of Object.entries(coverage)) {
    assert.ok(value > 0, `fixture must cover ${key}`);
  }

  const summary = summarizeSpellTrade(traded);
  assert.equal(summary.weight, weight);
  assert.equal(summary.games, GAMES.length);
  const casts = traded.flatMap((match) => match.spell_trade.casts);
  for (const spellId of ["arrows", "fireball"]) {
    const own = casts.filter((cast) => cast.card_id === spellId);
    const landed = own.filter((cast) => cast.landed);
    const good = landed.filter((cast) => cast.troop_value >= CARD_STATS[spellId].cost);
    assert.deepEqual(
      [summary.by_spell[spellId].casts, summary.by_spell[spellId].landed, summary.by_spell[spellId].good],
      [own.length, landed.length, good.length],
    );
    assert.equal(summary.by_spell[spellId].good_per_game, good.length / GAMES.length);
  }
  assert.ok(Math.abs(summary.term_per_game - casts.reduce((sum, cast) => sum + cast.term, 0) / GAMES.length) <= 1e-12);
  assert.throws(() => summarizeSpellTrade([{}]), /needs a spell trade record/);
  assert.throws(() => summarizeSpellTrade([traded[0], { spell_trade: { ...traded[1].spell_trade, weight: 1 } }]), /mix spell trade weights/);
});

// Collections in the collector's format from in-process matches, for the
// iteration-0 check. `rewriteRows` changes the treatment's rows first.
function writeCollection(directory, name, matches, { weight = null, rewriteRows = null } = {}) {
  const episodesDir = path.join(directory, name);
  fs.mkdirSync(episodesDir, { recursive: true });
  const episodes = matches.map((match, index) => {
    const episodeId = `it0-pair${index}-${match.candidate_actor}`;
    const rows = rewriteRows ? rewriteRows(match) : match.rows;
    const { header, body } = encodeCadenceEpisode({
      rows,
      meta: {
        episode_id: episodeId,
        seed: match.seed,
        candidate_actor: match.candidate_actor,
        opponent: match.opponent,
        ...(weight !== null ? { spell_trade_weight: weight, spell_trade: match.spell_trade } : {}),
        cadence: match.cadence,
        result: { tick: match.tick, winner: match.winner, reason: match.reason, score: match.score },
      },
    });
    const headerPath = path.join(episodesDir, `${episodeId}.json`);
    fs.writeFileSync(path.join(episodesDir, `${episodeId}.bin`), body);
    fs.writeFileSync(headerPath, `${JSON.stringify(header)}\n`);
    return {
      match_index: index, episode_id: episodeId, header: headerPath, seed: match.seed,
      candidate_actor: match.candidate_actor, opponent: match.opponent, rows: rows.length,
      play_rows: rows.filter((row) => row.card_index !== 0).length, tick: match.tick,
      candidate_point: match.candidate_point, successful_deployments: match.stats.successful_deployments,
      action_stream_hash: match.action_stream_hash, final_state_hash: match.final_state_hash,
    };
  });
  const collectionPath = path.join(directory, `${name}.json`);
  fs.writeFileSync(collectionPath, JSON.stringify({
    schema_version: "edger_v2_cadence_collection_v1", iteration: 0, cadence: "learned",
    reward_version: "edger_potential_reward_v1", model_sha256: "m", sampling_temperature: 1,
    rows: episodes.reduce((sum, episode) => sum + episode.rows, 0),
    play_rows: episodes.reduce((sum, episode) => sum + episode.play_rows, 0),
    environment_ticks: episodes.reduce((sum, episode) => sum + episode.tick, 0),
    episodes,
    ...(weight !== null ? { spell_trade_weight: weight } : {}),
  }));
  return collectionPath;
}

test("the iteration-0 check passes the collector's term and fails the draft's rule and any other change", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "edger-spell-trade-check-"));
  try {
    const weight = 10;
    const plain = GAMES.slice(0, 2).map((game) => runEdgerV2CadenceMatch(gameOptions(game)));
    const traded = GAMES.slice(0, 2).map((game) => runEdgerV2CadenceMatch({ ...gameOptions(game), spellTradeWeight: weight }));
    const control = writeCollection(directory, "A", plain);
    const treatment = writeCollection(directory, "B", traded, { weight });
    const report = spellTradeIterationZeroCheck({ control, treatment });
    assert.deepEqual(report.problems, []);
    assert.equal(report.passed, true);
    assert.equal(report.episodes, 2);
    assert.equal(report.cast_rows, traded.reduce((sum, match) => sum + match.spell_trade.casts.length, 0));
    assert.ok(report.cast_rows > 0 && report.earlier_rows_with_later_terms > 0);
    assert.ok(report.max_reward_error <= 1e-12 && report.max_return_error <= 1e-12);
    const decoded = readCadenceEpisode(JSON.parse(fs.readFileSync(treatment, "utf8")).episodes[0].header);
    assert.deepEqual(Array.from(decoded.arrays.reward.values), traded[0].rows.map((row) => row.reward));

    // The draft's rule: only the casting rows' returns change.
    const draft = writeCollection(directory, "B-draft", traded, {
      weight,
      rewriteRows: (match) => {
        const control = plain.find((item) => item.seed === match.seed);
        return match.rows.map((row, index) => {
          const term = match.spell_trade.casts.find((cast) => cast.row_index === index)?.term ?? 0;
          return { ...row, discounted_return: control.rows[index].discounted_return + term };
        });
      },
    });
    const draftReport = spellTradeIterationZeroCheck({ control, treatment: draft });
    assert.equal(draftReport.passed, false);
    assert.ok(draftReport.problems.some((problem) => /returns differ from control \+ discounted terms/.test(problem)));

    // A reward change on a row that casts nothing.
    const stray = writeCollection(directory, "B-stray", traded, {
      weight,
      rewriteRows: (match) => match.rows.map((row, index) =>
        (index === match.rows.findIndex((item) => item.card_index === 0) ? { ...row, reward: row.reward + 1e-3 } : row)),
    });
    const strayReport = spellTradeIterationZeroCheck({ control, treatment: stray });
    assert.ok(strayReport.problems.some((problem) => /casts no spell, but its reward changed/.test(problem)));

    // Any other field, a missing weight, or a control with a weight fails.
    const moved = writeCollection(directory, "B-moved", traded, {
      weight,
      rewriteRows: (match) => match.rows.map((row, index) => (index === 0 ? { ...row, delay_ticks: row.delay_ticks === 1 ? 2 : 1 } : row)),
    });
    assert.ok(spellTradeIterationZeroCheck({ control, treatment: moved }).problems.some((problem) => /bodies differ in delay_ticks/.test(problem)));
    assert.ok(spellTradeIterationZeroCheck({ control, treatment: control }).problems
      .includes("the treatment collection records no spell trade weight > 0"));
    assert.ok(spellTradeIterationZeroCheck({ control: treatment, treatment }).problems
      .includes("the control collection records a spell trade weight"));
    fs.rmSync(path.join(directory, "B", "it0-pair0-blue.bin"));
    assert.throws(() => spellTradeIterationZeroCheck({ control, treatment }), /needs unpruned episode bodies/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("train-arm records a spell trade weight, passes the iteration-0 check, keeps it on resume, and at w = 0 trains as the plan arm", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "edger-spell-trade-arm-"));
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
    const experiment = path.join(ROOT, "scripts", "edger-v2-cadence-experiment.mjs");
    const trainArm = (work, iterations, extra) => spawnSync(process.execPath, [
      experiment, "train-arm", "--arm", path.basename(work), "--cadence", "learned", "--seeds", planPath,
      "--iterations", String(iterations), "--pairs-per-iteration", "1", "--workers", "2", "--torch-seed", "20260926",
      "--parent-checkpoint", initial, "--parent-model", initialModel, "--work-dir", work, ...extra,
    ], { cwd: ROOT, encoding: "utf8" });
    const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
    const checkpointRecord = (file) => JSON.parse(python(["-c", [
      "import json, torch",
      `c = torch.load(${JSON.stringify(file)}, map_location='cpu', weights_only=False)`,
      "print(json.dumps(c.get('spell_trade_weight')))",
    ].join("\n")]));

    // Refused before any work.
    for (const [value, pattern] of [["-1", /must be a non-negative number/], ["x", /must be a non-negative number/], [null, /needs one value/]]) {
      const work = path.join(directory, "refused");
      const result = trainArm(work, 1, value === null ? ["--spell-trade-weight"] : ["--spell-trade-weight", value]);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, pattern);
      assert.equal(fs.existsSync(work), false);
    }

    const plan = path.join(directory, "A");
    const planRun = trainArm(plan, 1, []);
    assert.equal(planRun.status, 0, planRun.stderr);
    const zero = path.join(directory, "B-zero");
    const zeroRun = trainArm(zero, 1, ["--spell-trade-weight", "0"]);
    assert.equal(zeroRun.status, 0, zeroRun.stderr);
    const trade = path.join(directory, "B-w10");
    const tradeRun = trainArm(trade, 1, ["--spell-trade-weight", "10"]);
    assert.equal(tradeRun.status, 0, tradeRun.stderr);

    // w = 0 is the plan arm: same headers and bodies, same update, nothing recorded.
    const headers = (work) => read(path.join(work, "iter0", "collection.json")).episodes
      .map((episode) => read(episode.header));
    assert.deepEqual(headers(zero), headers(plan));
    assert.deepEqual(read(path.join(zero, "iter0", "model.json")).weights, read(path.join(plan, "iter0", "model.json")).weights);
    for (const work of [plan, zero]) {
      assert.equal("spell_trade_weight" in read(path.join(work, "arm-status.json")), false);
      assert.equal("spell_trade_weight" in read(path.join(work, "iter0", "collection.json")), false);
      assert.equal("spell_trade_weight" in read(path.join(work, "iter0", "learner-metrics.json")), false);
      assert.equal(checkpointRecord(path.join(work, "iter0", "checkpoint.pt")), null);
    }

    // w = 10: the games are the plan arm's; the rewards follow the corrected rule.
    const control = path.join(plan, "iter0", "collection.json");
    const treatment = path.join(trade, "iter0", "collection.json");
    const report = spellTradeIterationZeroCheck({ control, treatment });
    assert.deepEqual(report.problems, []);
    assert.ok(report.cast_rows > 0, "the random parent casts spells");
    assert.ok(report.earlier_rows_with_later_terms > 0);
    const cli = spawnSync(process.execPath, [experiment, "spell-trade-check", "--control", control, "--treatment", treatment,
      "--out", path.join(directory, "check.json")], { cwd: ROOT, encoding: "utf8" });
    assert.equal(cli.status, 0, cli.stderr);
    assert.equal(read(path.join(directory, "check.json")).passed, true);
    const swapped = spawnSync(process.execPath, [experiment, "spell-trade-check", "--control", treatment, "--treatment", control],
      { cwd: ROOT, encoding: "utf8" });
    assert.equal(swapped.status, 1);
    const status = read(path.join(trade, "arm-status.json"));
    assert.equal(status.spell_trade_weight, 10);
    const collection = read(treatment);
    assert.equal(collection.spell_trade_weight, 10);
    assert.equal(collection.spell_trade_summary.weight, 10);
    assert.equal(status.iterations[0].spell_trade.casts_per_game, collection.spell_trade_summary.casts_per_game);
    assert.ok(collection.episodes.every((episode) => episode.spell_trade && read(episode.header).spell_trade_weight === 10));
    assert.equal(read(path.join(trade, "iter0", "learner-metrics.json")).spell_trade_weight, 10);
    assert.equal(checkpointRecord(path.join(trade, "iter0", "checkpoint.pt")), 10);
    assert.notDeepEqual(read(path.join(trade, "iter0", "model.json")).weights, read(path.join(plan, "iter0", "model.json")).weights,
      "the term changes the update");

    // The weight is fixed across a resume.
    const resumed = path.join(directory, "B-resume");
    assert.equal(trainArm(resumed, 2, ["--spell-trade-weight", "10", "--prune-episodes", "--interrupt-after-iteration", "0"]).status, 75);
    for (const switched of [["--spell-trade-weight", "3"], []]) {
      const refused = trainArm(resumed, 2, [...switched, "--prune-episodes", "--start-iteration", "1"]);
      assert.notEqual(refused.status, 0);
      assert.match(refused.stderr, /cannot resume: the spell trade weight differs from the interrupted run/);
    }
    const finished = trainArm(resumed, 2, ["--spell-trade-weight", "10", "--prune-episodes", "--start-iteration", "1"]);
    assert.equal(finished.status, 0, finished.stderr);
    const resumedStatus = read(path.join(resumed, "arm-status.json"));
    assert.equal(resumedStatus.stop_reason, "completed");
    assert.deepEqual(resumedStatus.iterations.map((record) => typeof record.spell_trade.term_per_game), ["number", "number"]);
    assert.equal(checkpointRecord(path.join(resumed, "iter1", "checkpoint.pt")), 10);

    // convert-collection reproduces production rewards, which have no term.
    const convert = spawnSync(process.execPath, [experiment, "convert-collection", "--collection", treatment,
      "--store", path.join(directory, "store"), "--manifest-out", path.join(directory, "manifest.json")], { cwd: ROOT, encoding: "utf8" });
    assert.notEqual(convert.status, 0);
    assert.match(convert.stderr, /holds spell trade rewards; convert-collection does not support them/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
