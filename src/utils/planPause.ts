import { buildStructuralGuidance } from './planStructureBuilder';
import { computeTaperWeeks } from './weeklyProgressionEngine';
import { logger } from './logger';

export const LONG_PAUSE_ADVISORY_DAYS = 42;
export const MAX_RAMP_RATE = 0.06;

export interface PauseResult {
  planStatus: 'paused';
  pauseStartDate: string;
  pauseWeekIndex: number;
  pauseStructuralVolume: number;
  pauseLongRunTarget: number;
}

export interface ResumeResult {
  planStatus: 'active';
  newRaceDate: string;
  pauseDurationDays: number;
  totalPausedDays: number;
  weeklyVolumes: number[];
  longRunTargets: number[];
  cutbackWeeks: number[];
  peakWeek: number;
  taperWeeks: number;
  taperStartWeek: number;
  showRebuildAdvisory: boolean;
  rampViolation: boolean;
}

export interface ResumePlanParams {
  pauseStartDate: string;
  pauseWeekIndex: number;
  pauseStructuralVolume: number;
  pauseLongRunTarget: number;
  totalPausedDaysBefore: number;
  originalRaceDate: string;
  currentRaceDate: string;
  raceDistanceKm: number;
  startingWeeklyKm: number;
  startingLongestRunKm: number;
  paceMinPerKm?: number;
  trainingFocus?: 'durability' | 'performance';
  resumeDate?: string;
}

export function buildPauseResult(
  currentDate: string,
  weekIndex: number,
  structuralVolume: number,
  longRunTarget: number
): PauseResult {
  return {
    planStatus: 'paused',
    pauseStartDate: currentDate,
    pauseWeekIndex: weekIndex,
    pauseStructuralVolume: structuralVolume,
    pauseLongRunTarget: longRunTarget,
  };
}

export function daysBetween(isoA: string, isoB: string): number {
  const a = new Date(isoA);
  const b = new Date(isoB);
  return Math.round((b.getTime() - a.getTime()) / (1000 * 60 * 60 * 24));
}

export function addDaysToDate(isoDate: string, days: number): string {
  const d = new Date(isoDate);
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0];
}

export function resumePlan(params: ResumePlanParams): ResumeResult {
  const {
    pauseStartDate,
    pauseWeekIndex,
    pauseStructuralVolume,
    pauseLongRunTarget,
    totalPausedDaysBefore,
    currentRaceDate,
    raceDistanceKm,
    paceMinPerKm = 6.0,
    trainingFocus = 'durability',
    resumeDate,
  } = params;

  const today = resumeDate ?? new Date().toISOString().split('T')[0];
  const pauseDurationDays = Math.max(0, daysBetween(pauseStartDate, today));
  const totalPausedDays = totalPausedDaysBefore + pauseDurationDays;

  const newRaceDate = addDaysToDate(currentRaceDate, pauseDurationDays);

  const weeksToRace = Math.max(1, Math.ceil(daysBetween(today, newRaceDate) / 7));
  const taperWeeks = raceDistanceKm > 0 ? computeTaperWeeks(raceDistanceKm, weeksToRace) : 0;
  const buildWeeksRemaining = Math.max(1, weeksToRace - taperWeeks);

  const guidance = buildStructuralGuidance({
    startingWeeklyKm: pauseStructuralVolume,
    startingLongestRunKm: pauseLongRunTarget,
    totalWeeks: buildWeeksRemaining + taperWeeks,
    raceDistanceKm,
    paceMinPerKm,
    trainingFocus,
  });

  let rampViolation = false;
  const vols = guidance.weeklyVolumes;
  for (let i = 2; i < vols.length; i++) {
    const prev = vols[i - 1];
    const curr = vols[i];
    const prevPrev = vols[i - 2];
    const isDeloadBounce = prev < prevPrev;
    if (!isDeloadBounce && prev > 0 && curr > prev) {
      const rate = (curr - prev) / prev;
      if (rate > MAX_RAMP_RATE + 0.001) {
        rampViolation = true;
        break;
      }
    }
  }

  const showRebuildAdvisory = pauseDurationDays > LONG_PAUSE_ADVISORY_DAYS;

  logger.info('[PlanPause] Plan resumed', {
    pauseDurationDays,
    totalPausedDays,
    pauseWeekIndex,
    newRaceDate,
    weeksToRace,
    taperWeeks,
    newProjectedPeakVolume: Math.max(...guidance.weeklyVolumes),
    showRebuildAdvisory,
    rampViolation,
  });

  return {
    planStatus: 'active',
    newRaceDate,
    pauseDurationDays,
    totalPausedDays,
    weeklyVolumes: guidance.weeklyVolumes,
    longRunTargets: guidance.longRunTargets,
    cutbackWeeks: guidance.cutbackWeeks,
    peakWeek: guidance.peakWeek,
    taperWeeks,
    taperStartWeek: guidance.taperStartWeek,
    showRebuildAdvisory,
    rampViolation,
  };
}

export function formatPauseDuration(days: number): string {
  if (days === 1) return '1 day';
  if (days < 7) return `${days} days`;
  const weeks = Math.floor(days / 7);
  const remainder = days % 7;
  if (remainder === 0) return weeks === 1 ? '1 week' : `${weeks} weeks`;
  return `${weeks}w ${remainder}d`;
}
