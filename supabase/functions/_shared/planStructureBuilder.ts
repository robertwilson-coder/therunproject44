const RAMP_RATE = 0.06;
const DELOAD_EVERY = 4;
const DELOAD_DROP = 0.12;
const MAX_LONG_RUN_KM = 32;
const MAX_DURATION_MINUTES = 180;
const SPECIFICITY_RATIO_MARATHON_LIKE = 0.75;
const SPECIFICITY_RATIO_SHORT = 1.20;
const MIN_BUILD_STEP_KM = 0.5;
const DEFAULT_PACE_MIN_PER_KM = 6.0;
const LONG_RUN_VOLUME_CAP = 0.60;
const MARATHON_THRESHOLD_KM = 21;

const MIN_PLAN_WEEKS = 4;
const MAX_PLAN_WEEKS = 20;
const MICRO_PLAN_THRESHOLD_WEEKS = 6;

const MICRO_RAMP_RATE = 0.03;
const MICRO_LONG_RUN_GROWTH_CAP = 0.15;

const ESTABLISHED_RAMP_RATE = 0.02;
const ESTABLISHED_VOLUME_THRESHOLD_MARATHON = 50;
const ESTABLISHED_VOLUME_THRESHOLD_HALF = 35;
const ESTABLISHED_LONG_RUN_THRESHOLD_MARATHON = 24;
const ESTABLISHED_LONG_RUN_THRESHOLD_HALF = 16;

function round1(x: number): number {
  return Math.round(x * 10) / 10;
}

function clamp(x: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, x));
}

export type AmbitionTier = 'base' | 'performance' | 'competitive';
export type PlanArchetype = 'development' | 'established';

interface AmbitionMultipliers {
  volumeMultiplier: number;
  longRunMultiplier: number;
}

const AMBITION_MULTIPLIERS: Record<AmbitionTier, AmbitionMultipliers> = {
  base:        { volumeMultiplier: 1.00, longRunMultiplier: 1.00 },
  performance: { volumeMultiplier: 1.12, longRunMultiplier: 1.05 },
  competitive: { volumeMultiplier: 1.20, longRunMultiplier: 1.10 },
};

export function detectPlanArchetype(
  startingWeeklyKm: number,
  startingLongestRunKm: number,
  raceDistanceKm: number
): PlanArchetype {
  const isMarathon = raceDistanceKm >= 42;
  const isHalf = raceDistanceKm >= 21 && raceDistanceKm < 42;

  if (isMarathon) {
    const volumeEstablished = startingWeeklyKm >= ESTABLISHED_VOLUME_THRESHOLD_MARATHON;
    const longRunEstablished = startingLongestRunKm >= ESTABLISHED_LONG_RUN_THRESHOLD_MARATHON;
    if (volumeEstablished && longRunEstablished) {
      return 'established';
    }
  } else if (isHalf) {
    const volumeEstablished = startingWeeklyKm >= ESTABLISHED_VOLUME_THRESHOLD_HALF;
    const longRunEstablished = startingLongestRunKm >= ESTABLISHED_LONG_RUN_THRESHOLD_HALF;
    if (volumeEstablished && longRunEstablished) {
      return 'established';
    }
  }

  return 'development';
}

export interface StructuralGuidance {
  weeklyVolumes: number[];
  longRunTargets: number[];
  cutbackWeeks: number[];
  peakWeek: number;
  taperStartWeek: number;
  peakCapped: boolean;
  ambitionTier: AmbitionTier;
  qualitySessionsPerWeek: number;
  planArchetype: PlanArchetype;
}

function isDeloadWeek(weekIndex: number): boolean {
  return (weekIndex + 1) % DELOAD_EVERY === 0;
}

function computeTaperWeeks(raceDistanceKm: number, totalWeeks: number): number {
  const raw = Math.round(raceDistanceKm / 21);
  const clamped = clamp(raw, 1, 3);
  const maxByDuration = Math.max(1, Math.floor(totalWeeks * 0.2));
  return Math.min(clamped, maxByDuration);
}

export interface LongRunStructure {
  maxMpKmPerRun: number;
  minMpKmPerRun: number;
  maxMpFractionOfLongRun: number;
  qualitySessionsPerWeek: number;
}

export const LONG_RUN_STRUCTURE_BY_TIER: Record<AmbitionTier, LongRunStructure> = {
  base:        { maxMpKmPerRun: 6,  minMpKmPerRun: 0,  maxMpFractionOfLongRun: 0.60, qualitySessionsPerWeek: 1 },
  performance: { maxMpKmPerRun: 12, minMpKmPerRun: 8,  maxMpFractionOfLongRun: 0.60, qualitySessionsPerWeek: 2 },
  competitive: { maxMpKmPerRun: 18, minMpKmPerRun: 12, maxMpFractionOfLongRun: 0.60, qualitySessionsPerWeek: 2 },
};

export function parseRaceDistanceKm(raceDistanceStr: string): number {
  const s = raceDistanceStr.toLowerCase().trim();
  if (s.includes('half marathon') || s.includes('half')) return 21.1;
  if (s.includes('marathon')) return 42.2;
  if (s.includes('ultra')) return 60;
  const match = s.match(/(\d+(\.\d+)?)/);
  if (match) return parseFloat(match[1]);
  return 0;
}

export function isMarathonLikeRace(raceDistanceKm: number): boolean {
  return raceDistanceKm > MARATHON_THRESHOLD_KM;
}

export function isMicroPlan(totalWeeks: number): boolean {
  return totalWeeks >= MIN_PLAN_WEEKS && totalWeeks <= MICRO_PLAN_THRESHOLD_WEEKS;
}

export function validatePlanDuration(totalWeeks: number): { valid: boolean; clampedWeeks: number; message?: string } {
  if (totalWeeks < MIN_PLAN_WEEKS) {
    return {
      valid: false,
      clampedWeeks: MIN_PLAN_WEEKS,
      message: `Plans must be at least ${MIN_PLAN_WEEKS} weeks. Your request has been adjusted.`,
    };
  }
  if (totalWeeks > MAX_PLAN_WEEKS) {
    return {
      valid: false,
      clampedWeeks: MAX_PLAN_WEEKS,
      message: `Plans are limited to ${MAX_PLAN_WEEKS} weeks to ensure effective and reliable training progression. Your request has been adjusted to ${MAX_PLAN_WEEKS} weeks.`,
    };
  }
  return { valid: true, clampedWeeks: totalWeeks };
}

export { MIN_PLAN_WEEKS, MAX_PLAN_WEEKS, MICRO_PLAN_THRESHOLD_WEEKS };

export function buildStructuralGuidance(params: {
  startingWeeklyKm: number;
  startingLongestRunKm: number;
  totalWeeks: number;
  raceDistanceKm: number;
  paceMinPerKm?: number;
  trainingFocus?: 'durability' | 'performance';
  ambitionTier?: AmbitionTier;
  daysPerWeek?: number;
  forceArchetype?: PlanArchetype;
}): StructuralGuidance {
  const {
    startingWeeklyKm,
    startingLongestRunKm,
    totalWeeks: rawTotalWeeks,
    raceDistanceKm,
    paceMinPerKm = DEFAULT_PACE_MIN_PER_KM,
    ambitionTier = 'base',
    daysPerWeek = 4,
    forceArchetype,
  } = params;

  const { clampedWeeks } = validatePlanDuration(rawTotalWeeks);
  const totalWeeks = clampedWeeks;

  const isMicro = isMicroPlan(totalWeeks);

  const planArchetype = forceArchetype ?? detectPlanArchetype(startingWeeklyKm, startingLongestRunKm, raceDistanceKm);
  const isEstablished = planArchetype === 'established';

  const effectiveRampRate = isMicro
    ? MICRO_RAMP_RATE
    : isEstablished
      ? ESTABLISHED_RAMP_RATE
      : RAMP_RATE;

  const effectiveAmbitionTier: AmbitionTier = isMicro ? 'base' : ambitionTier;
  const { volumeMultiplier, longRunMultiplier } = AMBITION_MULTIPLIERS[effectiveAmbitionTier];

  const taperWeeks = raceDistanceKm > 0 ? computeTaperWeeks(raceDistanceKm, totalWeeks) : 0;
  const buildWeeks = Math.max(1, totalWeeks - taperWeeks);

  const structuralVolumes: number[] = [];
  const actualVolumes: number[] = [];
  const deloadFlags: boolean[] = [];
  let structuralVolume = startingWeeklyKm;

  const shouldDeload = (weekIndex: number): boolean => {
    if (isMicro) {
      return false;
    }
    return isDeloadWeek(weekIndex);
  };

  for (let week = 0; week < buildWeeks; week++) {
    const isDeload = shouldDeload(week);

    if (isDeload) {
      structuralVolumes.push(structuralVolume);
      actualVolumes.push(round1(structuralVolume * (1 - DELOAD_DROP)));
    } else {
      if (isEstablished) {
        const buildPhaseProgress = week / Math.max(1, buildWeeks - 1);
        const maintainUntil = 0.4;
        const peakAt = 0.85;

        if (buildPhaseProgress < maintainUntil) {
          structuralVolumes.push(structuralVolume);
          actualVolumes.push(structuralVolume);
        } else if (buildPhaseProgress < peakAt) {
          const progressInBuildPhase = (buildPhaseProgress - maintainUntil) / (peakAt - maintainUntil);
          const growthFactor = 1 + (effectiveRampRate * progressInBuildPhase);
          structuralVolume = round1(startingWeeklyKm * growthFactor);
          structuralVolumes.push(structuralVolume);
          actualVolumes.push(structuralVolume);
        } else {
          structuralVolumes.push(structuralVolume);
          actualVolumes.push(structuralVolume);
        }
      } else {
        structuralVolume = round1(structuralVolume * (1 + effectiveRampRate));
        structuralVolumes.push(structuralVolume);
        actualVolumes.push(structuralVolume);
      }
    }
    deloadFlags.push(isDeload);
  }

  const baseAchievablePeakVolume = actualVolumes.length > 0
    ? Math.max(...actualVolumes)
    : structuralVolume;

  const scaledVolumes = actualVolumes.map(v => round1(v * volumeMultiplier));

  const achievablePeakVolume = scaledVolumes.length > 0
    ? Math.max(...scaledVolumes)
    : round1(structuralVolume * volumeMultiplier);

  const desiredPeakVolume = achievablePeakVolume;
  const peakCapped = volumeMultiplier > 1.0;

  const taperStartWeek = buildWeeks;
  let peakWeek = scaledVolumes.indexOf(achievablePeakVolume);
  if (peakWeek === -1) peakWeek = buildWeeks - 1;

  const TAPER_VOL_MULTS: Record<number, number[]> = {
    1: [0.65],
    2: [0.80, 0.55],
    3: [1.00, 0.80, 0.55],
  };
  const taperVolMults = TAPER_VOL_MULTS[taperWeeks] ?? TAPER_VOL_MULTS[2];

  for (let t = 0; t < taperWeeks; t++) {
    const taperVolume = round1(desiredPeakVolume * taperVolMults[t]);
    structuralVolumes.push(desiredPeakVolume);
    scaledVolumes.push(taperVolume);
    deloadFlags.push(false);
  }

  const isMarathonBuild = isMarathonLikeRace(raceDistanceKm);

  let baseSpecificityTarget: number;
  if (isMicro) {
    const maxLongRunGrowth = startingLongestRunKm * (1 + MICRO_LONG_RUN_GROWTH_CAP);
    const normalTarget = isMarathonBuild
      ? Math.min(raceDistanceKm * SPECIFICITY_RATIO_MARATHON_LIKE, MAX_LONG_RUN_KM)
      : raceDistanceKm > 0
        ? Math.min(raceDistanceKm * SPECIFICITY_RATIO_SHORT, 21)
        : 0;
    baseSpecificityTarget = Math.min(normalTarget, maxLongRunGrowth);
  } else {
    baseSpecificityTarget = isMarathonBuild
      ? Math.min(raceDistanceKm * SPECIFICITY_RATIO_MARATHON_LIKE, MAX_LONG_RUN_KM)
      : raceDistanceKm > 0
        ? Math.min(raceDistanceKm * SPECIFICITY_RATIO_SHORT, 21)
        : 0;
  }

  const specificityTarget = Math.min(
    baseSpecificityTarget * longRunMultiplier,
    MAX_LONG_RUN_KM
  );

  const durationCapKm = MAX_DURATION_MINUTES / paceMinPerKm;

  const longRunTargets: number[] = [];

  for (let i = 0; i < totalWeeks; i++) {
    const isDeload = deloadFlags[i];
    const sv = structuralVolumes[i];
    const isTaper = i >= buildWeeks;

    let proposed: number;

    if (i === 0) {
      proposed = startingLongestRunKm;
    } else if (isTaper) {
      const peakLr = longRunTargets.length > 0
        ? Math.max(...longRunTargets.slice(0, buildWeeks))
        : startingLongestRunKm;
      const TAPER_LR_MULTS: Record<number, number[]> = {
        1: [0.45],
        2: [0.70, 0.45],
        3: [1.00, 0.70, 0.45],
      };
      const lrMults = TAPER_LR_MULTS[taperWeeks] ?? TAPER_LR_MULTS[2];
      const taperPos = i - buildWeeks;
      const rawLr = peakLr * lrMults[taperPos];
      const previousReference = taperPos === 0
        ? peakLr
        : longRunTargets[longRunTargets.length - 1];
      proposed = Math.min(rawLr, previousReference - 0.5);
    } else if (isDeload && isMarathonBuild) {
      proposed = longRunTargets[i - 1];
    } else if (isDeload) {
      proposed = longRunTargets[i - 1] * (1 - DELOAD_DROP);
    } else if (specificityTarget > 0) {
      const prev = longRunTargets[i - 1];
      const remainingBuildWeeks = Math.max(1, buildWeeks - i);
      const remainingDistance = specificityTarget - prev;
      const destinationStep = remainingDistance / remainingBuildWeeks;

      const effectiveMinStep = isMicro ? 0 : MIN_BUILD_STEP_KM;
      const effectiveStep = Math.max(destinationStep, effectiveMinStep);

      const volumeRatio = structuralVolumes[i - 1] > 0
        ? structuralVolumes[i] / structuralVolumes[i - 1]
        : 1;

      proposed = Math.max(prev * volumeRatio, prev + effectiveStep);
    } else {
      const prev = longRunTargets[i - 1];
      const volumeRatio = structuralVolumes[i - 1] > 0
        ? sv / structuralVolumes[i - 1]
        : 1;
      proposed = prev * volumeRatio;
    }

    // FREQUENCY-AWARE LONG RUN CAP:
    // If training 1 day/week, long run = 100% of volume
    // If training 2 days/week, long run can be up to 80% of volume
    // If training 3+ days/week, use standard 60% cap
    const frequencyAwareLongRunCap = daysPerWeek <= 1 ? 1.0
      : daysPerWeek === 2 ? 0.80
      : LONG_RUN_VOLUME_CAP;

    // Use scaled volume for ceiling calculation so higher tiers can have proportionally longer long runs
    const scaledSv = i < scaledVolumes.length ? scaledVolumes[i] : sv * volumeMultiplier;

    const ceiling = Math.min(
      scaledSv * frequencyAwareLongRunCap,
      MAX_LONG_RUN_KM,
      durationCapKm
    );

    const finalValue = round1(Math.max(1, Math.min(proposed, ceiling)));
    longRunTargets.push(finalValue);
  }

  const cutbackWeeks: number[] = [];
  for (let i = 0; i < buildWeeks; i++) {
    if (deloadFlags[i]) cutbackWeeks.push(i);
  }

  const tierStructure = LONG_RUN_STRUCTURE_BY_TIER[effectiveAmbitionTier];

  return {
    weeklyVolumes: scaledVolumes,
    longRunTargets,
    cutbackWeeks,
    peakWeek,
    taperStartWeek,
    peakCapped,
    ambitionTier: effectiveAmbitionTier,
    qualitySessionsPerWeek: tierStructure.qualitySessionsPerWeek,
    planArchetype,
  };
}
