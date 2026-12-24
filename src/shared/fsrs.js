// FSRS-6 scheduling kernel for Vibe Learning.
// Equivalent formulas and scheduler state transitions ported from open-spaced-repetition FSRS
// and ts-fsrs v5.4.0 (https://github.com/open-spaced-repetition/ts-fsrs), licensed under MIT.
// Zero external dependencies; runs in both Node and browsers with pure, JSON-safe values
// (timestamps are epoch milliseconds numbers, `last_review` is a number or null).

export const FSRS_DEFAULT_OPTIONS = Object.freeze({
  requestRetention: 0.9,
  maximumInterval: 365,
  enableFuzz: true,
  enableShortTerm: true,
  learningSteps: Object.freeze(['30m', '1h']),
  relearningSteps: Object.freeze(['30m']),
});

const STATE_NEW = 0;
const STATE_LEARNING = 1;
const STATE_REVIEW = 2;
const STATE_RELEARNING = 3;

const RATING_AGAIN = 1;
const RATING_HARD = 2;
const RATING_GOOD = 3;
const RATING_EASY = 4;
const RATING_LABELS = ['again', 'hard', 'good', 'easy'];

const DAY_MS = 86400000;
const MINUTE_MS = 60000;
const S_MIN = 1e-3;
const S_MAX = 36500;
const INIT_S_MAX = 100;
const W17_W18_CEILING = 2;
const FSRS5_DEFAULT_DECAY = 0.5;
const FSRS6_DEFAULT_DECAY = 0.1542;

// ts-fsrs 5.4.0 default FSRS-6.0 weights (w[20] = 0.1542 decay).
const DEFAULT_W = Object.freeze([
  0.212,
  1.2931,
  2.3065,
  8.2956,
  6.4133,
  0.8334,
  3.0194,
  1e-3,
  1.8722,
  0.1666,
  0.796,
  1.4835,
  0.0614,
  0.2629,
  1.6483,
  0.6014,
  1.8729,
  0.5425,
  0.0912,
  0.0658,
  FSRS6_DEFAULT_DECAY,
]);

const DEFAULT_TSFSRS_LEARNING_STEPS = Object.freeze(['1m', '10m']);
const DEFAULT_TSFSRS_RELEARNING_STEPS = Object.freeze(['10m']);

const FUZZ_RANGES = Object.freeze([
  Object.freeze({ start: 2.5, end: 7, factor: 0.15 }),
  Object.freeze({ start: 7, end: 20, factor: 0.1 }),
  Object.freeze({ start: 20, end: Infinity, factor: 0.05 }),
]);

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function roundTo(num, decimals) {
  const factor = 10 ** decimals;
  return Math.round(num * factor) / factor;
}

function clampParametersBounds(w17W18Ceiling, enableShortTerm = true) {
  return [
    [S_MIN, INIT_S_MAX],
    [S_MIN, INIT_S_MAX],
    [S_MIN, INIT_S_MAX],
    [S_MIN, INIT_S_MAX],
    [1, 10],
    [1e-3, 4],
    [1e-3, 4],
    [1e-3, 0.75],
    [0, 4.5],
    [0, 0.8],
    [1e-3, 3.5],
    [1e-3, 5],
    [1e-3, 0.25],
    [1e-3, 0.9],
    [0, 4],
    [0, 1],
    [1, 6],
    [0, w17W18Ceiling],
    [0, w17W18Ceiling],
    [enableShortTerm ? 0.01 : 0, 0.8],
    [0.1, 0.8],
  ];
}

function clipParameters(parameters, numRelearningSteps, enableShortTerm = true) {
  const clip = clampParametersBounds(W17_W18_CEILING, enableShortTerm).slice(0, parameters.length);
  if (Math.max(0, numRelearningSteps) > 1) {
    const w11 = clamp(parameters[11] || 0, clip[11][0], clip[11][1]);
    const w13 = clamp(parameters[13] || 0, clip[13][0], clip[13][1]);
    const w14 = clamp(parameters[14] || 0, clip[14][0], clip[14][1]);
    const value = -(Math.log(w11) + Math.log(Math.pow(2, w13) - 1) + w14 * 0.3) / numRelearningSteps;
    const w17W18Ceiling = clamp(roundTo(value, 8), 0.01, W17_W18_CEILING);
    if (clip[17]) clip[17] = [clip[17][0], w17W18Ceiling];
    if (clip[18]) clip[18] = [clip[18][0], w17W18Ceiling];
  }
  return clip.map(([min, max], index) => clamp(parameters[index] || 0, min, max));
}

function migrateParameters(parameters, numRelearningSteps = 0, enableShortTerm = true) {
  if (parameters === undefined || parameters === null) {
    return [...DEFAULT_W];
  }
  switch (parameters.length) {
    case 21:
      return clipParameters(Array.from(parameters), numRelearningSteps, enableShortTerm);
    case 19:
      return clipParameters(Array.from(parameters), numRelearningSteps, enableShortTerm).concat([0, FSRS5_DEFAULT_DECAY]);
    case 17: {
      const w = clipParameters(Array.from(parameters), numRelearningSteps, enableShortTerm);
      w[4] = +(w[5] * 2 + w[4]).toFixed(8);
      w[5] = +(Math.log(w[5] * 3 + 1) / 3).toFixed(8);
      w[6] = +(w[6] + 0.5).toFixed(8);
      return w.concat([0, 0, 0, FSRS5_DEFAULT_DECAY]);
    }
    default:
      return [...DEFAULT_W];
  }
}

// Mirrors ts-fsrs generatorParameters on the mapped snake_case props.
function resolveParams(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const merged = { ...FSRS_DEFAULT_OPTIONS, ...opts };
  const props = {
    request_retention: merged.requestRetention,
    maximum_interval: merged.maximumInterval,
    enable_fuzz: merged.enableFuzz,
    enable_short_term: merged.enableShortTerm,
    learning_steps: merged.learningSteps,
    relearning_steps: merged.relearningSteps,
    w: merged.w,
  };
  const learningSteps = Array.isArray(props.learning_steps) ? props.learning_steps : DEFAULT_TSFSRS_LEARNING_STEPS;
  const relearningSteps = Array.isArray(props.relearning_steps) ? props.relearning_steps : DEFAULT_TSFSRS_RELEARNING_STEPS;
  const enableShortTerm = props.enable_short_term ?? true;
  // ts-fsrs's `fsrs(generatorParameters(...))` runs generatorParameters twice: the
  // second pass receives a defined `w` and applies clipParameters (which tightens
  // the w17/w18 ceiling when there is more than one relearning step). Match that.
  const w = clipParameters(migrateParameters(props.w, relearningSteps.length, enableShortTerm), relearningSteps.length, enableShortTerm);
  const requestRetention = props.request_retention || 0.9;
  const maximumInterval = props.maximum_interval || 36500;
  if (requestRetention <= 0 || requestRetention > 1) {
    throw new Error('Requested retention rate should be in the range (0,1]');
  }
  // computeDecayFactor: both forgetting_curve and interval modifier use the rounded factor.
  const decay = -w[20];
  const factor = roundTo(Math.exp(Math.pow(decay, -1) * Math.log(0.9)) - 1, 8);
  const intervalModifier = roundTo((Math.pow(requestRetention, 1 / decay) - 1) / factor, 8);
  return {
    requestRetention,
    maximumInterval,
    w,
    decay,
    factor,
    intervalModifier,
    enableFuzz: props.enable_fuzz ?? false,
    enableShortTerm,
    learningSteps,
    relearningSteps,
  };
}

function normalizeRating(rating) {
  if (typeof rating === 'string') {
    const key = rating.trim().toLowerCase();
    if (key === 'again') return RATING_AGAIN;
    if (key === 'hard') return RATING_HARD;
    if (key === 'good') return RATING_GOOD;
    if (key === 'easy') return RATING_EASY;
  } else if (typeof rating === 'number' && Number.isInteger(rating) && rating >= 1 && rating <= 4) {
    return rating;
  }
  throw new Error(`Invalid review rating: ${String(rating)}`);
}

function toFiniteNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function toEpochMs(value) {
  const ms = Number(value);
  if (!Number.isFinite(ms)) {
    throw new Error(`Invalid timestamp (ms): ${String(value)}`);
  }
  // Match new Date(ms).getTime() truncation of sub-millisecond fractions.
  return new Date(ms).getTime();
}

// ts-fsrs dateDiffInDays: difference between UTC calendar dates, not 24h windows.
function dateDiffInDays(lastMs, curMs) {
  const last = new Date(lastMs);
  const cur = new Date(curMs);
  const utc1 = Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), last.getUTCDate());
  const utc2 = Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth(), cur.getUTCDate());
  return Math.floor((utc2 - utc1) / 864e5);
}

function convertStepUnitToMinutes(step) {
  const s = String(step);
  const unit = s.slice(-1);
  const value = parseInt(s.slice(0, -1), 10);
  if (Number.isNaN(value) || !Number.isFinite(value) || value < 0) {
    throw new Error(`Invalid step value: ${step}`);
  }
  switch (unit) {
    case 'm':
      return value;
    case 'h':
      return value * 60;
    case 'd':
      return value * 1440;
    default:
      throw new Error(`Invalid step unit: ${step}, expected m/h/d`);
  }
}

// Exact port of ts-fsrs BasicLearningStepsStrategy (including the State.Review branch).
function basicLearningStepsStrategy(params, state, curStep) {
  const steps = state === STATE_RELEARNING || state === STATE_REVIEW ? params.relearningSteps : params.learningSteps;
  const stepsLength = steps.length;
  if (stepsLength === 0 || curStep >= stepsLength) return {};
  const firstStep = steps[0];
  const getStepInfo = (index) => {
    if (index < 0 || index >= stepsLength) return null;
    return steps[index];
  };
  const result = {};
  const stepInfo = getStepInfo(Math.max(0, curStep));
  if (state === STATE_REVIEW) {
    result[RATING_AGAIN] = {
      scheduled_minutes: convertStepUnitToMinutes(stepInfo),
      next_step: 0,
    };
    return result;
  }
  result[RATING_AGAIN] = {
    scheduled_minutes: convertStepUnitToMinutes(firstStep),
    next_step: 0,
  };
  result[RATING_HARD] = {
    scheduled_minutes:
      stepsLength === 1
        ? Math.round(convertStepUnitToMinutes(firstStep) * 1.5)
        : Math.round((convertStepUnitToMinutes(firstStep) + convertStepUnitToMinutes(steps[1])) / 2),
    next_step: curStep,
  };
  const nextInfo = getStepInfo(curStep + 1);
  if (nextInfo) {
    const nextMin = convertStepUnitToMinutes(nextInfo);
    if (nextMin) {
      result[RATING_GOOD] = {
        scheduled_minutes: Math.round(nextMin),
        next_step: curStep + 1,
      };
    }
  }
  return result;
}

// Alea PRNG (Mash + Alea) exactly as used by ts-fsrs apply_fuzz.
function createMash() {
  let n = 4022871197;
  return function mash(data) {
    const str = String(data);
    for (let i = 0; i < str.length; i++) {
      n += str.charCodeAt(i);
      let h = 0.02519603282416938 * n;
      n = h >>> 0;
      h -= n;
      h *= n;
      n = h >>> 0;
      h -= n;
      n += h * 4294967296;
    }
    return (n >>> 0) * 23283064365386963e-26;
  };
}

function createAlea(seed) {
  const mash = createMash();
  let c = 1;
  let s0 = mash(' ');
  let s1 = mash(' ');
  let s2 = mash(' ');
  s0 -= mash(seed);
  if (s0 < 0) s0 += 1;
  s1 -= mash(seed);
  if (s1 < 0) s1 += 1;
  s2 -= mash(seed);
  if (s2 < 0) s2 += 1;
  return function next() {
    const t = 2091639 * s0 + c * 23283064365386963e-26;
    s0 = s1;
    s1 = s2;
    c = t | 0;
    s2 = t - c;
    return s2;
  };
}

function getFuzzRange(interval, elapsedDays, maximumInterval) {
  let delta = 1;
  for (const range of FUZZ_RANGES) {
    delta += range.factor * Math.max(Math.min(interval, range.end) - range.start, 0);
  }
  interval = Math.min(interval, maximumInterval);
  let minIvl = Math.max(2, Math.round(interval - delta));
  const maxIvl = Math.min(Math.round(interval + delta), maximumInterval);
  if (interval > elapsedDays) {
    minIvl = Math.max(minIvl, elapsedDays + 1);
  }
  minIvl = Math.min(minIvl, maxIvl);
  return { minIvl, maxIvl };
}

function applyFuzz(ctx, ivl, elapsedDays) {
  if (!ctx.params.enableFuzz || ivl < 2.5) return Math.round(ivl);
  const generator = createAlea(ctx.seed);
  const fuzzFactor = generator();
  const { minIvl, maxIvl } = getFuzzRange(ivl, elapsedDays, ctx.params.maximumInterval);
  return Math.floor(fuzzFactor * (maxIvl - minIvl + 1) + minIvl);
}

function nextIntervalDays(ctx, stability, elapsedDays) {
  const newInterval = Math.min(
    Math.max(1, Math.round(stability * ctx.params.intervalModifier)),
    ctx.params.maximumInterval
  );
  return applyFuzz(ctx, newInterval, elapsedDays);
}

function forgettingCurve(ctx, elapsedDays, stability) {
  return roundTo(Math.pow(1 + (ctx.params.factor * elapsedDays) / stability, ctx.params.decay), 8);
}

function initStability(ctx, g) {
  return Math.max(ctx.params.w[g - 1], 0.1);
}

function initDifficulty(w, g) {
  return roundTo(w[4] - Math.exp((g - 1) * w[5]) + 1, 8);
}

function linearDamping(deltaD, oldD) {
  return roundTo((deltaD * (10 - oldD)) / 9, 8);
}

function meanReversion(w, init, current) {
  return roundTo(w[7] * init + (1 - w[7]) * current, 8);
}

function nextDifficulty(w, d, g) {
  const deltaD = -w[6] * (g - 3);
  const nextD = d + linearDamping(deltaD, d);
  return clamp(meanReversion(w, initDifficulty(w, RATING_EASY), nextD), 1, 10);
}

function nextRecallStability(w, d, s, r, g) {
  const hardPenalty = RATING_HARD === g ? w[15] : 1;
  const easyBound = RATING_EASY === g ? w[16] : 1;
  return roundTo(
    clamp(
      s * (1 + Math.exp(w[8]) * (11 - d) * Math.pow(s, -w[9]) * (Math.exp((1 - r) * w[10]) - 1) * hardPenalty * easyBound),
      S_MIN,
      S_MAX
    ),
    8
  );
}

function nextForgetStability(w, d, s, r) {
  return roundTo(
    clamp(w[11] * Math.pow(d, -w[12]) * (Math.pow(s + 1, w[13]) - 1) * Math.exp((1 - r) * w[14]), S_MIN, S_MAX),
    8
  );
}

function nextShortTermStability(w, s, g) {
  const sinc = Math.pow(s, -w[19]) * Math.exp(w[17] * (g - 3 + w[18]));
  const maskedSinc = g >= RATING_HARD ? Math.max(sinc, 1) : sinc;
  return roundTo(clamp(s * maskedSinc, S_MIN, S_MAX), 8);
}

function nextMemoryState(ctx, difficulty, stability, t, g, r) {
  if (t < 0) {
    throw new Error(`Invalid delta_t "${t}"`);
  }
  if (g < 0 || g > 4) {
    throw new Error(`Invalid grade "${g}"`);
  }
  const w = ctx.params.w;
  if (difficulty === 0 && stability === 0) {
    return {
      difficulty: clamp(initDifficulty(w, g), 1, 10),
      stability: initStability(ctx, g),
    };
  }
  if (g === 0) {
    return { difficulty, stability };
  }
  if (difficulty < 1 || stability < S_MIN) {
    throw new Error(`Invalid memory state { difficulty: ${difficulty}, stability: ${stability} }`);
  }
  const retrievability = typeof r === 'number' ? r : forgettingCurve(ctx, t, stability);
  let newS;
  if (t === 0 && ctx.params.enableShortTerm) {
    newS = nextShortTermStability(w, stability, g);
  } else if (g === RATING_AGAIN) {
    const sAfterFail = nextForgetStability(w, difficulty, stability, retrievability);
    const w17 = ctx.params.enableShortTerm ? w[17] : 0;
    const w18 = ctx.params.enableShortTerm ? w[18] : 0;
    const nextSMin = stability / Math.exp(w17 * w18);
    newS = clamp(roundTo(nextSMin, 8), S_MIN, sAfterFail);
  } else {
    newS = nextRecallStability(w, difficulty, stability, retrievability, g);
  }
  const newD = nextDifficulty(w, difficulty, g);
  return { difficulty: newD, stability: newS };
}

function cloneStoredCard(card) {
  return {
    due: card.due,
    stability: card.stability,
    difficulty: card.difficulty,
    elapsed_days: card.elapsed_days,
    scheduled_days: card.scheduled_days,
    reps: card.reps,
    lapses: card.lapses,
    learning_steps: card.learning_steps,
    state: card.state,
    last_review: card.last_review,
  };
}

function nextDs(ctx, t, g, r) {
  const nextState = nextMemoryState(ctx, ctx.current.difficulty, ctx.current.stability, t, g, r);
  const card = cloneStoredCard(ctx.current);
  card.difficulty = nextState.difficulty;
  card.stability = nextState.stability;
  return card;
}

function getLearningInfo(ctx, grade) {
  const curStep = ctx.current.learning_steps || 0;
  const strategy = basicLearningStepsStrategy(ctx.params, ctx.current.state, curStep);
  const entry = strategy[grade];
  const scheduledMinutes = Math.max(0, entry?.scheduled_minutes ?? 0);
  const nextSteps = Math.max(0, entry?.next_step ?? 0);
  return { scheduledMinutes, nextSteps };
}

function applyLearningSteps(ctx, nextCard, grade, toState) {
  const { scheduledMinutes, nextSteps } = getLearningInfo(ctx, grade);
  if (scheduledMinutes > 0 && scheduledMinutes < 1440) {
    nextCard.learning_steps = nextSteps;
    nextCard.scheduled_days = 0;
    nextCard.state = toState;
    nextCard.due = ctx.reviewTimeMs + Math.round(scheduledMinutes) * MINUTE_MS;
  } else {
    nextCard.state = STATE_REVIEW;
    if (scheduledMinutes >= 1440) {
      nextCard.learning_steps = nextSteps;
      nextCard.due = ctx.reviewTimeMs + Math.round(scheduledMinutes) * MINUTE_MS;
      nextCard.scheduled_days = Math.floor(scheduledMinutes / 1440);
    } else {
      nextCard.learning_steps = 0;
      const interval = nextIntervalDays(ctx, nextCard.stability, ctx.elapsedDays);
      nextCard.scheduled_days = interval;
      nextCard.due = ctx.reviewTimeMs + interval * DAY_MS;
    }
  }
}

// BasicScheduler (enable_short_term truthy).
function basicSchedule(ctx, grade) {
  const state = ctx.current.state;
  if (state === STATE_NEW) {
    const next = nextDs(ctx, ctx.elapsedDays, grade);
    applyLearningSteps(ctx, next, grade, STATE_LEARNING);
    return next;
  }
  if (state === STATE_LEARNING || state === STATE_RELEARNING) {
    const next = nextDs(ctx, ctx.elapsedDays, grade);
    applyLearningSteps(ctx, next, grade, state);
    return next;
  }
  if (state === STATE_REVIEW) {
    const interval = ctx.elapsedDays;
    const retrievability = forgettingCurve(ctx, interval, ctx.current.stability);
    if (grade === RATING_AGAIN) {
      const nextAgain = nextDs(ctx, interval, RATING_AGAIN, retrievability);
      applyLearningSteps(ctx, nextAgain, RATING_AGAIN, STATE_RELEARNING);
      nextAgain.lapses += 1;
      return nextAgain;
    }
    // Mirrors BasicScheduler.reviewState interval ordering for Hard / Good / Easy.
    const nextHard = nextDs(ctx, interval, RATING_HARD, retrievability);
    const nextGood = nextDs(ctx, interval, RATING_GOOD, retrievability);
    const nextEasy = nextDs(ctx, interval, RATING_EASY, retrievability);
    let hardInterval = nextIntervalDays(ctx, nextHard.stability, interval);
    let goodInterval = nextIntervalDays(ctx, nextGood.stability, interval);
    hardInterval = Math.min(hardInterval, goodInterval);
    goodInterval = Math.max(goodInterval, hardInterval + 1);
    const easyInterval = Math.max(nextIntervalDays(ctx, nextEasy.stability, interval), goodInterval + 1);

    nextHard.scheduled_days = hardInterval;
    nextHard.due = ctx.reviewTimeMs + hardInterval * DAY_MS;
    nextHard.state = STATE_REVIEW;
    nextHard.learning_steps = 0;

    nextGood.scheduled_days = goodInterval;
    nextGood.due = ctx.reviewTimeMs + goodInterval * DAY_MS;
    nextGood.state = STATE_REVIEW;
    nextGood.learning_steps = 0;

    nextEasy.scheduled_days = easyInterval;
    nextEasy.due = ctx.reviewTimeMs + easyInterval * DAY_MS;
    nextEasy.state = STATE_REVIEW;
    nextEasy.learning_steps = 0;

    if (grade === RATING_HARD) return nextHard;
    if (grade === RATING_GOOD) return nextGood;
    return nextEasy;
  }
  throw new Error(`Invalid card state: ${state}`);
}

// LongTermScheduler (enable_short_term falsy).
function longTermSchedule(ctx, grade) {
  const state = ctx.current.state;
  const interval = state === STATE_NEW ? 0 : ctx.elapsedDays;
  if (state === STATE_NEW) {
    ctx.current.scheduled_days = 0;
    ctx.current.elapsed_days = 0;
  } else if (state !== STATE_LEARNING && state !== STATE_REVIEW && state !== STATE_RELEARNING) {
    throw new Error(`Invalid card state: ${state}`);
  }
  const retrievability = state === STATE_NEW ? undefined : forgettingCurve(ctx, interval, ctx.current.stability);
  const nextAgain = nextDs(ctx, interval, RATING_AGAIN, retrievability);
  const nextHard = nextDs(ctx, interval, RATING_HARD, retrievability);
  const nextGood = nextDs(ctx, interval, RATING_GOOD, retrievability);
  const nextEasy = nextDs(ctx, interval, RATING_EASY, retrievability);

  let againInterval = nextIntervalDays(ctx, nextAgain.stability, interval);
  let hardInterval = nextIntervalDays(ctx, nextHard.stability, interval);
  let goodInterval = nextIntervalDays(ctx, nextGood.stability, interval);
  let easyInterval = nextIntervalDays(ctx, nextEasy.stability, interval);
  againInterval = Math.min(againInterval, hardInterval);
  hardInterval = Math.max(hardInterval, againInterval + 1);
  goodInterval = Math.max(goodInterval, hardInterval + 1);
  easyInterval = Math.max(easyInterval, goodInterval + 1);

  nextAgain.scheduled_days = againInterval;
  nextAgain.due = ctx.reviewTimeMs + againInterval * DAY_MS;
  nextAgain.state = STATE_REVIEW;
  nextAgain.learning_steps = 0;

  nextHard.scheduled_days = hardInterval;
  nextHard.due = ctx.reviewTimeMs + hardInterval * DAY_MS;
  nextHard.state = STATE_REVIEW;
  nextHard.learning_steps = 0;

  nextGood.scheduled_days = goodInterval;
  nextGood.due = ctx.reviewTimeMs + goodInterval * DAY_MS;
  nextGood.state = STATE_REVIEW;
  nextGood.learning_steps = 0;

  nextEasy.scheduled_days = easyInterval;
  nextEasy.due = ctx.reviewTimeMs + easyInterval * DAY_MS;
  nextEasy.state = STATE_REVIEW;
  nextEasy.learning_steps = 0;

  if (state === STATE_NEW) {
    // LongTermScheduler.newState keeps lapses unchanged (learningState delegates to reviewState).
    if (grade === RATING_AGAIN) return nextAgain;
    if (grade === RATING_HARD) return nextHard;
    if (grade === RATING_GOOD) return nextGood;
    return nextEasy;
  }

  nextAgain.lapses += 1;
  if (grade === RATING_AGAIN) return nextAgain;
  if (grade === RATING_HARD) return nextHard;
  if (grade === RATING_GOOD) return nextGood;
  return nextEasy;
}

export function newReviewCard(nowMs, dueAtMs) {
  return {
    due: dueAtMs ?? nowMs,
    stability: 0,
    difficulty: 0,
    elapsed_days: 0,
    scheduled_days: 0,
    reps: 0,
    lapses: 0,
    learning_steps: 0,
    state: STATE_NEW,
    last_review: null,
  };
}

export function scheduleReview(storedCard, rating, nowMs, options) {
  if (!storedCard || typeof storedCard !== 'object' || Array.isArray(storedCard)) {
    throw new Error('storedCard must be an object');
  }
  const grade = normalizeRating(rating);
  const reviewTimeMs = toEpochMs(nowMs);
  const params = resolveParams(options);
  const state = toFiniteNumber(storedCard.state, STATE_NEW);

  // AbstractScheduler.init(): TypeConvert.card turns falsy last_review into undefined.
  const lastReviewMs = storedCard.last_review ? toFiniteNumber(storedCard.last_review, null) : null;
  const elapsedDays = state !== STATE_NEW && lastReviewMs !== null ? dateDiffInDays(lastReviewMs, reviewTimeMs) : 0;

  const current = {
    due: toFiniteNumber(storedCard.due, reviewTimeMs),
    stability: toFiniteNumber(storedCard.stability, 0),
    difficulty: toFiniteNumber(storedCard.difficulty, 0),
    elapsed_days: elapsedDays,
    scheduled_days: toFiniteNumber(storedCard.scheduled_days, 0),
    reps: toFiniteNumber(storedCard.reps, 0) + 1,
    lapses: toFiniteNumber(storedCard.lapses, 0),
    learning_steps: toFiniteNumber(storedCard.learning_steps, 0),
    state,
    last_review: reviewTimeMs,
  };

  // DefaultInitSeedStrategy: uses current.reps (already +1) and current difficulty * stability.
  const seed = `${reviewTimeMs}_${current.reps}_${current.difficulty * current.stability}`;
  const ctx = { params, current, elapsedDays, reviewTimeMs, seed };

  const nextCard = params.enableShortTerm ? basicSchedule(ctx, grade) : longTermSchedule(ctx, grade);
  return cloneStoredCard(nextCard);
}

function isValidFsrsShape(card) {
  if (!card || typeof card !== 'object' || Array.isArray(card)) return false;
  if (typeof card.due !== 'number' || !Number.isFinite(card.due)) return false;
  if (typeof card.stability !== 'number' || !Number.isFinite(card.stability)) return false;
  if (typeof card.difficulty !== 'number' || !Number.isFinite(card.difficulty)) return false;
  if (!Number.isInteger(card.state) || card.state < 0 || card.state > 3) return false;
  if (card.last_review !== null && card.last_review !== undefined && !Number.isFinite(card.last_review)) return false;
  return true;
}

function parseTimestampMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value).getTime();
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.getTime();
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) return parsed;
    const asNumber = Number(value);
    if (Number.isFinite(asNumber)) return new Date(asNumber).getTime();
  }
  return null;
}

export function cardFromReviewItem(item, nowMs, options) {
  const src = item && typeof item === 'object' ? item : {};
  const now = toEpochMs(nowMs);

  if (isValidFsrsShape(src.fsrs)) {
    const f = src.fsrs;
    const state = f.state;
    let stability = f.stability;
    let difficulty = f.difficulty;
    if (state !== STATE_NEW || !(stability === 0 && difficulty === 0)) {
      // Keep memory state inside ts-fsrs's valid domain (avoid NaN / Invalid memory state).
      stability = Math.max(stability, S_MIN);
      difficulty = clamp(difficulty, 1, 10);
    }
    return {
      due: f.due,
      stability,
      difficulty,
      elapsed_days: toFiniteNumber(f.elapsed_days, 0),
      scheduled_days: toFiniteNumber(f.scheduled_days, 0),
      reps: toFiniteNumber(f.reps, 0),
      lapses: toFiniteNumber(f.lapses, 0),
      learning_steps: toFiniteNumber(f.learning_steps, 0),
      state,
      last_review: f.last_review ?? null,
    };
  }

  // Legacy SM-2-like fields -> FSRS card migration.
  const intervalDays = clamp(Number(src.interval) || 1, 1, 365);
  const stability = intervalDays;
  const ease = clamp(Number(src.ease) || 2.3, 1.3, 3);
  // Map legacy ease (default 2.3) smoothly onto FSRS difficulty anchored at D0(Good=3):
  // higher ease -> lower difficulty (2.5 difficulty points per 1.0 ease), clamped to [1, 10].
  const params = resolveParams(options);
  const initD3 = initDifficulty(params.w, RATING_GOOD);
  const difficulty = clamp(roundTo(initD3 - (ease - 2.3) * 2.5, 8), 1, 10);

  const rawDue = src.dueAt;
  const dueNum = typeof rawDue === 'string' && rawDue.trim() === '' ? NaN : Number(rawDue);
  const dueAtValid = rawDue !== null && rawDue !== undefined && Number.isFinite(dueNum);
  const due = dueAtValid ? dueNum : now;

  const intervalMs = intervalDays * DAY_MS;
  const reviewedMs = parseTimestampMs(src.lastReviewedAt);
  // Preserve overdue status so retrievability on first FSRS review is realistic.
  const lastReview =
    reviewedMs !== null ? reviewedMs : dueAtValid ? due - intervalMs : now - intervalMs;

  return {
    due,
    stability,
    difficulty,
    elapsed_days: 0,
    scheduled_days: intervalDays,
    reps: Math.max(1, Number(src.reps) || 1),
    lapses: 0,
    learning_steps: 0,
    state: STATE_REVIEW,
    last_review: lastReview,
  };
}

export function applyFsrsRating(item, rating, nowMs, options) {
  const src = item && typeof item === 'object' ? item : {};
  const card = cardFromReviewItem(src, nowMs, options);
  const nextCard = scheduleReview(card, rating, nowMs, options);
  const grade = normalizeRating(rating);
  const lastRating = typeof rating === 'string' ? rating.trim().toLowerCase() : RATING_LABELS[grade - 1];
  const nowIso = new Date(toEpochMs(nowMs)).toISOString();
  return {
    ...src,
    fsrs: nextCard,
    dueAt: nextCard.due,
    interval: Math.max(0, nextCard.scheduled_days),
    // `ease` (if present on src) is kept only for legacy field compatibility and no longer drives scheduling.
    lastRating,
    lastReviewedAt: nowIso,
    updatedAt: nowIso,
  };
}
