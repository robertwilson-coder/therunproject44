import { buildStructuralGuidance, parseRaceDistanceKm } from './planStructureBuilder';
import { computeTaperWeeks, generateDetailedWeeklyVolumePlan } from './weeklyProgressionEngine';
import { logger } from './logger';

export const RECOVERY_VOLUME_RATIO = 0.85;
export const MAX_RAMP_RATE = 0.06;
export const MAX_LONG_RUN_CAP_KM = 32;
export const LONG_RUN_WEEKLY_VOL_CAP = 0.60;

export interface RecoveryWeekSpec {
  weekIndex: number;
  actualVolume: number;
  structuralVolume: number;
  longRun: number;
  isRecovery: true;
}

export interface RecoveryInsertionResult {
  triggerWeek: number;
  newProjectedPeakVolume: number;
  newProjectedPeakLongRun: number;
  taperWeeks: number;
  weeklyVolumes: number[];
  longRunTargets: number[];
  cutbackWeeks: number[];
  peakWeek: number;
  recoveryWeekSpec: RecoveryWeekSpec;
  rampViolation: boolean;
}

export interface RecoveryInsertionParams {
  currentWeekIndex: number;
  weeksToRace: number;
  currentStructuralVolume: number;
  previousWeekLongRun: number;
  startingWeeklyKm: number;
  startingLongestRunKm: number;
  raceDistanceKm: number;
  paceMinPerKm?: number;
  trainingFocus?: 'durability' | 'performance';
  colourTier?: string;
}

export function insertRecoveryWeek(params: RecoveryInsertionParams): RecoveryInsertionResult {
  const {
    currentWeekIndex,
    weeksToRace,
    currentStructuralVolume,
    previousWeekLongRun,
    startingWeeklyKm,
    startingLongestRunKm,
    raceDistanceKm,
    paceMinPerKm = 6.0,
    trainingFocus = 'durability',
  } = params;

  const recoveryActualVolume = Math.round(currentStructuralVolume * RECOVERY_VOLUME_RATIO * 10) / 10;

  const recoveryLongRun = Math.min(
    previousWeekLongRun,
    recoveryActualVolume * LONG_RUN_WEEKLY_VOL_CAP,
    MAX_LONG_RUN_CAP_KM
  );
  const recoveryLongRunRounded = Math.round(recoveryLongRun * 10) / 10;

  const recoveryWeekSpec: RecoveryWeekSpec = {
    weekIndex: currentWeekIndex,
    actualVolume: recoveryActualVolume,
    structuralVolume: currentStructuralVolume,
    longRun: recoveryLongRunRounded,
    isRecovery: true,
  };

  const taperWeeks = raceDistanceKm > 0
    ? computeTaperWeeks(raceDistanceKm, weeksToRace)
    : 0;

  const buildWeeksRemaining = Math.max(1, weeksToRace - taperWeeks);

  const guidance = buildStructuralGuidance({
    startingWeeklyKm: currentStructuralVolume,
    startingLongestRunKm: recoveryLongRunRounded,
    totalWeeks: buildWeeksRemaining + taperWeeks,
    raceDistanceKm,
    paceMinPerKm,
    trainingFocus,
  });

  const detailedPlan = generateDetailedWeeklyVolumePlan({
    startingVolume: currentStructuralVolume,
    weeks: buildWeeksRemaining + taperWeeks,
    raceDistance: raceDistanceKm,
    taperWeeks,
  });

  let rampViolation = false;
  for (let i = 1; i < detailedPlan.length; i++) {
    const prev = detailedPlan[i - 1];
    const curr = detailedPlan[i];
    if (!curr.isDeload && !curr.isTaper && !prev.isDeload && prev.structuralVolume > 0) {
      const rate = (curr.structuralVolume - prev.structuralVolume) / prev.structuralVolume;
      if (rate > MAX_RAMP_RATE + 0.001) {
        rampViolation = true;
        break;
      }
    }
  }

  const newProjectedPeakVolume = Math.max(...guidance.weeklyVolumes);
  const newProjectedPeakLongRun = Math.max(...guidance.longRunTargets);

  logger.info('[RecoveryInsertion] Recovery week inserted', {
    triggerWeek: currentWeekIndex + 1,
    weeksToRace,
    taperWeeks,
    recoveryActualVolume,
    recoveryLongRun: recoveryLongRunRounded,
    newProjectedPeakVolume,
    newProjectedPeakLongRun,
    rampViolation,
  });

  return {
    triggerWeek: currentWeekIndex + 1,
    newProjectedPeakVolume,
    newProjectedPeakLongRun,
    taperWeeks,
    weeklyVolumes: guidance.weeklyVolumes,
    longRunTargets: guidance.longRunTargets,
    cutbackWeeks: guidance.cutbackWeeks,
    peakWeek: guidance.peakWeek,
    recoveryWeekSpec,
    rampViolation,
  };
}

export function parseRaceDistanceKmFromAnswers(raceDistance: string | undefined): number {
  if (!raceDistance) return 0;
  return parseRaceDistanceKm(raceDistance);
}

const MIN_BUILD_WEEKS_BEFORE_TAPER = 3;

/**
 * Hard gate: returns an error message if recovery insertion is not permitted,
 * or null if it is allowed.
 *
 * Two checks:
 * 1. Today must be before taper start (no structural change inside taper).
 * 2. Insertion must leave at least MIN_BUILD_WEEKS_BEFORE_TAPER build weeks before taper.
 *
 * raceDateISO: plan.race_date (source of truth)
 * taperWeeks: derived from race distance
 * currentWeekStartISO: ISO date of Monday of the week where recovery week would be inserted
 * todayISO: current date
 */
export function guardRecoveryInsertion(params: {
  raceDateISO: string | null;
  taperWeeks: number;
  currentWeekStartISO: string;
  todayISO: string;
}): string | null {
  const { raceDateISO, taperWeeks, currentWeekStartISO, todayISO } = params;

  if (!raceDateISO) return null;

  const raceDate = new Date(raceDateISO);
  if (isNaN(raceDate.getTime())) return null;

  const taperStart = new Date(raceDate);
  taperStart.setDate(taperStart.getDate() - taperWeeks * 7);
  const taperStartISO = taperStart.toISOString().split('T')[0];

  if (todayISO >= taperStartISO) {
    return `Structural plan changes are not permitted during the taper period (taper started ${taperStartISO}). Focus on your race preparation.`;
  }

  const msPerWeek = 7 * 24 * 60 * 60 * 1000;
  const insertionDate = new Date(currentWeekStartISO);
  const weeksAfterInsertion = Math.floor((taperStart.getTime() - insertionDate.getTime()) / msPerWeek) - 1;

  if (weeksAfterInsertion < MIN_BUILD_WEEKS_BEFORE_TAPER) {
    return `Inserting a recovery week here would leave only ${weeksAfterInsertion} build week(s) before taper. A minimum of ${MIN_BUILD_WEEKS_BEFORE_TAPER} build weeks is required. Consider a pause instead.`;
  }

  return null;
}

export function validateRecoveryInsertionConstraints(result: RecoveryInsertionResult): string[] {
  const violations: string[] = [];

  if (result.rampViolation) {
    violations.push(`Ramp rate exceeds ${MAX_RAMP_RATE * 100}% in recomputed weeks`);
  }

  for (const lr of result.longRunTargets) {
    if (lr > MAX_LONG_RUN_CAP_KM) {
      violations.push(`Long run target ${lr}km exceeds ${MAX_LONG_RUN_CAP_KM}km cap`);
      break;
    }
  }

  for (let i = 0; i < result.weeklyVolumes.length; i++) {
    const vol = result.weeklyVolumes[i];
    const lr = result.longRunTargets[i];
    if (vol > 0 && lr / vol > LONG_RUN_WEEKLY_VOL_CAP + 0.01) {
      violations.push(`Long run ${lr}km exceeds 60% of weekly volume ${vol}km at week ${i + 1}`);
      break;
    }
  }

  return violations;
}
