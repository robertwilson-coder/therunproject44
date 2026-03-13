import {
  generateDetailedWeeklyVolumePlan,
  getStructuralPeak,
  getStructuralVolumesForLongRunModel,
  computeTaperWeeks,
  computeMaxVolumeReduction,
} from "./weeklyProgressionEngine";
import { generateLongestRunPlan } from "./longRunModel";
import { buildStructuralGuidance, detectPlanArchetype } from "./planStructureBuilder";

const MAX_VOLUME_INCREASE_RATE = 0.06;
const ESTABLISHED_RAMP_RATE = 0.02;
const DELOAD_REDUCTION_RATE = 0.12;
const DELOAD_CYCLE_LENGTH = 4;
const DEFAULT_PACE_MIN_PER_KM = 6.0;
const MARATHON_THRESHOLD_KM = 21;
const MAX_LONG_RUN_KM = 32;
const MAX_DURATION_MINUTES = 180;

function round1(x: number): number {
  return Math.round(x * 10) / 10;
}

function clamp(x: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, x));
}

function isMarathonLikeRace(raceDistanceKm: number): boolean {
  return raceDistanceKm > MARATHON_THRESHOLD_KM;
}

export type ReadinessTier = "green" | "orange" | "dark_orange" | "red";

export interface FeasibilityParams {
  currentWeeklyVolume: number;
  currentLongestRun: number;
  raceDistance: number;
  weeksToRace: number;
  assumedPaceMinPerKm?: number;
}

export interface FeasibilityResult {
  projectedPeakVolume: number;
  projectedPeakLongestRun: number;
  readinessTier: ReadinessTier;
}

export function isDeloadWeek(weekIndex: number): boolean {
  return (weekIndex + 1) % DELOAD_CYCLE_LENGTH === 0;
}

export function applyBuildWeek(currentVolume: number): number {
  return currentVolume * (1 + MAX_VOLUME_INCREASE_RATE);
}

export function applyDeloadWeek(currentVolume: number): number {
  return currentVolume * (1 - DELOAD_REDUCTION_RATE);
}

export function getLongRunGreenFactor(raceDistance: number): number {
  return clamp(1.15 - 0.01 * raceDistance, 0.72, 1.10);
}

export function getRequiredThresholds(raceDistance: number, paceMinPerKm = DEFAULT_PACE_MIN_PER_KM): {
  green: { peakVolume: number; longestRun: number };
  orange: { peakVolume: number; longestRun: number };
  dark_orange: { peakVolume: number; longestRun: number };
} {
  const lrGreenFactor = getLongRunGreenFactor(raceDistance);
  const lrOrangeFactor = lrGreenFactor - 0.10;
  const lrDarkFactor = lrGreenFactor - 0.20;

  const maxDistFrom3Hours = MAX_DURATION_MINUTES / paceMinPerKm;

  const lrGreen = Math.min(raceDistance * lrGreenFactor, MAX_LONG_RUN_KM, maxDistFrom3Hours);
  const lrOrange = Math.min(raceDistance * lrOrangeFactor, MAX_LONG_RUN_KM, maxDistFrom3Hours);
  const lrDark = Math.min(raceDistance * lrDarkFactor, MAX_LONG_RUN_KM, maxDistFrom3Hours);

  const vGreen = raceDistance * 1.2;
  const vOrange = vGreen * 0.9;
  const vDark = vGreen * 0.8;

  return {
    green: {
      peakVolume: round1(vGreen),
      longestRun: round1(lrGreen),
    },
    orange: {
      peakVolume: round1(vOrange),
      longestRun: round1(lrOrange),
    },
    dark_orange: {
      peakVolume: round1(vDark),
      longestRun: round1(lrDark),
    },
  };
}

export function projectPeakVolume(
  startVolume: number,
  weeksToRace: number,
  raceDistance = 0,
  startLongestRun = 0
): number {
  if (raceDistance > 0 && startLongestRun > 0 && weeksToRace >= 4) {
    const sg = buildStructuralGuidance({
      startingWeeklyKm: startVolume,
      startingLongestRunKm: startLongestRun,
      totalWeeks: weeksToRace,
      raceDistanceKm: raceDistance,
      ambitionTier: 'base',
    });
    const taperStart = sg.taperStartWeek;
    const buildVolumes = sg.weeklyVolumes.slice(0, taperStart);
    return buildVolumes.length > 0 ? Math.max(...buildVolumes) : startVolume;
  }

  const plan = generateDetailedWeeklyVolumePlan({
    startingVolume: startVolume,
    weeks: weeksToRace,
    rampRate: MAX_VOLUME_INCREASE_RATE,
    deloadEvery: DELOAD_CYCLE_LENGTH,
    deloadDrop: DELOAD_REDUCTION_RATE,
    raceDistance,
  });

  const buildEntries = plan.filter(e => !e.isTaper);
  const achievablePeak = buildEntries.length > 0
    ? Math.max(...buildEntries.map(e => e.actualVolume))
    : startVolume;

  return round1(achievablePeak);
}

export function projectPeakLongestRun(
  startLongestRun: number,
  startVolume: number,
  weeksToRace: number,
  raceDistance: number,
  paceMinPerKm: number
): number {
  if (raceDistance > 0 && startLongestRun > 0 && weeksToRace >= 4) {
    const sg = buildStructuralGuidance({
      startingWeeklyKm: startVolume,
      startingLongestRunKm: startLongestRun,
      totalWeeks: weeksToRace,
      raceDistanceKm: raceDistance,
      paceMinPerKm,
      ambitionTier: 'base',
    });
    const taperStart = sg.taperStartWeek;
    const buildLongRuns = sg.longRunTargets.slice(0, taperStart);
    return buildLongRuns.length > 0 ? Math.max(...buildLongRuns) : startLongestRun;
  }

  const plan = generateDetailedWeeklyVolumePlan({
    startingVolume: startVolume,
    weeks: weeksToRace,
    rampRate: MAX_VOLUME_INCREASE_RATE,
    deloadEvery: DELOAD_CYCLE_LENGTH,
    deloadDrop: DELOAD_REDUCTION_RATE,
    raceDistance,
  });

  const buildOnlyEntries = plan.filter(e => !e.isTaper);
  const entriesForLongRun = buildOnlyEntries.length > 0 ? buildOnlyEntries : plan;
  const structuralVolumes = getStructuralVolumesForLongRunModel(entriesForLongRun);
  const deloadFlags = entriesForLongRun.map(e => e.isDeload);

  const longRunPlan = generateLongestRunPlan({
    weeklyVolumes: structuralVolumes,
    startingLongestRun: startLongestRun,
    raceDistance,
    estimatedPaceMinPerKm: paceMinPerKm,
    deloadFlags,
  });

  const peak = longRunPlan.length > 0 ? Math.max(...longRunPlan) : startLongestRun;
  return round1(peak);
}

export function deriveReadinessTier(
  projectedPeakVolume: number,
  projectedPeakLongestRun: number,
  raceDistance: number,
  paceMinPerKm = DEFAULT_PACE_MIN_PER_KM
): ReadinessTier {
  const thresholds = getRequiredThresholds(raceDistance, paceMinPerKm);
  const isLongRace = isMarathonLikeRace(raceDistance);

  const lrGreen = thresholds.green.longestRun;
  const lrOrange = thresholds.orange.longestRun;
  const lrDark = thresholds.dark_orange.longestRun;
  const vGreen = thresholds.green.peakVolume;
  const vOrange = thresholds.orange.peakVolume;
  const vDark = thresholds.dark_orange.peakVolume;

  if (isLongRace) {
    if (projectedPeakLongestRun < lrDark) {
      return "red";
    }

    if (projectedPeakLongestRun >= lrGreen) {
      if (projectedPeakVolume >= vGreen) return "green";
      if (projectedPeakVolume >= vOrange) return "orange";
      return "dark_orange";
    }

    if (projectedPeakLongestRun >= lrOrange) {
      if (projectedPeakVolume >= vOrange) return "orange";
      if (projectedPeakVolume >= vDark) return "dark_orange";
      return "red";
    }

    if (projectedPeakVolume >= vDark) return "dark_orange";
    return "red";
  }

  if (projectedPeakVolume >= vGreen && projectedPeakLongestRun >= lrGreen) {
    return "green";
  }

  if (projectedPeakVolume >= vOrange && projectedPeakLongestRun >= lrOrange) {
    return "orange";
  }

  if (projectedPeakVolume >= vDark && projectedPeakLongestRun >= lrDark) {
    return "dark_orange";
  }

  return "red";
}

export function calculateRaceFeasibility(params: FeasibilityParams): FeasibilityResult {
  const {
    currentWeeklyVolume,
    currentLongestRun,
    raceDistance,
    weeksToRace,
    assumedPaceMinPerKm = DEFAULT_PACE_MIN_PER_KM,
  } = params;

  const projectedPeakVolume = projectPeakVolume(
    currentWeeklyVolume,
    weeksToRace,
    raceDistance,
    currentLongestRun
  );
  const projectedPeakLongestRun = projectPeakLongestRun(
    currentLongestRun,
    currentWeeklyVolume,
    weeksToRace,
    raceDistance,
    assumedPaceMinPerKm
  );

  const readinessTier = deriveReadinessTier(
    projectedPeakVolume,
    projectedPeakLongestRun,
    raceDistance,
    assumedPaceMinPerKm
  );

  return {
    projectedPeakVolume,
    projectedPeakLongestRun,
    readinessTier,
  };
}
