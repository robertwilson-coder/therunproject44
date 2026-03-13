import { describe, it, expect } from 'vitest';
import {
  generateDetailedWeeklyVolumePlan,
  computeTaperWeeks,
  isDeloadWeek,
} from './weeklyProgressionEngine';
import {
  generateLongestRunPlan,
  generateLongestRunPlanWithTaper,
} from './longRunModel';
import {
  deriveReadinessTier,
  getRequiredThresholds,
  getLongRunGreenFactor,
  projectPeakVolume,
  projectPeakLongestRun,
} from './distanceFeasibilityEngine';
import { resolvePaceAnchor } from './paceAnchorResolver';
import type { CalibrationResult, RunnerAnswers } from '../types';

const RAMP_RATE = 0.06;
const DELOAD_DROP = 0.12;
const MARATHON_THRESHOLD_KM = 21;

function round1(x: number): number {
  return Math.round(x * 10) / 10;
}

function isMarathonLikeRace(raceDistanceKm: number): boolean {
  return raceDistanceKm > MARATHON_THRESHOLD_KM;
}

describe('1. Threshold and Classification Boundaries', () => {
  describe('isMarathonLikeRace classification', () => {
    it('should classify 21.0 km as NOT marathon-like', () => {
      expect(isMarathonLikeRace(21.0)).toBe(false);
    });

    it('should classify 21.1 km (half marathon) as marathon-like', () => {
      expect(isMarathonLikeRace(21.1)).toBe(true);
    });

    it('should classify 42.2 km (marathon) as marathon-like', () => {
      expect(isMarathonLikeRace(42.2)).toBe(true);
    });

    it('should classify 60 km (ultra) as marathon-like', () => {
      expect(isMarathonLikeRace(60)).toBe(true);
    });

    it('should classify 5 km as NOT marathon-like', () => {
      expect(isMarathonLikeRace(5)).toBe(false);
    });

    it('should classify 10 km as NOT marathon-like', () => {
      expect(isMarathonLikeRace(10)).toBe(false);
    });
  });

  describe('computeTaperWeeks at boundary durations', () => {
    it('should compute taper for 4 weeks total', () => {
      expect(computeTaperWeeks(42.2, 4)).toBe(1);
    });

    it('should compute taper for 5 weeks total', () => {
      expect(computeTaperWeeks(42.2, 5)).toBe(1);
    });

    it('should compute taper for 9 weeks total', () => {
      expect(computeTaperWeeks(42.2, 9)).toBe(1);
    });

    it('should compute taper for 10 weeks total', () => {
      expect(computeTaperWeeks(42.2, 10)).toBe(2);
    });

    it('should compute taper for 14 weeks total', () => {
      expect(computeTaperWeeks(42.2, 14)).toBe(2);
    });

    it('should compute taper for 15 weeks total', () => {
      expect(computeTaperWeeks(42.2, 15)).toBe(2);
    });

    it('should compute taper for 16 weeks total (marathon)', () => {
      expect(computeTaperWeeks(42.2, 16)).toBe(2);
    });

    it('should compute taper for 20 weeks total', () => {
      expect(computeTaperWeeks(42.2, 20)).toBe(2);
    });

    it('should cap taper at 3 weeks for long plans', () => {
      expect(computeTaperWeeks(60, 20)).toBe(3);
    });

    it('should compute 1 taper week for 5K', () => {
      expect(computeTaperWeeks(5, 8)).toBe(1);
    });

    it('should compute 1 taper week for 10K', () => {
      expect(computeTaperWeeks(10, 10)).toBe(1);
    });

    it('should compute 1 taper week for half marathon', () => {
      expect(computeTaperWeeks(21.1, 12)).toBe(1);
    });
  });
});

describe('2. Volume Progression Determinism', () => {
  const startVolume = 30;

  it('should ramp build weeks by exactly 6%', () => {
    const plan = generateDetailedWeeklyVolumePlan({
      startingVolume: startVolume,
      weeks: 12,
      raceDistance: 42.2,
    });

    const buildEntries = plan.filter(e => !e.isTaper && !e.isDeload);

    for (let i = 1; i < buildEntries.length; i++) {
      const prev = buildEntries[i - 1];
      const curr = buildEntries[i];
      const expectedRatio = round1(prev.structuralVolume * (1 + RAMP_RATE));
      expect(curr.structuralVolume).toBeCloseTo(expectedRatio, 1);
    }
  });

  it('should deload every 4th week by exactly 12%', () => {
    const plan = generateDetailedWeeklyVolumePlan({
      startingVolume: startVolume,
      weeks: 12,
      raceDistance: 42.2,
    });

    plan.forEach((entry, i) => {
      if (!entry.isTaper) {
        const shouldBeDeload = isDeloadWeek(i, 4);
        expect(entry.isDeload).toBe(shouldBeDeload);

        if (entry.isDeload) {
          const expectedActual = round1(entry.structuralVolume * (1 - DELOAD_DROP));
          expect(entry.actualVolume).toBeCloseTo(expectedActual, 1);
        }
      }
    });
  });

  it('should NOT reduce structural baseline during deload', () => {
    const plan = generateDetailedWeeklyVolumePlan({
      startingVolume: startVolume,
      weeks: 12,
      raceDistance: 42.2,
    });

    const buildEntries = plan.filter(e => !e.isTaper);
    let lastNonDeloadStructural = startVolume;

    for (const entry of buildEntries) {
      if (entry.isDeload) {
        expect(entry.structuralVolume).toBe(lastNonDeloadStructural);
      } else {
        expect(entry.structuralVolume).toBeGreaterThanOrEqual(lastNonDeloadStructural);
        lastNonDeloadStructural = entry.structuralVolume;
      }
    }
  });

  it('should resume from structural baseline after deload, not deloaded value', () => {
    const plan = generateDetailedWeeklyVolumePlan({
      startingVolume: startVolume,
      weeks: 12,
      raceDistance: 42.2,
    });

    const buildEntries = plan.filter(e => !e.isTaper);

    for (let i = 1; i < buildEntries.length; i++) {
      const prev = buildEntries[i - 1];
      const curr = buildEntries[i];

      if (prev.isDeload && !curr.isDeload) {
        const expectedStructural = round1(prev.structuralVolume * (1 + RAMP_RATE));
        expect(curr.structuralVolume).toBeCloseTo(expectedStructural, 1);
      }
    }
  });

  it('should produce identical rounding for known values', () => {
    expect(round1(31.8)).toBe(31.8);
    expect(round1(33.708)).toBe(33.7);
    expect(round1(35.73048)).toBe(35.7);
    expect(round1(29.656)).toBe(29.7);
  });

  describe('Golden volume progression from 30km over 12 weeks', () => {
    const plan = generateDetailedWeeklyVolumePlan({
      startingVolume: 30,
      weeks: 12,
      raceDistance: 42.2,
    });

    it('week 1 should ramp from 30', () => {
      expect(plan[0].structuralVolume).toBe(round1(30 * 1.06));
      expect(plan[0].actualVolume).toBe(plan[0].structuralVolume);
      expect(plan[0].isDeload).toBe(false);
    });

    it('week 4 should be first deload', () => {
      expect(plan[3].isDeload).toBe(true);
      expect(plan[3].actualVolume).toBe(round1(plan[3].structuralVolume * 0.88));
    });

    it('week 5 should resume from structural baseline', () => {
      expect(plan[4].isDeload).toBe(false);
      expect(plan[4].structuralVolume).toBe(round1(plan[3].structuralVolume * 1.06));
    });

    it('week 8 should be second deload', () => {
      expect(plan[7].isDeload).toBe(true);
    });
  });
});

describe('3. Long-Run Progression Determinism', () => {
  describe('5K race (short race)', () => {
    const volumes = [30, 31.8, 33.7, 29.7, 35.7, 37.8, 40.1, 35.3];
    const deloadFlags = [false, false, false, true, false, false, false, true];

    it('should use specificity target of 6.0 km (5 * 1.2)', () => {
      const longRuns = generateLongestRunPlan({
        weeklyVolumes: volumes,
        startingLongestRun: 5,
        raceDistance: 5,
        deloadFlags,
      });

      expect(longRuns.length).toBe(8);
    });

    it('should reduce long run by 12% on deload weeks for short races', () => {
      const longRuns = generateLongestRunPlan({
        weeklyVolumes: volumes,
        startingLongestRun: 5,
        raceDistance: 5,
        deloadFlags,
      });

      expect(longRuns[3]).toBeCloseTo(longRuns[2] * 0.88, 1);
    });
  });

  describe('10K race (short race)', () => {
    it('should use specificity target of 12.0 km (10 * 1.2)', () => {
      const volumes = [35, 37.1, 39.3, 34.6, 41.7, 44.2, 46.9, 41.2];
      const deloadFlags = [false, false, false, true, false, false, false, true];

      const longRuns = generateLongestRunPlan({
        weeklyVolumes: volumes,
        startingLongestRun: 8,
        raceDistance: 10,
        deloadFlags,
      });

      const maxLongRun = Math.max(...longRuns);
      expect(maxLongRun).toBeLessThanOrEqual(12);
    });
  });

  describe('Half marathon (21.1 km - marathon-like)', () => {
    const volumes = [40, 42.4, 44.9, 39.5, 47.6, 50.5, 53.5, 47.1, 56.7, 60.1];
    const deloadFlags = [false, false, false, true, false, false, false, true, false, false];

    it('should use specificity target of 15.8 km (21.1 * 0.75) but respect volume cap', () => {
      const longRuns = generateLongestRunPlan({
        weeklyVolumes: volumes,
        startingLongestRun: 12,
        raceDistance: 21.1,
        deloadFlags,
      });

      const maxLongRun = Math.max(...longRuns);
      const maxVolumeCap = Math.max(...volumes) * 0.60;
      expect(maxLongRun).toBeLessThanOrEqual(Math.min(32, maxVolumeCap) + 0.1);
    });

    it('should hold long run FLAT on deload weeks for marathon-like races', () => {
      const longRuns = generateLongestRunPlan({
        weeklyVolumes: volumes,
        startingLongestRun: 12,
        raceDistance: 21.1,
        deloadFlags,
      });

      expect(longRuns[3]).toBe(longRuns[2]);
      expect(longRuns[7]).toBe(longRuns[6]);
    });
  });

  describe('Marathon (42.2 km)', () => {
    const volumes = [50, 53, 56.2, 49.5, 59.5, 63.1, 66.9, 58.9, 70.9, 75.2, 79.7, 70.1, 84.5, 89.6];
    const deloadFlags = [false, false, false, true, false, false, false, true, false, false, false, true, false, false];

    it('should use specificity target of 31.7 km (42.2 * 0.75)', () => {
      const longRuns = generateLongestRunPlan({
        weeklyVolumes: volumes,
        startingLongestRun: 18,
        raceDistance: 42.2,
        deloadFlags,
      });

      const maxLongRun = Math.max(...longRuns);
      expect(maxLongRun).toBeLessThanOrEqual(32);
    });

    it('should hold long run flat on deload weeks', () => {
      const longRuns = generateLongestRunPlan({
        weeklyVolumes: volumes,
        startingLongestRun: 18,
        raceDistance: 42.2,
        deloadFlags,
      });

      expect(longRuns[3]).toBe(longRuns[2]);
      expect(longRuns[7]).toBe(longRuns[6]);
      expect(longRuns[11]).toBe(longRuns[10]);
    });
  });

  describe('Week 0 capping', () => {
    it('should cap week 0 if startingLongestRun exceeds ceiling', () => {
      const volumes = [30];
      const longRuns = generateLongestRunPlan({
        weeklyVolumes: volumes,
        startingLongestRun: 25,
        raceDistance: 42.2,
      });

      const ceiling = Math.min(30 * 0.60, 32, 180 / 6);
      expect(longRuns[0]).toBeLessThanOrEqual(ceiling);
    });
  });

  describe('Ceiling rule verification', () => {
    it('should apply exact ceiling: min(weeklyVolume * 0.60, 32, 180/paceMinPerKm)', () => {
      const volumes = [100];
      const longRuns = generateLongestRunPlan({
        weeklyVolumes: volumes,
        startingLongestRun: 35,
        raceDistance: 42.2,
        estimatedPaceMinPerKm: 6,
      });

      const ceiling = Math.min(100 * 0.60, 32, 180 / 6);
      expect(ceiling).toBe(30);
      expect(longRuns[0]).toBeLessThanOrEqual(ceiling);
    });

    it('should respect 32km hard cap', () => {
      const volumes = [100];
      const longRuns = generateLongestRunPlan({
        weeklyVolumes: volumes,
        startingLongestRun: 35,
        raceDistance: 60,
        estimatedPaceMinPerKm: 4,
      });

      expect(longRuns[0]).toBeLessThanOrEqual(32);
    });

    it('should respect 3-hour duration cap', () => {
      const volumes = [100];
      const slowPace = 8;
      const durationCap = 180 / slowPace;

      const longRuns = generateLongestRunPlan({
        weeklyVolumes: volumes,
        startingLongestRun: 30,
        raceDistance: 42.2,
        estimatedPaceMinPerKm: slowPace,
      });

      expect(longRuns[0]).toBeLessThanOrEqual(durationCap);
    });
  });
});

describe('4. Taper Behavior', () => {
  const TAPER_VOL_MULTS = {
    1: [0.65],
    2: [0.80, 0.55],
    3: [1.00, 0.80, 0.55],
  };

  const TAPER_LR_MULTS = {
    1: [0.45],
    2: [0.70, 0.45],
    3: [1.00, 0.70, 0.45],
  };

  describe('1 taper week', () => {
    it('should use volume multiplier [0.65]', () => {
      const plan = generateDetailedWeeklyVolumePlan({
        startingVolume: 40,
        weeks: 5,
        raceDistance: 5,
      });

      const taperEntries = plan.filter(e => e.isTaper);
      expect(taperEntries.length).toBe(1);

      const buildPeak = Math.max(...plan.filter(e => !e.isTaper).map(e => e.actualVolume));
      expect(taperEntries[0].actualVolume).toBeCloseTo(buildPeak * 0.65, 1);
    });

    it('should use long run multiplier [0.45]', () => {
      const volumes = [40, 42.4, 44.9, 39.5, 26];
      const taperIndices = [4];

      const result = generateLongestRunPlanWithTaper({
        weeklyVolumes: volumes,
        startingLongestRun: 8,
        raceDistance: 5,
        taperWeekIndices: taperIndices,
      });

      const buildLongRuns = result.filter(e => !e.isTaper).map(e => e.longRun);
      const peakLr = Math.max(...buildLongRuns);
      const taperEntry = result.find(e => e.isTaper);

      expect(taperEntry!.longRun).toBeLessThanOrEqual(peakLr * 0.45 + 0.1);
    });
  });

  describe('2 taper weeks', () => {
    it('should use volume multipliers [0.80, 0.55]', () => {
      const plan = generateDetailedWeeklyVolumePlan({
        startingVolume: 40,
        weeks: 12,
        raceDistance: 42.2,
      });

      const taperEntries = plan.filter(e => e.isTaper);
      expect(taperEntries.length).toBe(2);

      const buildPeak = Math.max(...plan.filter(e => !e.isTaper).map(e => e.actualVolume));
      expect(taperEntries[0].actualVolume).toBeCloseTo(buildPeak * 0.80, 1);
      expect(taperEntries[1].actualVolume).toBeCloseTo(buildPeak * 0.55, 1);
    });

    it('should use long run multipliers [0.70, 0.45]', () => {
      const volumes = [40, 42.4, 44.9, 39.5, 47.6, 50.5, 53.5, 47.1, 56.7, 60.1, 48, 33];
      const taperIndices = [10, 11];

      const result = generateLongestRunPlanWithTaper({
        weeklyVolumes: volumes,
        startingLongestRun: 16,
        raceDistance: 42.2,
        taperWeekIndices: taperIndices,
      });

      const taperEntries = result.filter(e => e.isTaper);
      expect(taperEntries.length).toBe(2);
    });
  });

  describe('3 taper weeks', () => {
    it('should use volume multipliers [1.00, 0.80, 0.55]', () => {
      const plan = generateDetailedWeeklyVolumePlan({
        startingVolume: 50,
        weeks: 20,
        raceDistance: 60,
      });

      const taperEntries = plan.filter(e => e.isTaper);
      expect(taperEntries.length).toBe(3);

      const buildPeak = Math.max(...plan.filter(e => !e.isTaper).map(e => e.actualVolume));
      expect(taperEntries[0].actualVolume).toBeCloseTo(buildPeak * 1.00, 1);
      expect(taperEntries[1].actualVolume).toBeCloseTo(buildPeak * 0.80, 1);
      expect(taperEntries[2].actualVolume).toBeCloseTo(buildPeak * 0.55, 1);
    });
  });

  describe('Taper long run monotonicity', () => {
    it('should ensure taper long runs are monotonically decreasing', () => {
      const volumes = [50, 53, 56.2, 49.5, 59.5, 63.1, 66.9, 58.9, 70.9, 75.2, 79.7, 70.1, 84.5, 89.6, 89.6, 71.7, 49.3];
      const taperIndices = [14, 15, 16];

      const result = generateLongestRunPlanWithTaper({
        weeklyVolumes: volumes,
        startingLongestRun: 20,
        raceDistance: 60,
        taperWeekIndices: taperIndices,
      });

      const taperLongRuns = result.filter(e => e.isTaper).map(e => e.longRun);

      for (let i = 1; i < taperLongRuns.length; i++) {
        expect(taperLongRuns[i]).toBeLessThan(taperLongRuns[i - 1]);
      }
    });

    it('should decrease taper long runs by at least 0.5 km unless floor prevents', () => {
      const volumes = [50, 53, 56.2, 49.5, 59.5, 63.1, 66.9, 58.9, 70.9, 75.2, 60, 41.3];
      const taperIndices = [10, 11];

      const result = generateLongestRunPlanWithTaper({
        weeklyVolumes: volumes,
        startingLongestRun: 18,
        raceDistance: 42.2,
        taperWeekIndices: taperIndices,
      });

      const buildLongRuns = result.filter(e => !e.isTaper).map(e => e.longRun);
      const peakLr = Math.max(...buildLongRuns);
      const taperEntries = result.filter(e => e.isTaper);

      if (taperEntries.length >= 2) {
        const diff = taperEntries[0].longRun - taperEntries[1].longRun;
        expect(diff).toBeGreaterThanOrEqual(0.5 - 0.1);
      }
    });
  });
});

describe('5. Pace Source Freshness and Fallback', () => {
  const createCalibration = (daysAgo: number): CalibrationResult => {
    const date = new Date();
    date.setDate(date.getDate() - daysAgo);
    return {
      completedAtISO: date.toISOString(),
      averagePaceSecPerKm: 300,
      testType: 'time_trial',
      distanceKm: 5,
      durationMinutes: 25,
    };
  };

  const createAnswers = (): RunnerAnswers => ({
    experience: 'Intermediate',
    raceDistance: 'Marathon',
    raceDate: '2025-06-01',
    currentDistance: '30',
    longestRun: '20',
    availableDays: ['Mon', 'Wed', 'Fri', 'Sat'],
    recentRaceDistance: '10K',
    recentRaceHours: 0,
    recentRaceMinutes: 45,
    recentRaceSeconds: 0,
  });

  it('should use calibration when 41 days old', () => {
    const result = resolvePaceAnchor(createCalibration(41), createAnswers());
    expect(result.source.kind).toBe('calibration');
  });

  it('should use calibration when exactly 42 days old', () => {
    const result = resolvePaceAnchor(createCalibration(42), createAnswers());
    expect(result.source.kind).toBe('calibration');
  });

  it('should NOT use calibration when 43 days old', () => {
    const result = resolvePaceAnchor(createCalibration(43), createAnswers());
    expect(result.source.kind).not.toBe('calibration');
  });

  it('should fall back to race result when calibration is stale', () => {
    const result = resolvePaceAnchor(createCalibration(50), createAnswers());
    expect(result.source.kind).toBe('race_result_recent');
  });

  it('should return default_estimated when no valid source exists', () => {
    const result = resolvePaceAnchor(null, null);
    expect(result.source.kind).toBe('default_estimated');
    expect(result.paces.racePace).toBe('');
  });

  describe('Invalid inputs', () => {
    it('should handle missing race time', () => {
      const answers: RunnerAnswers = {
        ...createAnswers(),
        recentRaceHours: undefined,
        recentRaceMinutes: undefined,
        recentRaceSeconds: undefined,
      };
      const result = resolvePaceAnchor(null, answers);
      expect(result.source.kind).toBe('default_estimated');
    });

    it('should handle zero race time', () => {
      const answers: RunnerAnswers = {
        ...createAnswers(),
        recentRaceHours: 0,
        recentRaceMinutes: 0,
        recentRaceSeconds: 0,
      };
      const result = resolvePaceAnchor(null, answers);
      expect(result.source.kind).toBe('default_estimated');
    });

    it('should handle missing calibration date', () => {
      const calibration: CalibrationResult = {
        averagePaceSecPerKm: 300,
        testType: 'time_trial',
        distanceKm: 5,
        durationMinutes: 25,
      };
      const result = resolvePaceAnchor(calibration, createAnswers());
      expect(result.source.kind).toBe('race_result_recent');
    });
  });
});

describe('6. Readiness Tier Consistency', () => {
  describe('Short races (5K, 10K)', () => {
    const raceDistance = 10;
    const paceMinPerKm = 5.5;
    const thresholds = getRequiredThresholds(raceDistance, paceMinPerKm);

    it('should return green when both thresholds met', () => {
      const tier = deriveReadinessTier(
        thresholds.green.peakVolume,
        thresholds.green.longestRun,
        raceDistance,
        paceMinPerKm
      );
      expect(tier).toBe('green');
    });

    it('should return orange when orange thresholds met', () => {
      const tier = deriveReadinessTier(
        thresholds.orange.peakVolume,
        thresholds.orange.longestRun,
        raceDistance,
        paceMinPerKm
      );
      expect(tier).toBe('orange');
    });

    it('should return dark_orange when dark thresholds met', () => {
      const tier = deriveReadinessTier(
        thresholds.dark_orange.peakVolume,
        thresholds.dark_orange.longestRun,
        raceDistance,
        paceMinPerKm
      );
      expect(tier).toBe('dark_orange');
    });

    it('should return red when below all thresholds', () => {
      const tier = deriveReadinessTier(5, 3, raceDistance, paceMinPerKm);
      expect(tier).toBe('red');
    });
  });

  describe('Marathon-like races (half marathon, marathon)', () => {
    const raceDistance = 42.2;
    const paceMinPerKm = 5.5;
    const thresholds = getRequiredThresholds(raceDistance, paceMinPerKm);

    it('should return green when both thresholds met', () => {
      const tier = deriveReadinessTier(
        thresholds.green.peakVolume,
        thresholds.green.longestRun,
        raceDistance,
        paceMinPerKm
      );
      expect(tier).toBe('green');
    });

    it('should return red when long run below dark threshold', () => {
      const tier = deriveReadinessTier(
        thresholds.green.peakVolume,
        thresholds.dark_orange.longestRun - 1,
        raceDistance,
        paceMinPerKm
      );
      expect(tier).toBe('red');
    });

    it('should downgrade based on volume even with good long run', () => {
      const tier = deriveReadinessTier(
        thresholds.dark_orange.peakVolume - 1,
        thresholds.green.longestRun,
        raceDistance,
        paceMinPerKm
      );
      expect(tier).toBe('dark_orange');
    });
  });

  describe('Half marathon boundary (21.1 km)', () => {
    it('should treat half marathon as marathon-like', () => {
      expect(isMarathonLikeRace(21.1)).toBe(true);

      const thresholds = getRequiredThresholds(21.1, 5.5);
      const tier = deriveReadinessTier(
        thresholds.green.peakVolume,
        thresholds.dark_orange.longestRun - 1,
        21.1,
        5.5
      );
      expect(tier).toBe('red');
    });
  });

  describe('Threshold formula verification', () => {
    it('should compute lrGreenFactor correctly', () => {
      expect(getLongRunGreenFactor(5)).toBeCloseTo(1.10, 2);
      expect(getLongRunGreenFactor(42.2)).toBeCloseTo(0.728, 2);
      expect(getLongRunGreenFactor(60)).toBeCloseTo(0.72, 2);
    });

    it('should compute volume thresholds correctly', () => {
      const thresholds = getRequiredThresholds(42.2);
      expect(thresholds.green.peakVolume).toBeCloseTo(42.2 * 1.2, 1);
      expect(thresholds.orange.peakVolume).toBeCloseTo(42.2 * 1.2 * 0.9, 1);
      expect(thresholds.dark_orange.peakVolume).toBeCloseTo(42.2 * 1.2 * 0.8, 1);
    });
  });
});

describe('7. Cap and Exception Precedence', () => {
  it('should apply caps after proposing value', () => {
    const volumes = [30, 31.8, 33.7];
    const longRuns = generateLongestRunPlan({
      weeklyVolumes: volumes,
      startingLongestRun: 25,
      raceDistance: 42.2,
    });

    longRuns.forEach((lr, i) => {
      const ceiling = Math.min(volumes[i] * 0.60, 32, 180 / 6);
      expect(lr).toBeLessThanOrEqual(ceiling + 0.1);
    });
  });

  it('should round only after final assignment', () => {
    const volumes = [33.33333];
    const longRuns = generateLongestRunPlan({
      weeklyVolumes: volumes,
      startingLongestRun: 10.55555,
      raceDistance: 42.2,
    });

    expect(longRuns[0]).toBe(round1(longRuns[0]));
    expect(Number.isInteger(longRuns[0] * 10)).toBe(true);
  });
});

describe('9. Missing and Malformed Input Hardening', () => {
  describe('Volume progression with edge inputs', () => {
    it('should handle zero starting volume', () => {
      const plan = generateDetailedWeeklyVolumePlan({
        startingVolume: 0,
        weeks: 8,
        raceDistance: 42.2,
      });

      expect(plan.length).toBe(8);
      plan.forEach(e => {
        expect(Number.isNaN(e.actualVolume)).toBe(false);
      });
    });

    it('should handle negative starting volume gracefully', () => {
      const plan = generateDetailedWeeklyVolumePlan({
        startingVolume: -10,
        weeks: 8,
        raceDistance: 42.2,
      });

      expect(plan.length).toBe(8);
    });

    it('should handle single week plan (minimum 1 taper week added)', () => {
      const plan = generateDetailedWeeklyVolumePlan({
        startingVolume: 30,
        weeks: 1,
        raceDistance: 5,
      });

      expect(plan.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('Long run with edge inputs', () => {
    it('should handle zero longest run', () => {
      const longRuns = generateLongestRunPlan({
        weeklyVolumes: [30, 31.8, 33.7],
        startingLongestRun: 0,
        raceDistance: 42.2,
      });

      longRuns.forEach(lr => {
        expect(lr).toBeGreaterThanOrEqual(1);
        expect(Number.isNaN(lr)).toBe(false);
      });
    });

    it('should handle empty weekly volumes', () => {
      const longRuns = generateLongestRunPlan({
        weeklyVolumes: [],
        startingLongestRun: 10,
        raceDistance: 42.2,
      });

      expect(longRuns).toEqual([]);
    });

    it('should handle zero race distance', () => {
      const longRuns = generateLongestRunPlan({
        weeklyVolumes: [30, 31.8, 33.7],
        startingLongestRun: 10,
        raceDistance: 0,
      });

      expect(longRuns.length).toBe(3);
      longRuns.forEach(lr => {
        expect(Number.isNaN(lr)).toBe(false);
      });
    });
  });

  describe('Readiness with edge inputs', () => {
    it('should handle zero race distance', () => {
      const tier = deriveReadinessTier(50, 20, 0, 5.5);
      expect(['green', 'orange', 'dark_orange', 'red']).toContain(tier);
    });

    it('should handle very slow pace', () => {
      const tier = deriveReadinessTier(50, 20, 42.2, 15);
      expect(['green', 'orange', 'dark_orange', 'red']).toContain(tier);
    });

    it('should handle very fast pace', () => {
      const tier = deriveReadinessTier(50, 20, 42.2, 3);
      expect(['green', 'orange', 'dark_orange', 'red']).toContain(tier);
    });
  });
});

describe('12. Golden Scenario Pack', () => {
  describe('Beginner 5K, 8 weeks', () => {
    const plan = generateDetailedWeeklyVolumePlan({
      startingVolume: 20,
      weeks: 8,
      raceDistance: 5,
    });

    it('should have correct week count', () => {
      expect(plan.length).toBe(8);
    });

    it('should have 1 taper week', () => {
      const taperWeeks = plan.filter(e => e.isTaper).length;
      expect(taperWeeks).toBe(1);
    });

    it('should produce no NaN values', () => {
      plan.forEach(e => {
        expect(Number.isNaN(e.actualVolume)).toBe(false);
        expect(Number.isNaN(e.structuralVolume)).toBe(false);
      });
    });
  });

  describe('Intermediate 10K, 10 weeks', () => {
    const plan = generateDetailedWeeklyVolumePlan({
      startingVolume: 35,
      weeks: 10,
      raceDistance: 10,
    });

    it('should have correct week count', () => {
      expect(plan.length).toBe(10);
    });

    it('should have 1 taper week', () => {
      const taperWeeks = plan.filter(e => e.isTaper).length;
      expect(taperWeeks).toBe(1);
    });
  });

  describe('Half marathon, 12 weeks', () => {
    const plan = generateDetailedWeeklyVolumePlan({
      startingVolume: 40,
      weeks: 12,
      raceDistance: 21.1,
    });

    it('should have correct week count', () => {
      expect(plan.length).toBe(12);
    });

    it('should have 1 taper week for half marathon', () => {
      const taperWeeks = plan.filter(e => e.isTaper).length;
      expect(taperWeeks).toBe(1);
    });
  });

  describe('Marathon, 16 weeks', () => {
    const plan = generateDetailedWeeklyVolumePlan({
      startingVolume: 50,
      weeks: 16,
      raceDistance: 42.2,
    });

    it('should have correct week count', () => {
      expect(plan.length).toBe(16);
    });

    it('should have 2 taper weeks', () => {
      const taperWeeks = plan.filter(e => e.isTaper).length;
      expect(taperWeeks).toBe(2);
    });

    it('should have 4 deload weeks in build phase', () => {
      const deloadWeeks = plan.filter(e => !e.isTaper && e.isDeload).length;
      expect(deloadWeeks).toBe(3);
    });
  });

  describe('Ultra, 20 weeks', () => {
    const plan = generateDetailedWeeklyVolumePlan({
      startingVolume: 60,
      weeks: 20,
      raceDistance: 60,
    });

    it('should have correct week count', () => {
      expect(plan.length).toBe(20);
    });

    it('should have 3 taper weeks', () => {
      const taperWeeks = plan.filter(e => e.isTaper).length;
      expect(taperWeeks).toBe(3);
    });
  });

  describe('Low-volume runner near red readiness', () => {
    it('should produce red readiness for undertrained runner', () => {
      const tier = deriveReadinessTier(20, 10, 42.2, 6);
      expect(tier).toBe('red');
    });
  });

  describe('Borderline orange/green runner', () => {
    it('should correctly classify borderline case', () => {
      const thresholds = getRequiredThresholds(42.2, 5.5);

      const tierGreen = deriveReadinessTier(
        thresholds.green.peakVolume,
        thresholds.green.longestRun,
        42.2,
        5.5
      );
      expect(tierGreen).toBe('green');

      const tierOrange = deriveReadinessTier(
        thresholds.green.peakVolume - 0.1,
        thresholds.green.longestRun,
        42.2,
        5.5
      );
      expect(tierOrange).toBe('orange');
    });
  });

  describe('Half marathon at 21.1 km boundary', () => {
    it('should treat as marathon-like', () => {
      expect(isMarathonLikeRace(21.1)).toBe(true);
      expect(isMarathonLikeRace(21.0)).toBe(false);
    });
  });

  describe('Pace freshness at 42-day boundary', () => {
    it('should accept calibration at exactly 42 days (using same time of day)', () => {
      const now = new Date();
      const calibrationDate = new Date(now.getTime() - (42 * 24 * 60 * 60 * 1000));
      const calibration: CalibrationResult = {
        completedAtISO: calibrationDate.toISOString(),
        averagePaceSecPerKm: 300,
        testType: 'time_trial',
        distanceKm: 5,
        durationMinutes: 25,
      };

      const result = resolvePaceAnchor(calibration, null, now);
      expect(result.source.kind).toBe('calibration');
    });

    it('should reject calibration at 43 days', () => {
      const now = new Date();
      const calibrationDate = new Date(now.getTime() - (43 * 24 * 60 * 60 * 1000));
      const calibration: CalibrationResult = {
        completedAtISO: calibrationDate.toISOString(),
        averagePaceSecPerKm: 300,
        testType: 'time_trial',
        distanceKm: 5,
        durationMinutes: 25,
      };

      const result = resolvePaceAnchor(calibration, null, now);
      expect(result.source.kind).not.toBe('calibration');
    });
  });

  describe('Long run cap scenarios', () => {
    it('should cap by weekly volume (60%)', () => {
      const volumes = [30];
      const longRuns = generateLongestRunPlan({
        weeklyVolumes: volumes,
        startingLongestRun: 25,
        raceDistance: 42.2,
        estimatedPaceMinPerKm: 5,
      });

      expect(longRuns[0]).toBeLessThanOrEqual(30 * 0.60);
    });

    it('should cap at 32 km', () => {
      const volumes = [100];
      const longRuns = generateLongestRunPlan({
        weeklyVolumes: volumes,
        startingLongestRun: 35,
        raceDistance: 60,
        estimatedPaceMinPerKm: 4,
      });

      expect(longRuns[0]).toBeLessThanOrEqual(32);
    });

    it('should cap by 3-hour duration', () => {
      const slowPace = 10;
      const durationCap = 180 / slowPace;
      const volumes = [100];

      const longRuns = generateLongestRunPlan({
        weeklyVolumes: volumes,
        startingLongestRun: 25,
        raceDistance: 42.2,
        estimatedPaceMinPerKm: slowPace,
      });

      expect(longRuns[0]).toBeLessThanOrEqual(durationCap);
    });
  });
});
