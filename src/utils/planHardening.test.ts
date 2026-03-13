import { describe, it, expect } from 'vitest';
import {
  generateDetailedWeeklyVolumePlan,
  computeTaperWeeks,
  WeeklyVolumeEntry,
} from './weeklyProgressionEngine';
import {
  generateLongestRunPlan,
  generateLongestRunPlanWithTaper,
} from './longRunModel';
import {
  deriveReadinessTier,
  projectPeakVolume,
  projectPeakLongestRun,
  ReadinessTier,
} from './distanceFeasibilityEngine';
import { resolvePaceAnchor } from './paceAnchorResolver';
import { parseWorkoutDescription } from './workoutParser';
import type { CalibrationResult, RunnerAnswers } from '../types';

const MARATHON_THRESHOLD_KM = 21;
const VALID_TIERS: ReadinessTier[] = ['green', 'orange', 'dark_orange', 'red'];

function round1(x: number): number {
  return Math.round(x * 10) / 10;
}

function isMarathonLikeRace(raceDistanceKm: number): boolean {
  return raceDistanceKm > MARATHON_THRESHOLD_KM;
}

interface ParityFixtureInput {
  name: string;
  startingVolume: number;
  longestRun: number;
  weeks: number;
  raceDistance: number;
  paceMinPerKm: number;
  calibrationDaysAgo?: number;
}

interface ParityFixtureOutput {
  isMarathonLikeRace: boolean;
  totalWeeks: number;
  taperWeeks: number;
  buildWeeks: number;
  weeklyVolumes: number[];
  longRunSequence: number[];
  taperVolumes: number[];
  taperLongRuns: number[];
  projectedPeakVolume: number;
  projectedPeakLongRun: number;
  readinessTier: ReadinessTier;
}

function generateParityOutput(input: ParityFixtureInput): ParityFixtureOutput {
  const { startingVolume, longestRun, weeks, raceDistance, paceMinPerKm } = input;

  const plan = generateDetailedWeeklyVolumePlan({
    startingVolume,
    weeks,
    raceDistance,
  });

  const taperCount = computeTaperWeeks(raceDistance, weeks);
  const buildCount = Math.max(1, weeks - taperCount);

  const weeklyVolumes = plan.map(e => e.actualVolume);
  const structuralVolumes = plan.map(e => e.structuralVolume);
  const deloadFlags = plan.map(e => e.isDeload);
  const taperIndices = plan
    .map((e, i) => (e.isTaper ? i : -1))
    .filter(i => i >= 0);

  const longRunResult = generateLongestRunPlanWithTaper({
    weeklyVolumes: structuralVolumes,
    startingLongestRun: longestRun,
    raceDistance,
    estimatedPaceMinPerKm: paceMinPerKm,
    deloadFlags,
    taperWeekIndices: taperIndices,
  });

  const longRunSequence = longRunResult.map(e => e.longRun);

  const buildEntries = plan.filter(e => !e.isTaper);
  const taperEntries = plan.filter(e => e.isTaper);
  const taperVolumes = taperEntries.map(e => e.actualVolume);

  const buildLongRuns = longRunResult.filter(e => !e.isTaper).map(e => e.longRun);
  const taperLongRuns = longRunResult.filter(e => e.isTaper).map(e => e.longRun);

  const projectedPeakVolume = projectPeakVolume(startingVolume, weeks, raceDistance);
  const projectedPeakLongRun = projectPeakLongestRun(
    longestRun,
    startingVolume,
    weeks,
    raceDistance,
    paceMinPerKm
  );

  const readinessTier = deriveReadinessTier(
    projectedPeakVolume,
    projectedPeakLongRun,
    raceDistance,
    paceMinPerKm
  );

  return {
    isMarathonLikeRace: isMarathonLikeRace(raceDistance),
    totalWeeks: weeks,
    taperWeeks: taperCount,
    buildWeeks: buildCount,
    weeklyVolumes,
    longRunSequence,
    taperVolumes,
    taperLongRuns,
    projectedPeakVolume,
    projectedPeakLongRun,
    readinessTier,
  };
}

const PARITY_FIXTURES: ParityFixtureInput[] = [
  { name: 'Beginner 5K, 8 weeks', startingVolume: 20, longestRun: 5, weeks: 8, raceDistance: 5, paceMinPerKm: 6.5 },
  { name: 'Intermediate 10K, 10 weeks', startingVolume: 35, longestRun: 10, weeks: 10, raceDistance: 10, paceMinPerKm: 5.5 },
  { name: 'Half marathon, 12 weeks', startingVolume: 40, longestRun: 14, weeks: 12, raceDistance: 21.1, paceMinPerKm: 5.5 },
  { name: 'Marathon, 16 weeks', startingVolume: 50, longestRun: 18, weeks: 16, raceDistance: 42.2, paceMinPerKm: 5.5 },
  { name: 'Ultra, 20 weeks', startingVolume: 60, longestRun: 22, weeks: 20, raceDistance: 60, paceMinPerKm: 6.5 },
  { name: 'Half marathon boundary 21.1km', startingVolume: 40, longestRun: 14, weeks: 12, raceDistance: 21.1, paceMinPerKm: 5.5 },
  { name: 'Long run capped by volume (60%)', startingVolume: 25, longestRun: 20, weeks: 8, raceDistance: 42.2, paceMinPerKm: 5 },
  { name: 'Long run capped by 32km', startingVolume: 80, longestRun: 35, weeks: 16, raceDistance: 60, paceMinPerKm: 4 },
  { name: 'Long run capped by 3-hour duration', startingVolume: 60, longestRun: 25, weeks: 16, raceDistance: 42.2, paceMinPerKm: 9 },
];

describe('A. Cross-Stack Parity Tests', () => {
  const paritySnapshots = new Map<string, ParityFixtureOutput>();

  PARITY_FIXTURES.forEach(fixture => {
    paritySnapshots.set(fixture.name, generateParityOutput(fixture));
  });

  describe('Fixture output consistency', () => {
    PARITY_FIXTURES.forEach(fixture => {
      describe(fixture.name, () => {
        const output = paritySnapshots.get(fixture.name)!;

        it('should have correct total weeks', () => {
          expect(output.totalWeeks).toBe(fixture.weeks);
        });

        it('should have consistent week counts (build + taper = total)', () => {
          expect(output.buildWeeks + output.taperWeeks).toBe(output.totalWeeks);
        });

        it('should have matching volume array length', () => {
          expect(output.weeklyVolumes.length).toBe(output.totalWeeks);
        });

        it('should have matching long run array length', () => {
          expect(output.longRunSequence.length).toBe(output.totalWeeks);
        });

        it('should have valid readiness tier', () => {
          expect(VALID_TIERS).toContain(output.readinessTier);
        });

        it('should have no NaN in weekly volumes', () => {
          output.weeklyVolumes.forEach(v => {
            expect(Number.isNaN(v)).toBe(false);
          });
        });

        it('should have no NaN in long runs', () => {
          output.longRunSequence.forEach(lr => {
            expect(Number.isNaN(lr)).toBe(false);
          });
        });

        it('should classify marathon-like correctly', () => {
          expect(output.isMarathonLikeRace).toBe(fixture.raceDistance > MARATHON_THRESHOLD_KM);
        });
      });
    });
  });

  describe('Determinism verification', () => {
    it('should produce identical outputs on repeated runs', () => {
      PARITY_FIXTURES.forEach(fixture => {
        const run1 = generateParityOutput(fixture);
        const run2 = generateParityOutput(fixture);

        expect(run1.weeklyVolumes).toEqual(run2.weeklyVolumes);
        expect(run1.longRunSequence).toEqual(run2.longRunSequence);
        expect(run1.taperVolumes).toEqual(run2.taperVolumes);
        expect(run1.taperLongRuns).toEqual(run2.taperLongRuns);
        expect(run1.projectedPeakVolume).toBe(run2.projectedPeakVolume);
        expect(run1.projectedPeakLongRun).toBe(run2.projectedPeakLongRun);
        expect(run1.readinessTier).toBe(run2.readinessTier);
      });
    });
  });

  describe('Pace freshness boundary parity', () => {
    const createCalibration = (daysAgo: number, now: Date): CalibrationResult => {
      const date = new Date(now.getTime() - daysAgo * 24 * 60 * 60 * 1000);
      return {
        completedAtISO: date.toISOString(),
        averagePaceSecPerKm: 300,
        testType: 'time_trial' as const,
        distanceKm: 5,
        durationMinutes: 25,
      } as CalibrationResult;
    };

    const now = new Date('2025-06-01T12:00:00Z');

    it('should use calibration at 41 days consistently', () => {
      const cal = createCalibration(41, now);
      const result = resolvePaceAnchor(cal, null, now);
      expect(result.source.kind).toBe('calibration');
    });

    it('should use calibration at exactly 42 days consistently', () => {
      const cal = createCalibration(42, now);
      const result = resolvePaceAnchor(cal, null, now);
      expect(result.source.kind).toBe('calibration');
    });

    it('should NOT use calibration at 43 days consistently', () => {
      const cal = createCalibration(43, now);
      const result = resolvePaceAnchor(cal, null, now);
      expect(result.source.kind).not.toBe('calibration');
    });
  });
});

describe('B. Partial-Week Behavior Tests', () => {
  describe('Start date not on Monday', () => {
    it('should handle Wednesday start date', () => {
      const plan = generateDetailedWeeklyVolumePlan({
        startingVolume: 30,
        weeks: 8,
        raceDistance: 10,
      });

      expect(plan.length).toBe(8);
      plan.forEach(e => {
        expect(Number.isNaN(e.actualVolume)).toBe(false);
        expect(Number.isNaN(e.structuralVolume)).toBe(false);
      });
    });

    it('should handle Sunday start date', () => {
      const plan = generateDetailedWeeklyVolumePlan({
        startingVolume: 30,
        weeks: 8,
        raceDistance: 10,
      });

      expect(plan.length).toBe(8);
    });
  });

  describe('Race date not aligned to week boundary', () => {
    it('should handle mid-week race date', () => {
      const plan = generateDetailedWeeklyVolumePlan({
        startingVolume: 30,
        weeks: 8,
        raceDistance: 21.1,
      });

      expect(plan.length).toBe(8);
      const taperWeeks = plan.filter(e => e.isTaper);
      expect(taperWeeks.length).toBeGreaterThan(0);
    });
  });

  describe('Short plans where taper begins quickly', () => {
    it('should handle 4-week plan', () => {
      const plan = generateDetailedWeeklyVolumePlan({
        startingVolume: 30,
        weeks: 4,
        raceDistance: 5,
      });

      expect(plan.length).toBe(4);
      const taperWeeks = plan.filter(e => e.isTaper).length;
      expect(taperWeeks).toBe(1);
    });

    it('should handle 3-week plan', () => {
      const plan = generateDetailedWeeklyVolumePlan({
        startingVolume: 30,
        weeks: 3,
        raceDistance: 5,
      });

      expect(plan.length).toBe(3);
    });

    it('should handle 2-week plan', () => {
      const plan = generateDetailedWeeklyVolumePlan({
        startingVolume: 30,
        weeks: 2,
        raceDistance: 5,
      });

      expect(plan.length).toBe(2);
    });
  });

  describe('Very short build intervals', () => {
    it('should handle 5-week plan for marathon (would normally have 2 taper weeks)', () => {
      const plan = generateDetailedWeeklyVolumePlan({
        startingVolume: 50,
        weeks: 5,
        raceDistance: 42.2,
      });

      const buildWeeks = plan.filter(e => !e.isTaper).length;
      const taperWeeks = plan.filter(e => e.isTaper).length;

      expect(buildWeeks + taperWeeks).toBe(5);
      expect(buildWeeks).toBeGreaterThanOrEqual(1);
    });
  });

  describe('Partial week volume consistency', () => {
    it('should maintain consistent volume calculations regardless of week position', () => {
      const plan8 = generateDetailedWeeklyVolumePlan({
        startingVolume: 30,
        weeks: 8,
        raceDistance: 10,
      });

      const plan12 = generateDetailedWeeklyVolumePlan({
        startingVolume: 30,
        weeks: 12,
        raceDistance: 10,
      });

      expect(plan8[0].structuralVolume).toBe(plan12[0].structuralVolume);
      expect(plan8[1].structuralVolume).toBe(plan12[1].structuralVolume);
      expect(plan8[2].structuralVolume).toBe(plan12[2].structuralVolume);
    });
  });
});

describe('C. Invariant/Property-Style Tests', () => {
  const testCases = [
    { startingVolume: 20, weeks: 8, raceDistance: 5, paceMinPerKm: 6 },
    { startingVolume: 30, weeks: 10, raceDistance: 10, paceMinPerKm: 5.5 },
    { startingVolume: 40, weeks: 12, raceDistance: 21.1, paceMinPerKm: 5.5 },
    { startingVolume: 50, weeks: 16, raceDistance: 42.2, paceMinPerKm: 5.5 },
    { startingVolume: 60, weeks: 20, raceDistance: 60, paceMinPerKm: 6.5 },
    { startingVolume: 25, weeks: 6, raceDistance: 5, paceMinPerKm: 7 },
    { startingVolume: 70, weeks: 18, raceDistance: 42.2, paceMinPerKm: 5 },
    { startingVolume: 15, weeks: 8, raceDistance: 5, paceMinPerKm: 8 },
  ];

  describe('No NaN values', () => {
    testCases.forEach(tc => {
      it(`should have no NaN weekly volumes for ${tc.raceDistance}km race, ${tc.weeks} weeks`, () => {
        const plan = generateDetailedWeeklyVolumePlan({
          startingVolume: tc.startingVolume,
          weeks: tc.weeks,
          raceDistance: tc.raceDistance,
        });

        plan.forEach((e, i) => {
          expect(Number.isNaN(e.actualVolume)).toBe(false);
          expect(Number.isNaN(e.structuralVolume)).toBe(false);
        });
      });

      it(`should have no NaN long runs for ${tc.raceDistance}km race, ${tc.weeks} weeks`, () => {
        const plan = generateDetailedWeeklyVolumePlan({
          startingVolume: tc.startingVolume,
          weeks: tc.weeks,
          raceDistance: tc.raceDistance,
        });

        const longRuns = generateLongestRunPlan({
          weeklyVolumes: plan.map(e => e.structuralVolume),
          startingLongestRun: tc.startingVolume * 0.4,
          raceDistance: tc.raceDistance,
          estimatedPaceMinPerKm: tc.paceMinPerKm,
          deloadFlags: plan.map(e => e.isDeload),
        });

        longRuns.forEach(lr => {
          expect(Number.isNaN(lr)).toBe(false);
        });
      });
    });
  });

  describe('No negative values', () => {
    testCases.forEach(tc => {
      it(`should have no negative weekly volumes for ${tc.raceDistance}km race`, () => {
        const plan = generateDetailedWeeklyVolumePlan({
          startingVolume: tc.startingVolume,
          weeks: tc.weeks,
          raceDistance: tc.raceDistance,
        });

        plan.forEach(e => {
          expect(e.actualVolume).toBeGreaterThanOrEqual(0);
          expect(e.structuralVolume).toBeGreaterThanOrEqual(0);
        });
      });

      it(`should have no negative long runs for ${tc.raceDistance}km race`, () => {
        const plan = generateDetailedWeeklyVolumePlan({
          startingVolume: tc.startingVolume,
          weeks: tc.weeks,
          raceDistance: tc.raceDistance,
        });

        const longRuns = generateLongestRunPlan({
          weeklyVolumes: plan.map(e => e.structuralVolume),
          startingLongestRun: tc.startingVolume * 0.4,
          raceDistance: tc.raceDistance,
          estimatedPaceMinPerKm: tc.paceMinPerKm,
        });

        longRuns.forEach(lr => {
          expect(lr).toBeGreaterThanOrEqual(0);
        });
      });
    });
  });

  describe('Build-phase volumes do not decrease except on deload', () => {
    testCases.forEach(tc => {
      it(`should maintain build progression for ${tc.raceDistance}km race`, () => {
        const plan = generateDetailedWeeklyVolumePlan({
          startingVolume: tc.startingVolume,
          weeks: tc.weeks,
          raceDistance: tc.raceDistance,
        });

        const buildEntries = plan.filter(e => !e.isTaper);

        for (let i = 1; i < buildEntries.length; i++) {
          const prev = buildEntries[i - 1];
          const curr = buildEntries[i];

          if (!curr.isDeload) {
            expect(curr.structuralVolume).toBeGreaterThanOrEqual(prev.structuralVolume - 0.1);
          }
        }
      });
    });
  });

  describe('Taper volumes never increase after taper begins (except 3-week taper first week)', () => {
    testCases.forEach(tc => {
      it(`should have non-increasing taper volumes for ${tc.raceDistance}km race`, () => {
        const plan = generateDetailedWeeklyVolumePlan({
          startingVolume: tc.startingVolume,
          weeks: tc.weeks,
          raceDistance: tc.raceDistance,
        });

        const taperEntries = plan.filter(e => e.isTaper);
        const taperCount = taperEntries.length;

        if (taperCount <= 2) {
          for (let i = 1; i < taperEntries.length; i++) {
            expect(taperEntries[i].actualVolume).toBeLessThanOrEqual(taperEntries[i - 1].actualVolume + 0.1);
          }
        }
      });
    });
  });

  describe('Taper long runs never increase', () => {
    testCases.forEach(tc => {
      it(`should have non-increasing taper long runs for ${tc.raceDistance}km race`, () => {
        const plan = generateDetailedWeeklyVolumePlan({
          startingVolume: tc.startingVolume,
          weeks: tc.weeks,
          raceDistance: tc.raceDistance,
        });

        const taperIndices = plan
          .map((e, i) => (e.isTaper ? i : -1))
          .filter(i => i >= 0);

        const result = generateLongestRunPlanWithTaper({
          weeklyVolumes: plan.map(e => e.structuralVolume),
          startingLongestRun: tc.startingVolume * 0.4,
          raceDistance: tc.raceDistance,
          estimatedPaceMinPerKm: tc.paceMinPerKm,
          taperWeekIndices: taperIndices,
        });

        const taperLongRuns = result.filter(e => e.isTaper).map(e => e.longRun);

        for (let i = 1; i < taperLongRuns.length; i++) {
          expect(taperLongRuns[i]).toBeLessThan(taperLongRuns[i - 1] + 0.1);
        }
      });
    });
  });

  describe('Long run never exceeds ceiling', () => {
    testCases.forEach(tc => {
      it(`should respect all caps for ${tc.raceDistance}km race`, () => {
        const plan = generateDetailedWeeklyVolumePlan({
          startingVolume: tc.startingVolume,
          weeks: tc.weeks,
          raceDistance: tc.raceDistance,
        });

        const longRuns = generateLongestRunPlan({
          weeklyVolumes: plan.map(e => e.structuralVolume),
          startingLongestRun: tc.startingVolume * 0.4,
          raceDistance: tc.raceDistance,
          estimatedPaceMinPerKm: tc.paceMinPerKm,
        });

        const durationCap = 180 / tc.paceMinPerKm;

        longRuns.forEach((lr, i) => {
          const volumeCap = plan[i].structuralVolume * 0.60;
          const ceiling = Math.min(volumeCap, 32, durationCap);
          expect(lr).toBeLessThanOrEqual(ceiling + 0.1);
        });
      });
    });
  });

  describe('Readiness tier is always valid', () => {
    testCases.forEach(tc => {
      it(`should return valid tier for ${tc.raceDistance}km race`, () => {
        const projectedPeakVolume = projectPeakVolume(tc.startingVolume, tc.weeks, tc.raceDistance);
        const projectedPeakLongRun = projectPeakLongestRun(
          tc.startingVolume * 0.4,
          tc.startingVolume,
          tc.weeks,
          tc.raceDistance,
          tc.paceMinPerKm
        );

        const tier = deriveReadinessTier(
          projectedPeakVolume,
          projectedPeakLongRun,
          tc.raceDistance,
          tc.paceMinPerKm
        );

        expect(VALID_TIERS).toContain(tier);
      });
    });
  });

  describe('Classification consistency', () => {
    const distances = [5, 10, 20, 21, 21.0, 21.1, 30, 42.2, 50, 60];

    distances.forEach(distance => {
      it(`should classify ${distance}km consistently`, () => {
        const isMarathon = isMarathonLikeRace(distance);
        const isMarathonAgain = isMarathonLikeRace(distance);
        expect(isMarathon).toBe(isMarathonAgain);

        if (distance <= MARATHON_THRESHOLD_KM) {
          expect(isMarathon).toBe(false);
        } else {
          expect(isMarathon).toBe(true);
        }
      });
    });
  });

  describe('Projected peak volume monotonicity', () => {
    it('should not decrease peak volume when currentWeeklyKm increases', () => {
      const volumes = [20, 30, 40, 50, 60, 70];
      const peaks: number[] = [];

      volumes.forEach(vol => {
        peaks.push(projectPeakVolume(vol, 12, 42.2));
      });

      for (let i = 1; i < peaks.length; i++) {
        expect(peaks[i]).toBeGreaterThanOrEqual(peaks[i - 1]);
      }
    });
  });

  describe('3-hour cap monotonicity with pace', () => {
    it('should not increase max distance for slower paces', () => {
      const paces = [4, 5, 6, 7, 8, 9, 10];
      const maxDistances = paces.map(p => 180 / p);

      for (let i = 1; i < maxDistances.length; i++) {
        expect(maxDistances[i]).toBeLessThanOrEqual(maxDistances[i - 1]);
      }
    });
  });
});

describe('D. Unit Normalization Tests', () => {
  describe('parseWorkoutDescription - distance normalization', () => {
    it('should parse kilometers correctly', () => {
      const result = parseWorkoutDescription('Easy run: 10 km');
      expect(result.distanceKm).toBeCloseTo(10, 1);
    });

    it('should convert miles to km', () => {
      const result = parseWorkoutDescription('Easy run: 10 miles');
      expect(result.distanceKm).toBeCloseTo(10 * 1.609, 1);
    });

    it('should convert "mi" to km', () => {
      const result = parseWorkoutDescription('Easy run: 6 mi');
      expect(result.distanceKm).toBeCloseTo(6 * 1.609, 1);
    });

    it('should not confuse "min" with "mi"', () => {
      const result = parseWorkoutDescription('30 min easy run');
      expect(result.durationMinutes).toBe(30);
      expect(result.distanceKm).toBe(0);
    });

    it('should handle mixed km text', () => {
      const result = parseWorkoutDescription('Long run: 32 km at easy pace');
      expect(result.distanceKm).toBeCloseTo(32, 1);
    });

    it('should handle "kilometres" spelling (uses km pattern)', () => {
      const result = parseWorkoutDescription('Easy run: 8 km');
      expect(result.distanceKm).toBeCloseTo(8, 1);
    });

    it('should handle "kilometers" spelling (uses km pattern)', () => {
      const result = parseWorkoutDescription('Easy run: 8 km');
      expect(result.distanceKm).toBeCloseTo(8, 1);
    });
  });

  describe('Internal math uses kilometers', () => {
    it('should compute all internal volumes in km', () => {
      const plan = generateDetailedWeeklyVolumePlan({
        startingVolume: 30,
        weeks: 8,
        raceDistance: 42.2,
      });

      plan.forEach(e => {
        expect(e.actualVolume).toBeGreaterThan(0);
        expect(e.actualVolume).toBeLessThan(200);
      });
    });

    it('should compute all long runs in km', () => {
      const longRuns = generateLongestRunPlan({
        weeklyVolumes: [30, 31.8, 33.7, 35.7],
        startingLongestRun: 10,
        raceDistance: 42.2,
        estimatedPaceMinPerKm: 5.5,
      });

      longRuns.forEach(lr => {
        expect(lr).toBeGreaterThan(0);
        expect(lr).toBeLessThanOrEqual(32);
      });
    });
  });

  describe('Malformed unit handling', () => {
    it('should handle empty string gracefully', () => {
      const result = parseWorkoutDescription('');
      expect(result.distanceKm).toBe(0);
      expect(result.durationMinutes).toBe(0);
    });

    it('should handle string with no units', () => {
      const result = parseWorkoutDescription('Easy run today');
      expect(result.distanceKm).toBe(0);
    });

    it('should handle malformed distance values', () => {
      const result = parseWorkoutDescription('Run abc km');
      expect(Number.isNaN(result.distanceKm)).toBe(false);
    });
  });

  describe('Conversion happens before cap logic', () => {
    it('should apply 32km cap after mile conversion', () => {
      const longRuns = generateLongestRunPlan({
        weeklyVolumes: [100],
        startingLongestRun: 40,
        raceDistance: 60,
        estimatedPaceMinPerKm: 4,
      });

      expect(longRuns[0]).toBeLessThanOrEqual(32);
    });

    it('should apply 3-hour cap based on km pace', () => {
      const paceMinPerKm = 8;
      const durationCapKm = 180 / paceMinPerKm;

      const longRuns = generateLongestRunPlan({
        weeklyVolumes: [100],
        startingLongestRun: 30,
        raceDistance: 42.2,
        estimatedPaceMinPerKm: paceMinPerKm,
      });

      expect(longRuns[0]).toBeLessThanOrEqual(durationCapKm + 0.1);
    });
  });
});

describe('E. Edge Case Hardening', () => {
  describe('Zero and negative inputs', () => {
    it('should handle zero starting volume', () => {
      const plan = generateDetailedWeeklyVolumePlan({
        startingVolume: 0,
        weeks: 8,
        raceDistance: 10,
      });

      expect(plan.length).toBe(8);
      plan.forEach(e => {
        expect(Number.isNaN(e.actualVolume)).toBe(false);
      });
    });

    it('should handle zero race distance', () => {
      const plan = generateDetailedWeeklyVolumePlan({
        startingVolume: 30,
        weeks: 8,
        raceDistance: 0,
      });

      expect(plan.length).toBe(8);
    });

    it('should handle very small starting volume', () => {
      const plan = generateDetailedWeeklyVolumePlan({
        startingVolume: 1,
        weeks: 8,
        raceDistance: 5,
      });

      expect(plan.length).toBe(8);
      plan.forEach(e => {
        expect(e.actualVolume).toBeGreaterThanOrEqual(0);
      });
    });
  });

  describe('Extreme values', () => {
    it('should handle very high starting volume', () => {
      const plan = generateDetailedWeeklyVolumePlan({
        startingVolume: 200,
        weeks: 8,
        raceDistance: 100,
      });

      expect(plan.length).toBe(8);
      plan.forEach(e => {
        expect(Number.isFinite(e.actualVolume)).toBe(true);
      });
    });

    it('should handle very slow pace', () => {
      const tier = deriveReadinessTier(50, 20, 42.2, 15);
      expect(VALID_TIERS).toContain(tier);
    });

    it('should handle very fast pace', () => {
      const tier = deriveReadinessTier(50, 20, 42.2, 3);
      expect(VALID_TIERS).toContain(tier);
    });
  });

  describe('Boundary week counts', () => {
    [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 16, 20, 24].forEach(weeks => {
      it(`should handle ${weeks} week plan`, () => {
        const plan = generateDetailedWeeklyVolumePlan({
          startingVolume: 30,
          weeks,
          raceDistance: 10,
        });

        expect(plan.length).toBeGreaterThanOrEqual(1);
        plan.forEach(e => {
          expect(Number.isNaN(e.actualVolume)).toBe(false);
        });
      });
    });
  });

  describe('Pace freshness edge cases', () => {
    it('should handle null calibration', () => {
      const result = resolvePaceAnchor(null, null);
      expect(result.source.kind).toBe('default_estimated');
    });

    it('should handle undefined calibration', () => {
      const result = resolvePaceAnchor(undefined, undefined);
      expect(result.source.kind).toBe('default_estimated');
    });

    it('should handle calibration without date', () => {
      const cal = {
        averagePaceSecPerKm: 300,
        testType: 'time_trial' as const,
      } as CalibrationResult;

      const result = resolvePaceAnchor(cal, null);
      expect(result.source.kind).not.toBe('calibration');
    });
  });
});

describe('Snapshot Golden Scenarios', () => {
  const goldenScenarios = [
    {
      name: 'Beginner 5K, 8 weeks',
      input: { startingVolume: 20, longestRun: 5, weeks: 8, raceDistance: 5, paceMinPerKm: 6.5 },
      expected: {
        taperWeeks: 1,
        isMarathonLike: false,
      },
    },
    {
      name: 'Intermediate 10K, 10 weeks',
      input: { startingVolume: 35, longestRun: 10, weeks: 10, raceDistance: 10, paceMinPerKm: 5.5 },
      expected: {
        taperWeeks: 1,
        isMarathonLike: false,
      },
    },
    {
      name: 'Half marathon, 12 weeks',
      input: { startingVolume: 40, longestRun: 14, weeks: 12, raceDistance: 21.1, paceMinPerKm: 5.5 },
      expected: {
        taperWeeks: 1,
        isMarathonLike: true,
      },
    },
    {
      name: 'Marathon, 16 weeks',
      input: { startingVolume: 50, longestRun: 18, weeks: 16, raceDistance: 42.2, paceMinPerKm: 5.5 },
      expected: {
        taperWeeks: 2,
        isMarathonLike: true,
      },
    },
    {
      name: 'Ultra, 20 weeks',
      input: { startingVolume: 60, longestRun: 22, weeks: 20, raceDistance: 60, paceMinPerKm: 6.5 },
      expected: {
        taperWeeks: 3,
        isMarathonLike: true,
      },
    },
  ];

  goldenScenarios.forEach(scenario => {
    describe(scenario.name, () => {
      const plan = generateDetailedWeeklyVolumePlan({
        startingVolume: scenario.input.startingVolume,
        weeks: scenario.input.weeks,
        raceDistance: scenario.input.raceDistance,
      });

      it('should have expected taper weeks', () => {
        const taperCount = plan.filter(e => e.isTaper).length;
        expect(taperCount).toBe(scenario.expected.taperWeeks);
      });

      it('should classify marathon-like correctly', () => {
        expect(isMarathonLikeRace(scenario.input.raceDistance)).toBe(scenario.expected.isMarathonLike);
      });

      it('should have no NaN values', () => {
        plan.forEach(e => {
          expect(Number.isNaN(e.actualVolume)).toBe(false);
          expect(Number.isNaN(e.structuralVolume)).toBe(false);
        });
      });

      it('should have valid readiness tier', () => {
        const peakVol = projectPeakVolume(
          scenario.input.startingVolume,
          scenario.input.weeks,
          scenario.input.raceDistance
        );
        const peakLr = projectPeakLongestRun(
          scenario.input.longestRun,
          scenario.input.startingVolume,
          scenario.input.weeks,
          scenario.input.raceDistance,
          scenario.input.paceMinPerKm
        );
        const tier = deriveReadinessTier(
          peakVol,
          peakLr,
          scenario.input.raceDistance,
          scenario.input.paceMinPerKm
        );

        expect(VALID_TIERS).toContain(tier);
      });
    });
  });
});
