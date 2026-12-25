// Sixteenth comparison (docs/EDGER_LANE_ROBUSTNESS_COMPARISON.md, approved
// with revisions December 23, 2026). Nothing under src/ imports it, and it is
// not a bot level, benchmark baseline or player-facing option.
//
// `press:<base>` is a training bot that aims at the lane its opponent, the
// learner, is neglecting. The aim is the lane where the learner has deployed
// less troop elixir over the last 30 seconds. It is set at the learner's first
// troop (tick t0) and read again every 30 seconds after it; a tie changes
// nothing, and before t0 there is no aim. While the aim is not the base bot's
// habitual lane, the bot plays its mirror image (scripts/edger-exploitability.mjs);
// otherwise it plays as usual. It reads only troops the learner has already
// deployed, which are visible on the board.
//
// Two more forms exist only for Stage 1's checks: `press-busy:<base>` aims at
// the lane where the learner invested more, and `press-off:<base>` reads the
// aim but never mirrors, so it must play the base bot's games exactly.
import {
  EDGER_BOT_ID,
  HEURISTIC_BOT_ID,
  enumerateLegalCardActions,
  selectBotAction,
} from "../src/ai/botRuntime.js";
import { getCard } from "../src/sim/cards.js";
import {
  MIRROR_OPPONENT_PREFIX,
  createMirrorOpponent,
  createOpponentLog,
  playIsLegal,
  realLane,
} from "./edger-exploitability.mjs";

export const LANE_PRESSURE_LOG_SCHEMA = "edger_lane_pressure_log_v1";
// 30 seconds: the investment window and the time between two reads.
export const LANE_PRESSURE_WINDOW_TICKS = 600;
// The two bots that training plays, with their recorded lane habits
// (docs/EDGER_EXPLOITABILITY_EVALUATION.md).
export const LANE_PRESSURE_HABITS = Object.freeze({ [EDGER_BOT_ID]: "left", [HEURISTIC_BOT_ID]: "left" });
export const LANE_PRESSURE_TARGETS = Object.freeze({
  "press:": "neglected",
  "press-busy:": "busy",
  "press-off:": "off",
});

// { base, target } of a lane-pressure id, or null for any other opponent id.
// An id with another base is refused, because the bot runtime plays an
// unknown id as Edger.
export function parseLanePressureOpponent(opponentId) {
  const prefix = typeof opponentId === "string" ? /^press[a-z-]*:/.exec(opponentId)?.[0] : undefined;
  if (prefix === undefined) {
    return null;
  }
  const base = opponentId.slice(prefix.length);
  if (!Object.hasOwn(LANE_PRESSURE_TARGETS, prefix) || !Object.hasOwn(LANE_PRESSURE_HABITS, base)) {
    throw new Error(`a lane-pressure opponent is ${Object.keys(LANE_PRESSURE_TARGETS).join(", ")} with one of ` +
      `${Object.keys(LANE_PRESSURE_HABITS).join(", ")}, not ${opponentId}`);
  }
  return { base, target: LANE_PRESSURE_TARGETS[prefix] };
}

// One side's troop plays, read from the event log as it grows: each counts its
// card's full cost in the real lane of its tile.
export function createTroopLedger(actor) {
  const troops = [];
  let cursor = 0;
  return {
    troops,
    update(events) {
      for (; cursor < events.length; cursor += 1) {
        const event = events[cursor];
        if (event.type === "card_played" && event.actor === actor && getCard(event.card_id).type === "troop") {
          troops.push({
            tick: event.tick, card_id: event.card_id, x: event.x, y: event.y,
            lane: realLane(event.x), elixir: getCard(event.card_id).cost,
          });
        }
      }
    },
    // Troop elixir by lane over the ticks (after, through].
    invested(after, through) {
      const lanes = { left: 0, right: 0 };
      for (let index = troops.length - 1; index >= 0 && troops[index].tick > after; index -= 1) {
        if (troops[index].tick <= through && troops[index].lane !== "centre") {
          lanes[troops[index].lane] += troops[index].elixir;
        }
      }
      return lanes;
    },
  };
}

// The lane with less investment, or null when they are level.
export function neglectedLane({ left, right }) {
  return left === right ? null : left < right ? "left" : "right";
}

const otherLane = (lane) => (lane === "left" ? "right" : "left");

export function createLanePressureOpponent({ opponentId, edgerBotModel = undefined }) {
  const parsed = parseLanePressureOpponent(opponentId);
  if (parsed === null) {
    throw new Error(`${opponentId} is not a lane-pressure opponent`);
  }
  const { base, target } = parsed;
  const mirror = createMirrorOpponent({ opponentId: `${MIRROR_OPPONENT_PREFIX}${base}`, edgerBotModel });
  const stats = {
    base, target, decisions: 0, mirrored_decisions: 0, plays: 0, illegal_attempts: 0,
    reads: 0, level_reads: 0, aim_changes: 0,
  };
  let ledger = null;
  let nextRead = null;
  let aim = null;
  // Brings the aim up to the engine's current tick, whatever the bot's own
  // decision ticks were.
  const readAim = (state, learner) => {
    ledger ??= createTroopLedger(learner);
    ledger.update(state.replay.events);
    nextRead ??= ledger.troops[0]?.tick ?? null;
    while (nextRead !== null && nextRead <= state.tick) {
      const neglected = neglectedLane(ledger.invested(nextRead - LANE_PRESSURE_WINDOW_TICKS, nextRead));
      stats.reads += 1;
      if (neglected === null) {
        stats.level_reads += 1;
      } else {
        const next = target === "busy" ? otherLane(neglected) : neglected;
        stats.aim_changes += aim !== null && aim !== next ? 1 : 0;
        aim = next;
      }
      nextRead += LANE_PRESSURE_WINDOW_TICKS;
    }
    return aim;
  };
  return {
    id: opponentId,
    base,
    stats,
    statsKey: "lane_pressure_opponent",
    aim: () => aim,
    decide({ engine, actor, rng }) {
      const lane = readAim(engine.state, actor === "blue" ? "red" : "blue");
      const mirrored = target !== "off" && lane !== null && lane !== LANE_PRESSURE_HABITS[base];
      stats.decisions += 1;
      let action;
      if (mirrored) {
        stats.mirrored_decisions += 1;
        action = mirror.decide({ engine, actor, rng });
        stats.illegal_attempts += mirror.stats.illegal_attempts;
        mirror.stats.illegal_attempts = 0;
      } else {
        action = selectBotAction({
          botId: base, engine, actor, legalActions: enumerateLegalCardActions({ engine, actor }), rng, edgerModel: edgerBotModel,
        });
        if (action?.type !== "PLAY_CARD") {
          action = null;
        } else if (!playIsLegal({ engine, actor, action })) {
          stats.illegal_attempts += 1;
          action = null;
        }
      }
      stats.plays += action === null ? 0 : 1;
      return action;
    },
  };
}

// The opponent log of the exploitability evaluation, plus where the bot's
// attack arrives relative to the candidate's investment. It only reads.
// - first_troop: the candidate's first troop play (its opener), or null.
// - troop_elixir: the candidate's troop elixir by lane, whole game.
// - arrivals: elixir of the opponent's troops, each once when first alive past
//   the river, by the candidate's investment over the 600 ticks up to then:
//   in its neglected lane, in its busy lane, or while the lanes are level
//   (level includes no troop at all); `centre` is on the centre line.
export function createLanePressureLog({ candidateActor }) {
  const inner = createOpponentLog({ candidateActor });
  const ledger = createTroopLedger(candidateActor);
  const record = {
    schema_version: LANE_PRESSURE_LOG_SCHEMA,
    first_troop: null,
    troop_elixir: { left: 0, right: 0 },
    arrivals: { neglected: 0, busy: 0, level: 0, centre: 0 },
  };
  return {
    record,
    opponentLog: inner.record,
    step({ engine }) {
      const before = { ...inner.record.attack.opponent };
      inner.step({ engine });
      ledger.update(engine.state.replay.events);
      const after = inner.record.attack.opponent;
      record.arrivals.centre += after.centre - before.centre;
      for (const lane of ["left", "right"]) {
        const elixir = after[lane] - before[lane];
        if (elixir > 0) {
          const { tick } = engine.state;
          const neglected = neglectedLane(ledger.invested(tick - LANE_PRESSURE_WINDOW_TICKS, tick));
          record.arrivals[neglected === null ? "level" : neglected === lane ? "neglected" : "busy"] += elixir;
        }
      }
    },
    finish(engine) {
      inner.finish(engine);
      ledger.update(engine.state.replay.events);
      const [first] = ledger.troops;
      record.first_troop = first ? { tick: first.tick, card_id: first.card_id, x: first.x, y: first.y, lane: first.lane } : null;
      record.troop_elixir = ledger.invested(-Infinity, Infinity);
    },
  };
}
