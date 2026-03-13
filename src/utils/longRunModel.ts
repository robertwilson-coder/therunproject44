const MAX_LONG_RUN_KM = 32;
const MAX_DURATION_MINUTES = 180;
const DEFAULT_PACE_MIN_PER_KM = 6;
const MARATHON_THRESHOLD_KM = 21;
const SPECIFICITY_RATIO_MARATHON_LIKE = 0.75;
const SPECIFICITY_RATIO_SHORT = 1.20;
const MIN_BUILD_STEP_KM = 0.5;
const LONG_RUN_WEEKLY_VOLUME_CAP_RATIO = 0.60;
const DEFAULT_DELOAD_DROP = 0.12;

function round1(x: number): number {
  return Math.round(x * 10) / 10;
}

function isMarathonLikeRace(raceDistanceKm: number): boolean {
  return raceDistanceKm > MARATHON_THRESHOLD_KM;
}

export interface LongRunParams {
  weeklyVolumes: number[];
  startingLongestRun: number;
  raceDistance: number;
  estimatedPaceMinPerKm?: number;
  deloadDrop?: number;
  deloadFlags?: boolean[];
}

export interface LongRunWithTaperParams extends LongRunParams {
  taperWeekIndices?: number[];
  peakLongRun?: number;
  taperMaxVolumeReduction?: number;
  totalWeeks?: number;
}

function max3HourDistance(paceMinPerKm: number): number {
  return MAX_DURATION_MINUTES / paceMinPerKm;
}

export function applyCaps(
  proposedLongRun: number,
  structuralVolume: number,
  _raceDistance: number,
  paceMinPerKm: number,
  _startingLongestRun: number
): number {
  const ceiling = Math.min(
    structuralVolume * LONG_RUN_WEEKLY_VOLUME_CAP_RATIO,
    MAX_LONG_RUN_KM,
    max3HourDistance(paceMinPerKm)
  );

  return Math.max(1, Math.min(proposedLongRun, ceiling));
}

export function generateLongestRunPlan(params: LongRunParams): number[] {
  const {
    weeklyVolumes,
    startingLongestRun,
    raceDistance,
    estimatedPaceMinPerKm = DEFAULT_PACE_MIN_PER_KM,
    deloadDrop = DEFAULT_DELOAD_DROP,
    deloadFlags,
  } = params;

  if (weeklyVolumes.length === 0) return [];

  const isMarathonBuild = isMarathonLikeRace(raceDistance);
  const specificityTarget = isMarathonBuild
    ? Math.min(raceDistance * SPECIFICITY_RATIO_MARATHON_LIKE, MAX_LONG_RUN_KM)
    : raceDistance > 0
      ? Math.min(raceDistance * SPECIFICITY_RATIO_SHORT, 21)
      : 0;

  const resolvedDeloadFlags: boolean[] = deloadFlags
    ? deloadFlags
    : weeklyVolumes.map((v, i) => i > 0 && v < weeklyVolumes[i - 1]);

  const buildWeeks = weeklyVolumes.length;
  const durationCapKm = MAX_DURATION_MINUTES / estimatedPaceMinPerKm;

  const raw: number[] = [];

  for (let i = 0; i < weeklyVolumes.length; i++) {
    const isDeload = resolvedDeloadFlags[i];

    let proposed: number;

    if (i === 0) {
      proposed = startingLongestRun;
    } else if (isDeload && isMarathonBuild) {
      proposed = raw[i - 1];
    } else if (isDeload) {
      proposed = raw[i - 1] * (1 - deloadDrop);
    } else if (specificityTarget > 0) {
      const prev = raw[i - 1];
      const remainingBuildWeeks = Math.max(1, buildWeeks - i);
      const remainingDistance = specificityTarget - prev;
      const destinationStep = remainingDistance / remainingBuildWeeks;
      const effectiveStep = Math.max(destinationStep, MIN_BUILD_STEP_KM);

      const volumeRatio = weeklyVolumes[i - 1] > 0
        ? weeklyVolumes[i] / weeklyVolumes[i - 1]
        : 1;

      proposed = Math.max(prev * volumeRatio, prev + effectiveStep);
    } else {
      const volumeRatio = weeklyVolumes[i - 1] > 0
        ? weeklyVolumes[i] / weeklyVolumes[i - 1]
        : 1;
      proposed = raw[i - 1] * volumeRatio;
    }

    const ceiling = Math.min(
      weeklyVolumes[i] * LONG_RUN_WEEKLY_VOLUME_CAP_RATIO,
      MAX_LONG_RUN_KM,
      durationCapKm
    );

    const finalValue = round1(Math.max(1, Math.min(proposed, ceiling)));
    raw.push(finalValue);
  }

  return raw;
}

export interface TaperedLongRunEntry {
  longRun: number;
  isTaper: boolean;
  taperReduction: number;
}

const TAPER_LR_MULTS: Record<number, number[]> = {
  1: [0.45],
  2: [0.70, 0.45],
  3: [1.00, 0.70, 0.45],
};

export function generateLongestRunPlanWithTaper(params: LongRunWithTaperParams): TaperedLongRunEntry[] {
  const {
    weeklyVolumes,
    startingLongestRun,
    raceDistance,
    estimatedPaceMinPerKm = DEFAULT_PACE_MIN_PER_KM,
    deloadDrop = DEFAULT_DELOAD_DROP,
    taperWeekIndices = [],
  } = params;

  if (weeklyVolumes.length === 0) return [];

  const taperSet = new Set(taperWeekIndices);
  const buildVolumes = weeklyVolumes.filter((_, i) => !taperSet.has(i));
  const buildLongRuns = generateLongestRunPlan({
    weeklyVolumes: buildVolumes,
    startingLongestRun,
    raceDistance,
    estimatedPaceMinPerKm,
    deloadDrop,
  });

  const peakLongRun = buildLongRuns.length > 0 ? Math.max(...buildLongRuns) : startingLongestRun;
  const taperWeeks = taperWeekIndices.length;
  const lrMults = TAPER_LR_MULTS[taperWeeks] ?? TAPER_LR_MULTS[2];

  const result: TaperedLongRunEntry[] = [];
  let buildIdx = 0;
  let previousTaperLr = peakLongRun;

  for (let i = 0; i < weeklyVolumes.length; i++) {
    if (taperSet.has(i)) {
      const taperPos = taperWeekIndices.indexOf(i);
      const rawLr = peakLongRun * lrMults[taperPos];
      const previousReference = taperPos === 0 ? peakLongRun : previousTaperLr;
      const proposed = Math.min(rawLr, previousReference - 0.5);
      const longRun = round1(Math.max(1, proposed));
      previousTaperLr = longRun;
      result.push({ longRun, isTaper: true, taperReduction: 1 - lrMults[taperPos] });
    } else {
      const lr = buildLongRuns[buildIdx] ?? startingLongestRun;
      result.push({ longRun: lr, isTaper: false, taperReduction: 0 });
      buildIdx++;
    }
  }

  return result;
}
