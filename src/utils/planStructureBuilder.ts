const RAMP_RATE = 0.06;
const DELOAD_EVERY = 4;
const DELOAD_DROP = 0.12;
const MAX_LONG_RUN_KM = 32;
const MAX_DURATION_MINUTES = 180;
const SPECIFICITY_RATIO = 0.75;
const SHORT_RACE_SPECIFICITY_RATIO = 1.2;
const MIN_BUILD_STEP_KM = 0.5;
const DEFAULT_PACE_MIN_PER_KM = 6.0;
const LONG_RUN_VOLUME_CAP = 0.60;
const MARATHON_THRESHOLD_KM = 21;

const ESTABLISHED_RAMP_RATE = 0.02;
const ESTABLISHED_VOLUME_THRESHOLD_MARATHON = 50;
const ESTABLISHED_VOLUME_THRESHOLD_HALF = 35;
const ESTABLISHED_LONG_RUN_THRESHOLD_MARATHON = 24;
const ESTABLISHED_LONG_RUN_THRESHOLD_HALF = 16;

export type AmbitionTier = 'base' | 'performance' | 'competitive';
export type PlanArchetype = 'development' | 'established';

interface AmbitionMultipliers {
  volumeMultiplier: number;
  longRunMultiplier: number;
}

const AMBITION_MULTIPLIERS: Record<AmbitionTier, AmbitionMultipliers> = {
  base:        { volumeMultiplier: 1.00, longRunMultiplier: 1.00 },
  performance: { volumeMultiplier: 1.12, longRunMultiplier: 1.00 },
  competitive: { volumeMultiplier: 1.20, longRunMultiplier: 1.00 },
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
  planArchetype?: PlanArchetype;
}

function isDeloadWeek(weekIndex: number): boolean {
  return (weekIndex + 1) % DELOAD_EVERY === 0;
}

function computeTaperWeeks(raceDistanceKm: number, totalWeeks: number): number {
  const raw = Math.round(raceDistanceKm / 21);
  const clamped = Math.max(1, Math.min(3, raw));
  const maxByDuration = Math.max(1, Math.floor(totalWeeks * 0.2));
  return Math.min(clamped, maxByDuration);
}

function computeMaxVolumeReduction(raceDistanceKm: number): number {
  return 0.15 + raceDistanceKm / 200;
}

function applyCaps(
  proposed: number,
  structuralVolume: number,
  paceMinPerKm: number,
): number {
  const ceiling = Math.min(
    structuralVolume * LONG_RUN_VOLUME_CAP,
    MAX_LONG_RUN_KM,
    MAX_DURATION_MINUTES / paceMinPerKm
  );
  return Math.max(Math.min(proposed, ceiling), 1);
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
  if (s.includes('marathon') && !s.includes('half')) return 42.2;
  if (s.includes('half') || s === '21k' || s === '21 km') return 21.1;
  if (s.includes('ultra')) return 60;
  const match = s.match(/(\d+(\.\d+)?)/);
  if (match) return parseFloat(match[1]);
  return 0;
}

export function buildStructuralGuidance(params: {
  startingWeeklyKm: number;
  startingLongestRunKm: number;
  totalWeeks: number;
  raceDistanceKm: number;
  paceMinPerKm?: number;
  trainingFocus?: 'durability' | 'performance';
  ambitionTier?: AmbitionTier;
  forceArchetype?: PlanArchetype;
}): StructuralGuidance {
  const {
    startingWeeklyKm,
    startingLongestRunKm,
    totalWeeks,
    raceDistanceKm,
    paceMinPerKm = DEFAULT_PACE_MIN_PER_KM,
    ambitionTier = 'base',
    forceArchetype,
  } = params;

  const planArchetype = forceArchetype ?? detectPlanArchetype(startingWeeklyKm, startingLongestRunKm, raceDistanceKm);
  const isEstablished = planArchetype === 'established';

  const effectiveRampRate = isEstablished ? ESTABLISHED_RAMP_RATE : RAMP_RATE;
  const { volumeMultiplier, longRunMultiplier } = AMBITION_MULTIPLIERS[ambitionTier];

  const taperWeeks = raceDistanceKm > 0 ? computeTaperWeeks(raceDistanceKm, totalWeeks) : 0;
  const buildWeeks = totalWeeks - taperWeeks;
  const maxReduction = raceDistanceKm > 0 ? computeMaxVolumeReduction(raceDistanceKm) : 0.25;

  const structuralVolumes: number[] = [];
  const actualVolumes: number[] = [];
  const deloadFlags: boolean[] = [];
  let structural = startingWeeklyKm;

  for (let week = 0; week < buildWeeks; week++) {
    const deload = isDeloadWeek(week);
    if (week === 0) {
      structuralVolumes.push(structural);
      actualVolumes.push(structural);
    } else if (deload) {
      structuralVolumes.push(Math.round(structural * 10) / 10);
      actualVolumes.push(Math.round(structural * (1 - DELOAD_DROP) * 10) / 10);
    } else {
      if (isEstablished) {
        const buildPhaseProgress = week / Math.max(1, buildWeeks - 1);
        const maintainUntil = 0.4;
        const peakAt = 0.85;

        if (buildPhaseProgress < maintainUntil) {
          structuralVolumes.push(structural);
          actualVolumes.push(structural);
        } else if (buildPhaseProgress < peakAt) {
          const progressInBuildPhase = (buildPhaseProgress - maintainUntil) / (peakAt - maintainUntil);
          const growthFactor = 1 + (effectiveRampRate * progressInBuildPhase);
          structural = Math.round(startingWeeklyKm * growthFactor * 10) / 10;
          structuralVolumes.push(structural);
          actualVolumes.push(structural);
        } else {
          structuralVolumes.push(structural);
          actualVolumes.push(structural);
        }
      } else {
        structural = Math.round(structural * (1 + effectiveRampRate) * 10) / 10;
        structuralVolumes.push(structural);
        actualVolumes.push(structural);
      }
    }
    deloadFlags.push(deload);
  }

  const achievablePeak = structuralVolumes.length > 0
    ? Math.max(...structuralVolumes)
    : structural;

  const desiredPeak = Math.round(achievablePeak * volumeMultiplier * 10) / 10;
  const peakCapped = desiredPeak > achievablePeak;
  const structuralPeak = achievablePeak;

  const taperStartWeek = buildWeeks;
  let peakWeek = structuralVolumes.indexOf(structuralPeak);
  if (peakWeek === -1) peakWeek = buildWeeks - 1;

  const TAPER_VOL_MULTS: Record<number, number[]> = {
    1: [0.65],
    2: [0.80, 0.55],
    3: [1.00, 0.80, 0.55],
  };
  const taperVolMults = TAPER_VOL_MULTS[taperWeeks] ?? TAPER_VOL_MULTS[2];

  for (let t = 0; t < taperWeeks; t++) {
    const rawVol = Math.round(structuralPeak * taperVolMults[t] * 10) / 10;
    const prevVol = t === 0 ? structuralPeak + 1 : actualVolumes[actualVolumes.length - 1];
    const vol = Math.min(rawVol, prevVol - 0.1);
    structuralVolumes.push(structuralPeak);
    actualVolumes.push(Math.round(vol * 10) / 10);
    deloadFlags.push(false);
  }

  const isMarathonBuild = raceDistanceKm > MARATHON_THRESHOLD_KM;
  const baseSpecificity = isMarathonBuild
    ? Math.min(raceDistanceKm * SPECIFICITY_RATIO, MAX_LONG_RUN_KM)
    : raceDistanceKm > 0
      ? Math.min(raceDistanceKm * SHORT_RACE_SPECIFICITY_RATIO, MARATHON_THRESHOLD_KM)
      : 0;
  const specificityTarget = baseSpecificity > 0
    ? Math.min(baseSpecificity * longRunMultiplier, MAX_LONG_RUN_KM)
    : 0;

  const totalBuildWeeksForLR = specificityTarget > 0
    ? deloadFlags.slice(0, buildWeeks).filter((d, i) => i > 0 && !d).length
    : 0;

  const longRunTargets: number[] = [];
  let buildWeeksSoFar = 0;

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
      const rawLr = Math.round(peakLr * lrMults[taperPos] * 10) / 10;
      const prevLr = taperPos === 0 ? peakLr + 1 : longRunTargets[longRunTargets.length - 1];
      proposed = Math.min(rawLr, prevLr - 0.5);
    } else if (isDeload) {
      proposed = (specificityTarget > 0 && !isMarathonBuild) ? longRunTargets[i - 1] : longRunTargets[i - 1] * (1 - DELOAD_DROP);
    } else if (specificityTarget > 0) {
      const prev = longRunTargets[i - 1];
      buildWeeksSoFar++;
      const remainingBuildWeeks = Math.max(1, totalBuildWeeksForLR - buildWeeksSoFar + 1);
      const remainingDistance = specificityTarget - prev;
      const destinationStep = remainingDistance / remainingBuildWeeks;
      const effectiveStep = isEstablished ? Math.max(destinationStep, 0) : Math.max(destinationStep, MIN_BUILD_STEP_KM);
      const volumeRatio = sv / (structuralVolumes[i - 1] > 0 ? structuralVolumes[i - 1] : 1);
      proposed = Math.max(prev * volumeRatio, prev + effectiveStep);
    } else {
      const prev = longRunTargets[i - 1];
      const volumeRatio = sv / (structuralVolumes[i - 1] > 0 ? structuralVolumes[i - 1] : 1);
      proposed = prev * volumeRatio;
    }

    const capped = applyCaps(proposed, sv, paceMinPerKm);
    let rounded = Math.round(Math.max(1, capped) * 10) / 10;

    if (i > 0 && !isDeload && !isTaper && !isEstablished) {
      const prev = longRunTargets[i - 1];
      if (rounded <= prev) {
        const maxStep = Math.round(prev * 1.10 * 10) / 10;
        rounded = Math.min(prev + 1, maxStep);
      }
    }

    longRunTargets.push(rounded);
  }

  const cutbackWeeks: number[] = [];
  for (let i = 0; i < buildWeeks; i++) {
    if (deloadFlags[i]) cutbackWeeks.push(i);
  }

  return {
    weeklyVolumes: actualVolumes,
    longRunTargets,
    cutbackWeeks,
    peakWeek,
    taperStartWeek,
    peakCapped,
    planArchetype,
  };
}
