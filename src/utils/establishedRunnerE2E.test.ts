import { describe, it, expect } from 'vitest';
import { buildStructuralGuidance, detectPlanArchetype } from './planStructureBuilder';
import { calculateRaceFeasibility, projectPeakVolume, projectPeakLongestRun } from './distanceFeasibilityEngine';

describe('Established Runner End-to-End Verification', () => {
  const ESTABLISHED_MARATHON_RUNNER = {
    currentWeeklyKm: 60,
    currentLongestRun: 26,
    raceDistance: 42.2,
    weeksToRace: 16,
    pace: 5.5,
  };

  const DEVELOPMENT_MARATHON_RUNNER = {
    currentWeeklyKm: 30,
    currentLongestRun: 12,
    raceDistance: 42.2,
    weeksToRace: 16,
    pace: 6.0,
  };

  describe('Archetype Detection', () => {
    it('detects established marathon runner correctly', () => {
      const archetype = detectPlanArchetype(60, 26, 42.2);
      expect(archetype).toBe('established');
    });

    it('detects development marathon runner correctly', () => {
      const archetype = detectPlanArchetype(30, 12, 42.2);
      expect(archetype).toBe('development');
    });

    it('detects established half marathon runner correctly', () => {
      const archetype = detectPlanArchetype(40, 18, 21.1);
      expect(archetype).toBe('established');
    });

    it('detects development half marathon runner correctly', () => {
      const archetype = detectPlanArchetype(25, 10, 21.1);
      expect(archetype).toBe('development');
    });
  });

  describe('Structural Guidance Generation', () => {
    it('generates stable volume progression for established runner', () => {
      const sg = buildStructuralGuidance({
        startingWeeklyKm: ESTABLISHED_MARATHON_RUNNER.currentWeeklyKm,
        startingLongestRunKm: ESTABLISHED_MARATHON_RUNNER.currentLongestRun,
        totalWeeks: ESTABLISHED_MARATHON_RUNNER.weeksToRace,
        raceDistanceKm: ESTABLISHED_MARATHON_RUNNER.raceDistance,
        ambitionTier: 'base',
      });

      expect(sg.planArchetype).toBe('established');

      const taperStart = sg.taperStartWeek;
      const buildVolumes = sg.weeklyVolumes.slice(0, taperStart);
      const startVol = buildVolumes[0];
      const peakVol = Math.max(...buildVolumes);
      const growthPercent = ((peakVol - startVol) / startVol) * 100;

      expect(growthPercent).toBeLessThan(10);
      expect(startVol).toBeCloseTo(60, 0);
    });

    it('generates growth-oriented volume for development runner', () => {
      const sg = buildStructuralGuidance({
        startingWeeklyKm: DEVELOPMENT_MARATHON_RUNNER.currentWeeklyKm,
        startingLongestRunKm: DEVELOPMENT_MARATHON_RUNNER.currentLongestRun,
        totalWeeks: DEVELOPMENT_MARATHON_RUNNER.weeksToRace,
        raceDistanceKm: DEVELOPMENT_MARATHON_RUNNER.raceDistance,
        ambitionTier: 'base',
      });

      expect(sg.planArchetype).toBe('development');

      const taperStart = sg.taperStartWeek;
      const buildVolumes = sg.weeklyVolumes.slice(0, taperStart);
      const startVol = buildVolumes[0];
      const peakVol = Math.max(...buildVolumes);
      const growthPercent = ((peakVol - startVol) / startVol) * 100;

      expect(growthPercent).toBeGreaterThan(50);
    });

    it('progresses long runs toward specificity for established runner', () => {
      const sg = buildStructuralGuidance({
        startingWeeklyKm: ESTABLISHED_MARATHON_RUNNER.currentWeeklyKm,
        startingLongestRunKm: ESTABLISHED_MARATHON_RUNNER.currentLongestRun,
        totalWeeks: ESTABLISHED_MARATHON_RUNNER.weeksToRace,
        raceDistanceKm: ESTABLISHED_MARATHON_RUNNER.raceDistance,
        ambitionTier: 'base',
      });

      const taperStart = sg.taperStartWeek;
      const buildLongRuns = sg.longRunTargets.slice(0, taperStart);
      const startLR = buildLongRuns[0];
      const peakLR = Math.max(...buildLongRuns);

      expect(startLR).toBeCloseTo(26, 0);
      expect(peakLR).toBeGreaterThanOrEqual(28);
      expect(peakLR).toBeLessThanOrEqual(32);
    });
  });

  describe('Feasibility Projections Match Structural Guidance', () => {
    it('established runner: feasibility projection matches structural guidance peak', () => {
      const sg = buildStructuralGuidance({
        startingWeeklyKm: ESTABLISHED_MARATHON_RUNNER.currentWeeklyKm,
        startingLongestRunKm: ESTABLISHED_MARATHON_RUNNER.currentLongestRun,
        totalWeeks: ESTABLISHED_MARATHON_RUNNER.weeksToRace,
        raceDistanceKm: ESTABLISHED_MARATHON_RUNNER.raceDistance,
        ambitionTier: 'base',
      });

      const taperStart = sg.taperStartWeek;
      const sgPeakVolume = Math.max(...sg.weeklyVolumes.slice(0, taperStart));
      const sgPeakLongRun = Math.max(...sg.longRunTargets.slice(0, taperStart));

      const feasibility = calculateRaceFeasibility({
        currentWeeklyVolume: ESTABLISHED_MARATHON_RUNNER.currentWeeklyKm,
        currentLongestRun: ESTABLISHED_MARATHON_RUNNER.currentLongestRun,
        raceDistance: ESTABLISHED_MARATHON_RUNNER.raceDistance,
        weeksToRace: ESTABLISHED_MARATHON_RUNNER.weeksToRace,
        assumedPaceMinPerKm: ESTABLISHED_MARATHON_RUNNER.pace,
      });

      expect(feasibility.projectedPeakVolume).toBeCloseTo(sgPeakVolume, 0);
      expect(Math.abs(feasibility.projectedPeakLongestRun - sgPeakLongRun)).toBeLessThan(3);
    });

    it('development runner: feasibility projection matches structural guidance peak', () => {
      const sg = buildStructuralGuidance({
        startingWeeklyKm: DEVELOPMENT_MARATHON_RUNNER.currentWeeklyKm,
        startingLongestRunKm: DEVELOPMENT_MARATHON_RUNNER.currentLongestRun,
        totalWeeks: DEVELOPMENT_MARATHON_RUNNER.weeksToRace,
        raceDistanceKm: DEVELOPMENT_MARATHON_RUNNER.raceDistance,
        ambitionTier: 'base',
      });

      const taperStart = sg.taperStartWeek;
      const sgPeakVolume = Math.max(...sg.weeklyVolumes.slice(0, taperStart));
      const sgPeakLongRun = Math.max(...sg.longRunTargets.slice(0, taperStart));

      const feasibility = calculateRaceFeasibility({
        currentWeeklyVolume: DEVELOPMENT_MARATHON_RUNNER.currentWeeklyKm,
        currentLongestRun: DEVELOPMENT_MARATHON_RUNNER.currentLongestRun,
        raceDistance: DEVELOPMENT_MARATHON_RUNNER.raceDistance,
        weeksToRace: DEVELOPMENT_MARATHON_RUNNER.weeksToRace,
        assumedPaceMinPerKm: DEVELOPMENT_MARATHON_RUNNER.pace,
      });

      expect(feasibility.projectedPeakVolume).toBeCloseTo(sgPeakVolume, 0);
      expect(feasibility.projectedPeakLongestRun).toBeCloseTo(sgPeakLongRun, 0);
    });
  });

  describe('Volume Differentiation Between Archetypes', () => {
    it('established runner peak is much lower than development runner peak', () => {
      const establishedFeas = calculateRaceFeasibility({
        currentWeeklyVolume: ESTABLISHED_MARATHON_RUNNER.currentWeeklyKm,
        currentLongestRun: ESTABLISHED_MARATHON_RUNNER.currentLongestRun,
        raceDistance: ESTABLISHED_MARATHON_RUNNER.raceDistance,
        weeksToRace: ESTABLISHED_MARATHON_RUNNER.weeksToRace,
        assumedPaceMinPerKm: ESTABLISHED_MARATHON_RUNNER.pace,
      });

      const devFeas = calculateRaceFeasibility({
        currentWeeklyVolume: DEVELOPMENT_MARATHON_RUNNER.currentWeeklyKm,
        currentLongestRun: DEVELOPMENT_MARATHON_RUNNER.currentLongestRun,
        raceDistance: DEVELOPMENT_MARATHON_RUNNER.raceDistance,
        weeksToRace: DEVELOPMENT_MARATHON_RUNNER.weeksToRace,
        assumedPaceMinPerKm: DEVELOPMENT_MARATHON_RUNNER.pace,
      });

      const establishedGrowth = ((establishedFeas.projectedPeakVolume - 60) / 60) * 100;
      const developmentGrowth = ((devFeas.projectedPeakVolume - 30) / 30) * 100;

      expect(establishedGrowth).toBeLessThan(10);
      expect(developmentGrowth).toBeGreaterThan(50);
    });

    it('established runner starts near current reality', () => {
      const sg = buildStructuralGuidance({
        startingWeeklyKm: 60,
        startingLongestRunKm: 26,
        totalWeeks: 16,
        raceDistanceKm: 42.2,
        ambitionTier: 'base',
      });

      expect(sg.weeklyVolumes[0]).toBe(60);
      expect(sg.longRunTargets[0]).toBe(26);
    });
  });

  describe('Ambition Tier Handling', () => {
    it('performance tier increases volume targets appropriately', () => {
      const baseSg = buildStructuralGuidance({
        startingWeeklyKm: 60,
        startingLongestRunKm: 26,
        totalWeeks: 16,
        raceDistanceKm: 42.2,
        ambitionTier: 'base',
      });

      const perfSg = buildStructuralGuidance({
        startingWeeklyKm: 60,
        startingLongestRunKm: 26,
        totalWeeks: 16,
        raceDistanceKm: 42.2,
        ambitionTier: 'performance',
      });

      const basePeak = Math.max(...baseSg.weeklyVolumes.slice(0, baseSg.taperStartWeek));
      const perfPeak = Math.max(...perfSg.weeklyVolumes.slice(0, perfSg.taperStartWeek));

      expect(perfPeak).toBeGreaterThanOrEqual(basePeak);
    });
  });

  describe('Edge Cases', () => {
    it('borderline established runner (just above thresholds) gets established treatment', () => {
      const sg = buildStructuralGuidance({
        startingWeeklyKm: 51,
        startingLongestRunKm: 25,
        totalWeeks: 16,
        raceDistanceKm: 42.2,
        ambitionTier: 'base',
      });

      expect(sg.planArchetype).toBe('established');

      const buildVolumes = sg.weeklyVolumes.slice(0, sg.taperStartWeek);
      const startVol = buildVolumes[0];
      const peakVol = Math.max(...buildVolumes);
      const growthPercent = ((peakVol - startVol) / startVol) * 100;

      expect(growthPercent).toBeLessThan(10);
    });

    it('borderline development runner (just below thresholds) gets development treatment', () => {
      const sg = buildStructuralGuidance({
        startingWeeklyKm: 49,
        startingLongestRunKm: 23,
        totalWeeks: 16,
        raceDistanceKm: 42.2,
        ambitionTier: 'base',
      });

      expect(sg.planArchetype).toBe('development');

      const buildVolumes = sg.weeklyVolumes.slice(0, sg.taperStartWeek);
      const startVol = buildVolumes[0];
      const peakVol = Math.max(...buildVolumes);
      const growthPercent = ((peakVol - startVol) / startVol) * 100;

      expect(growthPercent).toBeGreaterThan(30);
    });

    it('short plan (6 weeks) still works for established runner', () => {
      const sg = buildStructuralGuidance({
        startingWeeklyKm: 60,
        startingLongestRunKm: 26,
        totalWeeks: 6,
        raceDistanceKm: 42.2,
        ambitionTier: 'base',
      });

      expect(sg.planArchetype).toBe('established');
      expect(sg.weeklyVolumes.length).toBe(6);
      expect(sg.weeklyVolumes[0]).toBeCloseTo(60, 0);
    });
  });
});
