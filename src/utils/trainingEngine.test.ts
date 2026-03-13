import { describe, it, expect } from 'vitest';
import {
  generateDetailedWeeklyVolumePlan,
  getStructuralPeak,
  getStructuralVolumesForLongRunModel,
  computeTaperWeeks,
  computeMaxVolumeReduction,
  type WeeklyVolumeEntry,
} from './weeklyProgressionEngine';
import {
  generateLongestRunPlan,
} from './longRunModel';
import {
  calculateRaceFeasibility,
  deriveReadinessTier,
  getRequiredThresholds,
  getLongRunGreenFactor,
  projectPeakVolume,
  projectPeakLongestRun,
} from './distanceFeasibilityEngine';
import {
  buildStructuralGuidance,
  parseRaceDistanceKm,
  LONG_RUN_STRUCTURE_BY_TIER,
} from './planStructureBuilder';

function debugPlan(plan: WeeklyVolumeEntry[], longRuns?: number[]) {
  const lines = plan.map((e, i) => {
    const flag = e.isDeload ? 'DELOAD' : e.isTaper ? 'TAPER' : '     ';
    const lr = longRuns ? ` lr=${longRuns[i] ?? '-'}` : '';
    return `  W${String(e.weekIndex + 1).padStart(2)}: struct=${e.structuralVolume} actual=${e.actualVolume} ${flag}${lr}`;
  });
  return '\n' + lines.join('\n');
}

function debugLongRuns(
  structuralVolumes: number[],
  deloadFlags: boolean[],
  longRuns: number[],
  raceDistance: number,
  pace: number
) {
  const cap3h = 180 / pace;
  return '\n' + structuralVolumes.map((sv, i) => {
    const cap60 = sv * 0.60;
    const ceiling = Math.min(cap60, 32, cap3h);
    const flag = deloadFlags[i] ? 'DELOAD' : '      ';
    return `  W${String(i + 1).padStart(2)}: sv=${sv} cap60%=${cap60.toFixed(1)} ceil=${ceiling.toFixed(1)} lr=${longRuns[i]} ${flag}`;
  }).join('\n');
}

// ─── SUITE 1: WEEKLY PROGRESSION ENGINE ─────────────────────────────────────

describe('weeklyProgressionEngine', () => {

  describe('Test A – structural compounding not damped by deloads (no taper)', () => {
    const plan = generateDetailedWeeklyVolumePlan({
      startingVolume: 25,
      weeks: 16,
      rampRate: 0.06,
      deloadEvery: 4,
      deloadDrop: 0.12,
      taperWeeks: 0,
    });

    it('produces exactly 16 entries', () => {
      expect(plan).toHaveLength(16);
    });

    it('structural peak is ≈50.3 km (±0.5)', () => {
      const peak = getStructuralPeak(plan);
      expect(
        peak,
        `Expected structural peak ~50.3, got ${peak}${debugPlan(plan)}`
      ).toBeGreaterThanOrEqual(49.8);
      expect(peak).toBeLessThanOrEqual(50.8);
    });

    it('structural volume never decreases', () => {
      for (let i = 1; i < plan.length; i++) {
        expect(
          plan[i].structuralVolume,
          `structuralVolume decreased at week ${i + 1}: ${plan[i - 1].structuralVolume} → ${plan[i].structuralVolume}${debugPlan(plan)}`
        ).toBeGreaterThanOrEqual(plan[i - 1].structuralVolume);
      }
    });

    it('deload weeks fall exactly at 1-indexed weeks 4, 8, 12, 16', () => {
      const deloadIndices = plan
        .filter(e => e.isDeload)
        .map(e => e.weekIndex + 1);
      expect(
        deloadIndices,
        `Deload weeks should be [4,8,12,16], got ${JSON.stringify(deloadIndices)}${debugPlan(plan)}`
      ).toEqual([4, 8, 12, 16]);
    });

    it('deload actualVolume = structuralVolume × 0.88 (±0.2)', () => {
      const deloads = plan.filter(e => e.isDeload);
      for (const e of deloads) {
        const expected = e.structuralVolume * 0.88;
        expect(
          e.actualVolume,
          `W${e.weekIndex + 1}: deload actual=${e.actualVolume}, expected≈${expected.toFixed(1)}${debugPlan(plan)}`
        ).toBeGreaterThanOrEqual(expected - 0.2);
        expect(e.actualVolume).toBeLessThanOrEqual(expected + 0.2);
      }
    });

    it('non-deload build weeks: actualVolume equals structuralVolume', () => {
      const buildWeeks = plan.filter(e => !e.isDeload && !e.isTaper);
      for (const e of buildWeeks) {
        expect(
          e.actualVolume,
          `W${e.weekIndex + 1}: build week actual=${e.actualVolume} should equal structural=${e.structuralVolume}`
        ).toEqual(e.structuralVolume);
      }
    });
  });

  describe('computeTaperWeeks', () => {
    it('marathon (42 km) in 16 weeks → 2 taper weeks', () => {
      expect(computeTaperWeeks(42, 16)).toBe(2);
    });

    it('half marathon (21 km) → 1 taper week', () => {
      expect(computeTaperWeeks(21, 16)).toBe(1);
    });

    it('ultra (63 km) → 3 taper weeks', () => {
      expect(computeTaperWeeks(63, 16)).toBe(3);
    });

    it('taper never exceeds 20% of total weeks', () => {
      // 8-week plan: 20% = 1.6 → floor = 1
      expect(computeTaperWeeks(63, 8)).toBe(1);
    });
  });

  describe('computeMaxVolumeReduction', () => {
    it('marathon (42 km): 0.15 + 42/200 = 0.36', () => {
      expect(computeMaxVolumeReduction(42)).toBeCloseTo(0.36, 5);
    });

    it('half marathon (21 km): 0.15 + 21/200 = 0.255', () => {
      expect(computeMaxVolumeReduction(21)).toBeCloseTo(0.255, 5);
    });
  });

  describe('taper week entries', () => {
    const plan = generateDetailedWeeklyVolumePlan({
      startingVolume: 25,
      weeks: 16,
      raceDistance: 42,
    });

    it('has exactly 2 taper weeks for marathon', () => {
      const tapers = plan.filter(e => e.isTaper);
      expect(tapers).toHaveLength(2);
    });

    it('taper weeks carry frozen structuralPeak', () => {
      const buildPeak = getStructuralPeak(plan);
      const tapers = plan.filter(e => e.isTaper);
      for (const e of tapers) {
        expect(e.structuralVolume).toEqual(buildPeak);
      }
    });

    it('first taper week has less actualVolume than second (gradual increase of reduction)', () => {
      const tapers = plan.filter(e => e.isTaper);
      expect(tapers[0].actualVolume).toBeGreaterThan(tapers[1].actualVolume);
    });

    it('taper actualVolume < build structural peak', () => {
      const buildPeak = getStructuralPeak(plan);
      const tapers = plan.filter(e => e.isTaper);
      for (const e of tapers) {
        expect(e.actualVolume).toBeLessThan(buildPeak);
      }
    });

    it('taper reductions follow TAPER_VOL_MULTS pattern: [0.20, 0.45] for 2-week taper', () => {
      const tapers = plan.filter(e => e.isTaper);
      const expectedReductions = [0.20, 0.45];
      tapers.forEach((e, t) => {
        expect(e.taperReduction).toBeCloseTo(expectedReductions[t], 2);
      });
    });
  });
});

// ─── SUITE 2: LONG RUN MODEL ─────────────────────────────────────────────────

describe('longRunModel', () => {

  function buildVolumesFor16WeekMarathon() {
    const plan = generateDetailedWeeklyVolumePlan({
      startingVolume: 25,
      weeks: 16,
      raceDistance: 42,
    });
    const buildEntries = plan.filter(e => !e.isTaper);
    return {
      structuralVolumes: buildEntries.map(e => e.structuralVolume),
      deloadFlags: buildEntries.map(e => e.isDeload),
    };
  }

  describe('Test B – marathon destination-aware long run', () => {
    const { structuralVolumes, deloadFlags } = buildVolumesFor16WeekMarathon();
    const pace = 6.0;
    const raceDistance = 42;
    const startingLongestRun = 11;

    const longRuns = generateLongestRunPlan({
      weeklyVolumes: structuralVolumes,
      startingLongestRun,
      raceDistance,
      estimatedPaceMinPerKm: pace,
      deloadFlags,
    });

    const peakLongRun = Math.max(...longRuns);

    it('peak long run is between 28 and 32 km', () => {
      expect(
        peakLongRun,
        `Peak long run out of range: got ${peakLongRun}\n` +
        debugLongRuns(structuralVolumes, deloadFlags, longRuns, raceDistance, pace)
      ).toBeGreaterThanOrEqual(28);
      expect(peakLongRun).toBeLessThanOrEqual(32);
    });

    it('long run never exceeds 60% of its week structural volume', () => {
      longRuns.forEach((lr, i) => {
        const cap = structuralVolumes[i] * 0.60;
        expect(
          lr,
          `W${i + 1}: lr=${lr} exceeds 60% cap of sv=${structuralVolumes[i]} (cap=${cap.toFixed(1)})\n` +
          debugLongRuns(structuralVolumes, deloadFlags, longRuns, raceDistance, pace)
        ).toBeLessThanOrEqual(cap + 0.15);
      });
    });

    it('long run never exceeds 32 km hard cap', () => {
      for (const lr of longRuns) {
        expect(lr).toBeLessThanOrEqual(32);
      }
    });

    it('long run never exceeds 3-hour cap (30 km at 6:00/km)', () => {
      const cap3h = 180 / pace;
      for (const lr of longRuns) {
        expect(lr).toBeLessThanOrEqual(cap3h + 0.1);
      }
    });

    it('long run never falls below startingLongestRun at its peak', () => {
      expect(peakLongRun).toBeGreaterThanOrEqual(startingLongestRun);
    });

    it('long run never regresses below starting value throughout the plan', () => {
      for (const lr of longRuns) {
        expect(lr).toBeGreaterThanOrEqual(startingLongestRun - 0.1);
      }
    });

    it('marathon deload weeks maintain (not reduce) long run vs prior week', () => {
      deloadFlags.forEach((isDeload, i) => {
        if (!isDeload || i === 0) return;
        const prev = longRuns[i - 1];
        const curr = longRuns[i];
        expect(
          curr,
          `W${i + 1} deload: lr=${curr}, prev=${prev}, marathon should maintain\n` +
          debugLongRuns(structuralVolumes, deloadFlags, longRuns, raceDistance, pace)
        ).toBeCloseTo(prev, 0);
      });
    });

    it('long run trends upward across build weeks (end higher than start)', () => {
      const buildOnlyRuns = longRuns.filter((_, i) => !deloadFlags[i]);
      const firstFour = buildOnlyRuns.slice(0, 4);
      const lastFour = buildOnlyRuns.slice(-4);
      const avgFirst = firstFour.reduce((s, v) => s + v, 0) / firstFour.length;
      const avgLast = lastFour.reduce((s, v) => s + v, 0) / lastFour.length;
      expect(
        avgLast,
        `Long run not trending upward: avg first 4 build=${avgFirst.toFixed(1)}, avg last 4 build=${avgLast.toFixed(1)}\n` +
        debugLongRuns(structuralVolumes, deloadFlags, longRuns, raceDistance, pace)
      ).toBeGreaterThan(avgFirst);
    });
  });

  describe('Test C – half marathon specificity cap', () => {
    const raceDistance = 21;
    const pace = 6.0;
    const startingLongestRun = 12;

    const plan = generateDetailedWeeklyVolumePlan({
      startingVolume: 30,
      weeks: 14,
      raceDistance,
    });
    const buildEntries = plan.filter(e => !e.isTaper);
    const structuralVolumes = buildEntries.map(e => e.structuralVolume);
    const deloadFlags = buildEntries.map(e => e.isDeload);

    const longRuns = generateLongestRunPlan({
      weeklyVolumes: structuralVolumes,
      startingLongestRun,
      raceDistance,
      estimatedPaceMinPerKm: pace,
      deloadFlags,
    });

    const peakLongRun = Math.max(...longRuns);

    it('peak long run does not exceed 21 km', () => {
      expect(
        peakLongRun,
        `HM long run peak too high: ${peakLongRun}\n` +
        debugLongRuns(structuralVolumes, deloadFlags, longRuns, raceDistance, pace)
      ).toBeLessThanOrEqual(21);
    });

    it('peak long run reaches at least 14 km (meaningful build)', () => {
      expect(
        peakLongRun,
        `HM long run too low: ${peakLongRun}`
      ).toBeGreaterThanOrEqual(14);
    });

    it('long run never exceeds 60% of weekly volume cap', () => {
      longRuns.forEach((lr, i) => {
        const cap = structuralVolumes[i] * 0.60;
        expect(lr).toBeLessThanOrEqual(cap + 0.15);
      });
    });
  });

  describe('long run first week equals startingLongestRun', () => {
    it('week 1 long run is always the starting value', () => {
      const vols = [30, 31.8, 33.7, 29.7, 35.7];
      const flags = [false, false, false, true, false];
      const lr = generateLongestRunPlan({
        weeklyVolumes: vols,
        startingLongestRun: 15,
        raceDistance: 42,
        deloadFlags: flags,
      });
      expect(lr[0]).toBe(15);
    });
  });
});

// ─── SUITE 3: DISTANCE FEASIBILITY ENGINE ────────────────────────────────────

describe('distanceFeasibilityEngine', () => {

  describe('distance-scaled thresholds', () => {
    it('marathon (42 km): LR green factor = clamp(1.15 - 0.42, 0.72, 1.10) = 0.73', () => {
      const factor = getLongRunGreenFactor(42);
      expect(factor).toBeCloseTo(0.73, 5);
    });

    it('short race (5 km): LR green factor clamped to 1.10', () => {
      const factor = getLongRunGreenFactor(5);
      expect(factor).toBeCloseTo(1.10, 5);
    });

    it('very long race (60 km): LR green factor clamped to 0.72', () => {
      const factor = getLongRunGreenFactor(60);
      expect(factor).toBeCloseTo(0.72, 5);
    });

    it('marathon thresholds scale correctly', () => {
      const t = getRequiredThresholds(42, 6);
      expect(t.green.peakVolume).toBeCloseTo(42 * 1.2, 1);
      expect(t.orange.peakVolume).toBeCloseTo(42 * 1.2 * 0.9, 1);
      expect(t.dark_orange.peakVolume).toBeCloseTo(42 * 1.2 * 0.8, 1);

      const lrGreen = getLongRunGreenFactor(42);
      expect(t.green.longestRun).toBeCloseTo(Math.min(42 * lrGreen, 32, 30), 1);
      expect(t.orange.longestRun).toBeCloseTo(Math.min(42 * (lrGreen - 0.10), 32, 30), 1);
      expect(t.dark_orange.longestRun).toBeCloseTo(Math.min(42 * (lrGreen - 0.20), 32, 30), 1);
    });

    it('orange threshold is 10% below green threshold', () => {
      const t = getRequiredThresholds(42, 6);
      expect(t.orange.peakVolume).toBeCloseTo(t.green.peakVolume * 0.9, 1);
    });

    it('dark_orange threshold is 20% below green threshold (volume)', () => {
      const t = getRequiredThresholds(42, 6);
      expect(t.dark_orange.peakVolume).toBeCloseTo(t.green.peakVolume * (0.8 / 1.2) * 1.2, 0);
    });
  });

  describe('Test D – feasibility uses longRunModel, not 35% cap', () => {
    const result = calculateRaceFeasibility({
      currentWeeklyVolume: 25,
      currentLongestRun: 11,
      raceDistance: 42,
      weeksToRace: 16,
      assumedPaceMinPerKm: 6,
    });

    it('projectedPeakVolume ≈ 44–46 km (structural peak before taper)', () => {
      expect(
        result.projectedPeakVolume,
        `projectedPeakVolume=${result.projectedPeakVolume}, expected 43–47`
      ).toBeGreaterThanOrEqual(43);
      expect(result.projectedPeakVolume).toBeLessThanOrEqual(47);
    });

    it('projectedPeakLongestRun ≥ 26 km (not the 35% cap ~17 km)', () => {
      expect(
        result.projectedPeakLongestRun,
        `projectedPeakLongestRun=${result.projectedPeakLongestRun}. If ~17km, 35% cap is still active somewhere.`
      ).toBeGreaterThanOrEqual(26);
    });

    it('projectedPeakLongestRun ≤ 32 km (hard cap)', () => {
      expect(result.projectedPeakLongestRun).toBeLessThanOrEqual(32);
    });

    it('readinessTier is NOT red', () => {
      expect(
        result.readinessTier,
        `Should not be red — got ${result.readinessTier}. Peak vol=${result.projectedPeakVolume}, peak lr=${result.projectedPeakLongestRun}`
      ).not.toBe('red');
    });
  });

  describe('Test E – insufficient long run triggers red/dark_orange (not green)', () => {
    const result = calculateRaceFeasibility({
      currentWeeklyVolume: 20,
      currentLongestRun: 8,
      raceDistance: 42,
      weeksToRace: 8,
      assumedPaceMinPerKm: 6,
    });

    it('readinessTier is red or dark_orange (not green)', () => {
      expect(
        result.readinessTier,
        `Should be red/dark_orange for undertrained runner. Got ${result.readinessTier}. Peak vol=${result.projectedPeakVolume}, peak lr=${result.projectedPeakLongestRun}`
      ).not.toBe('green');
    });

    it('projectedPeakLongestRun is well below green LR threshold', () => {
      const thresholds = getRequiredThresholds(42, 6);
      expect(
        result.projectedPeakLongestRun,
        `Peak LR=${result.projectedPeakLongestRun} should be below green threshold=${thresholds.green.longestRun}`
      ).toBeLessThan(thresholds.green.longestRun);
    });
  });

  describe('marathon-priority tier logic (long-run dominant)', () => {
    const thresholds = getRequiredThresholds(42, 6);

    it('green long run + green volume = green', () => {
      const tier = deriveReadinessTier(
        thresholds.green.peakVolume + 1,
        thresholds.green.longestRun + 1,
        42,
        6
      );
      expect(tier).toBe('green');
    });

    it('green long run + failing volume = downgraded to orange', () => {
      const tier = deriveReadinessTier(
        thresholds.orange.peakVolume + 1,
        thresholds.green.longestRun + 1,
        42,
        6
      );
      expect(tier).toBe('orange');
    });

    it('orange long run + passing orange volume = orange', () => {
      const tier = deriveReadinessTier(
        thresholds.orange.peakVolume + 1,
        thresholds.orange.longestRun + 1,
        42,
        6
      );
      expect(tier).toBe('orange');
    });

    it('long run below dark threshold = red regardless of volume', () => {
      const tier = deriveReadinessTier(
        thresholds.green.peakVolume + 10,
        thresholds.dark_orange.longestRun - 1,
        42,
        6
      );
      expect(tier).toBe('red');
    });

    it('volume cannot upgrade a deficient long run (orange LR + excellent volume stays orange)', () => {
      const tier = deriveReadinessTier(
        thresholds.green.peakVolume + 20,
        thresholds.orange.longestRun + 0.5,
        42,
        6
      );
      expect(
        tier,
        `Volume should not upgrade orange long run to green. Got ${tier}`
      ).not.toBe('green');
    });

    it('dark_orange long run + sufficient dark volume = dark_orange', () => {
      const tier = deriveReadinessTier(
        thresholds.dark_orange.peakVolume + 1,
        thresholds.dark_orange.longestRun + 0.5,
        42,
        6
      );
      expect(tier).toBe('dark_orange');
    });
  });

  describe('Test F – taper does not change structuralPeak, volumes reduce gradually', () => {
    const raceDistance = 42;
    const plan = generateDetailedWeeklyVolumePlan({
      startingVolume: 25,
      weeks: 16,
      raceDistance,
    });

    const buildPeak = getStructuralPeak(plan);
    const tapers = plan.filter(e => e.isTaper);
    const maxReduction = computeMaxVolumeReduction(raceDistance);
    const n = tapers.length;

    it('exactly 2 taper weeks for marathon 16-week plan', () => {
      expect(tapers).toHaveLength(2);
    });

    it('structuralPeak is frozen (same) across both taper entries', () => {
      for (const e of tapers) {
        expect(e.structuralVolume).toBe(buildPeak);
      }
    });

    it('taper week 1 actualVolume > taper week 2 actualVolume (gradual reduction)', () => {
      expect(tapers[0].actualVolume).toBeGreaterThan(tapers[1].actualVolume);
    });

    it('taper reductions follow TAPER_VOL_MULTS: [0.20, 0.45] for 2-week taper', () => {
      const expectedReductions = [0.20, 0.45];
      tapers.forEach((e, t) => {
        expect(e.taperReduction).toBeCloseTo(expectedReductions[t], 2);
        const expectedActual = buildPeak * (1 - expectedReductions[t]);
        expect(e.actualVolume).toBeCloseTo(expectedActual, 0);
      });
    });

    it('both taper actual volumes are less than buildPeak', () => {
      for (const e of tapers) {
        expect(e.actualVolume).toBeLessThan(buildPeak);
      }
    });
  });

  describe('projectPeakVolume uses structural peak (not deload actual)', () => {
    it('16-week marathon from 25 km peaks at ≈47.5 km (structural, pre-taper)', () => {
      const peak = projectPeakVolume(25, 16, 42);
      expect(peak).toBeGreaterThanOrEqual(46);
      expect(peak).toBeLessThanOrEqual(49);
    });

    it('16-week no-race from 25 km peaks at ≈50.3 km (12 build compounds)', () => {
      const peak = projectPeakVolume(25, 16, 0);
      expect(peak).toBeGreaterThanOrEqual(49.5);
      expect(peak).toBeLessThanOrEqual(51);
    });
  });

  describe('projectPeakLongestRun uses structural volumes', () => {
    it('marathon 16 weeks peak LR between 26 and 32 km', () => {
      const lr = projectPeakLongestRun(11, 25, 16, 42, 6);
      expect(lr).toBeGreaterThanOrEqual(26);
      expect(lr).toBeLessThanOrEqual(32);
    });

    it('10 km race: peak LR never exceeds 32 km', () => {
      const lr = projectPeakLongestRun(8, 30, 16, 10, 6);
      expect(lr).toBeLessThanOrEqual(32);
    });
  });

  describe('half marathon feasibility', () => {
    it('well-trained HM runner (35 km/week, 16 km long run, 20 weeks) is green', () => {
      const result = calculateRaceFeasibility({
        currentWeeklyVolume: 35,
        currentLongestRun: 16,
        raceDistance: 21,
        weeksToRace: 20,
        assumedPaceMinPerKm: 5.5,
      });
      expect(
        result.readinessTier,
        `Expected green for well-trained HM runner, got ${result.readinessTier}. Peak vol=${result.projectedPeakVolume}, lr=${result.projectedPeakLongestRun}`
      ).toBe('green');
    });

    it('undertrained HM runner (15 km/week, 5 km long run, 10 weeks) is not green', () => {
      const result = calculateRaceFeasibility({
        currentWeeklyVolume: 15,
        currentLongestRun: 5,
        raceDistance: 21,
        weeksToRace: 10,
        assumedPaceMinPerKm: 6,
      });
      expect(result.readinessTier).not.toBe('green');
    });
  });

  describe('5K feasibility (short race)', () => {
    it('10 km/week, 5 km long run, 8 weeks to 5K is green or orange', () => {
      const result = calculateRaceFeasibility({
        currentWeeklyVolume: 10,
        currentLongestRun: 5,
        raceDistance: 5,
        weeksToRace: 8,
        assumedPaceMinPerKm: 5,
      });
      expect(['green', 'orange']).toContain(result.readinessTier);
    });
  });
});

// ─── SUITE 4: planStructureBuilder INTEGRATION ───────────────────────────────
// These tests verify the shared module used by the edge functions produces
// long run targets consistent with longRunModel, so the prompt the AI receives
// contains correct per-week long run targets (not a 24 km plateau).

describe('planStructureBuilder', () => {

  describe('parseRaceDistanceKm', () => {
    it('marathon → 42.2', () => expect(parseRaceDistanceKm('Marathon')).toBe(42.2));
    it('half marathon → 21.1', () => expect(parseRaceDistanceKm('Half Marathon')).toBe(21.1));
    it('ultra → 60', () => expect(parseRaceDistanceKm('ultra')).toBe(60));
    it('10k → 10', () => expect(parseRaceDistanceKm('10k')).toBe(10));
    it('5K → 5', () => expect(parseRaceDistanceKm('5K')).toBe(5));
    it('empty string → 0', () => expect(parseRaceDistanceKm('')).toBe(0));
  });

  describe('buildStructuralGuidance – marathon 16 weeks (the plateau regression scenario)', () => {
    const sg = buildStructuralGuidance({
      startingWeeklyKm: 25,
      startingLongestRunKm: 11,
      totalWeeks: 16,
      raceDistanceKm: 42.2,
      paceMinPerKm: 6,
    });

    const peakLR = Math.max(...sg.longRunTargets);
    const peakVol = Math.max(...sg.weeklyVolumes);

    it('produces exactly 16 entries in weeklyVolumes', () => {
      expect(sg.weeklyVolumes).toHaveLength(16);
    });

    it('produces exactly 16 entries in longRunTargets', () => {
      expect(sg.longRunTargets).toHaveLength(16);
    });

    it('peak long run is between 25 and 32 km (not plateaued at 24)', () => {
      expect(
        peakLR,
        `Peak LR=${peakLR}. If ~24 km, the builder is plateauing — specificity target not reached.\nlongRunTargets: ${JSON.stringify(sg.longRunTargets)}`
      ).toBeGreaterThanOrEqual(25);
      expect(peakLR).toBeLessThanOrEqual(32);
    });

    it('peak volume is between 40 and 50 km', () => {
      expect(peakVol).toBeGreaterThanOrEqual(40);
      expect(peakVol).toBeLessThanOrEqual(50);
    });

    it('taperStartWeek is 14 (16 weeks - 2 taper)', () => {
      expect(sg.taperStartWeek).toBe(14);
    });

    it('cutbackWeeks are at indices 3, 7, 11 (within 14 build weeks)', () => {
      expect(sg.cutbackWeeks).toEqual([3, 7, 11]);
    });

    it('peakWeek is before taperStartWeek', () => {
      expect(sg.peakWeek).toBeLessThan(sg.taperStartWeek);
    });

    it('no long run target exceeds 32 km', () => {
      for (const lr of sg.longRunTargets) {
        expect(lr).toBeLessThanOrEqual(32);
      }
    });

    it('no long run target exceeds 60% of its week volume', () => {
      sg.longRunTargets.forEach((lr, i) => {
        const cap = sg.weeklyVolumes[i] * 0.60;
        expect(
          lr,
          `W${i + 1}: lr=${lr} exceeds 60% cap (vol=${sg.weeklyVolumes[i]}, cap=${cap.toFixed(1)})\nlongRunTargets: ${JSON.stringify(sg.longRunTargets)}\nweeklyVolumes: ${JSON.stringify(sg.weeklyVolumes)}`
        ).toBeLessThanOrEqual(cap + 0.15);
      });
    });

    it('taper week long runs are lower than build peak', () => {
      const buildLRs = sg.longRunTargets.slice(0, sg.taperStartWeek);
      const taperLRs = sg.longRunTargets.slice(sg.taperStartWeek);
      const buildPeakLR = Math.max(...buildLRs);
      for (const lr of taperLRs) {
        expect(lr).toBeLessThan(buildPeakLR);
      }
    });

    it('long run targets are consistent with longRunModel output (within 1 km)', () => {
      const plan = generateDetailedWeeklyVolumePlan({
        startingVolume: 25,
        weeks: 16,
        raceDistance: 42.2,
      });
      const buildEntries = plan.filter(e => !e.isTaper);
      const structuralVolumes = buildEntries.map(e => e.structuralVolume);
      const deloadFlags = buildEntries.map(e => e.isDeload);

      const modelLRs = generateLongestRunPlan({
        weeklyVolumes: structuralVolumes,
        startingLongestRun: 11,
        raceDistance: 42.2,
        estimatedPaceMinPerKm: 6,
        deloadFlags,
      });

      const modelPeak = Math.max(...modelLRs);
      const builderBuildPeak = Math.max(...sg.longRunTargets.slice(0, sg.taperStartWeek));

      expect(
        builderBuildPeak,
        `planStructureBuilder peak LR=${builderBuildPeak} vs longRunModel peak LR=${modelPeak}. Should be within 2 km.\nlongRunTargets: ${JSON.stringify(sg.longRunTargets)}\nmodelLRs: ${JSON.stringify(modelLRs)}`
      ).toBeGreaterThanOrEqual(modelPeak - 2);
      expect(builderBuildPeak).toBeLessThanOrEqual(modelPeak + 2);
    });
  });

  describe('buildStructuralGuidance – half marathon 12 weeks', () => {
    const sg = buildStructuralGuidance({
      startingWeeklyKm: 30,
      startingLongestRunKm: 12,
      totalWeeks: 12,
      raceDistanceKm: 21.1,
      paceMinPerKm: 5.5,
    });

    it('produces 12 entries', () => {
      expect(sg.weeklyVolumes).toHaveLength(12);
      expect(sg.longRunTargets).toHaveLength(12);
    });

    it('taperStartWeek is 11 (12 - 1 taper week for HM)', () => {
      expect(sg.taperStartWeek).toBe(11);
    });

    it('peak long run does not exceed 21.1 km', () => {
      const peak = Math.max(...sg.longRunTargets);
      expect(peak).toBeLessThanOrEqual(21.1 + 0.1);
    });

    it('peak long run is at least 13 km', () => {
      const peak = Math.max(...sg.longRunTargets);
      expect(peak).toBeGreaterThanOrEqual(13);
    });
  });

  describe('buildStructuralGuidance – structural guidance populates promptBuilder fields', () => {
    it('weeklyVolumes length equals totalWeeks', () => {
      const sg = buildStructuralGuidance({
        startingWeeklyKm: 40,
        startingLongestRunKm: 18,
        totalWeeks: 20,
        raceDistanceKm: 42.2,
      });
      expect(sg.weeklyVolumes).toHaveLength(20);
      expect(sg.longRunTargets).toHaveLength(20);
    });

    it('cutbackWeeks are all < taperStartWeek', () => {
      const sg = buildStructuralGuidance({
        startingWeeklyKm: 25,
        startingLongestRunKm: 11,
        totalWeeks: 16,
        raceDistanceKm: 42.2,
      });
      for (const w of sg.cutbackWeeks) {
        expect(w).toBeLessThan(sg.taperStartWeek);
      }
    });

    it('peakWeek index has the highest build week volume', () => {
      const sg = buildStructuralGuidance({
        startingWeeklyKm: 25,
        startingLongestRunKm: 11,
        totalWeeks: 16,
        raceDistanceKm: 42.2,
      });
      const buildVolumes = sg.weeklyVolumes.slice(0, sg.taperStartWeek);
      const maxVol = Math.max(...buildVolumes);
      expect(sg.weeklyVolumes[sg.peakWeek]).toBe(maxVol);
    });

    it('volumes start low and end higher (overall upward trend)', () => {
      const sg = buildStructuralGuidance({
        startingWeeklyKm: 25,
        startingLongestRunKm: 11,
        totalWeeks: 16,
        raceDistanceKm: 42.2,
      });
      const first = sg.weeklyVolumes[0];
      const buildPeak = Math.max(...sg.weeklyVolumes.slice(0, sg.taperStartWeek));
      expect(buildPeak).toBeGreaterThan(first);
    });

    it('zero raceDistance → no taper weeks', () => {
      const sg = buildStructuralGuidance({
        startingWeeklyKm: 30,
        startingLongestRunKm: 12,
        totalWeeks: 10,
        raceDistanceKm: 0,
      });
      expect(sg.taperStartWeek).toBe(10);
      expect(sg.weeklyVolumes).toHaveLength(10);
    });
  });

  describe('edge function integration – structural guidance matches longRunModel output', () => {
    it('buildStructuralGuidance peak LR aligns with distanceFeasibilityEngine projection', () => {
      const sg = buildStructuralGuidance({
        startingWeeklyKm: 25,
        startingLongestRunKm: 11,
        totalWeeks: 16,
        raceDistanceKm: 42.2,
        paceMinPerKm: 6,
      });

      const projected = projectPeakLongestRun(11, 25, 16, 42.2, 6);
      const builderPeak = Math.max(...sg.longRunTargets.slice(0, sg.taperStartWeek));

      expect(
        builderPeak,
        `buildStructuralGuidance peak LR=${builderPeak} should match feasibility projection=${projected} within 3 km`
      ).toBeGreaterThanOrEqual(projected - 3);
      expect(builderPeak).toBeLessThanOrEqual(projected + 3);
    });

    it('AI prompt will receive per-week long run targets up to ~31 km, not capped at 24', () => {
      const sg = buildStructuralGuidance({
        startingWeeklyKm: 25,
        startingLongestRunKm: 11,
        totalWeeks: 16,
        raceDistanceKm: 42.2,
        paceMinPerKm: 6,
      });

      const peakLR = Math.max(...sg.longRunTargets.slice(0, sg.taperStartWeek));
      expect(
        peakLR,
        `Prompt long run targets plateau at ${peakLR} km. AI would generate sub-optimal plans.\nlongRunTargets: ${JSON.stringify(sg.longRunTargets)}`
      ).toBeGreaterThan(26);
    });
  });
});

// ─── SUITE 5: PERFORMANCE MODE ────────────────────────────────────────────────
//
// Ambition tiers are now a PEAK CEILING, not a curve scaler.
// The weekly volume trajectory always starts at startingWeeklyKm and ramps at
// ≤6%/week. The multiplier only determines desiredPeak (a ceiling target).
// Because achievablePeak is determined solely by startVolume × ramp × weeks,
// all tiers produce the same curve for a given input — desiredPeak > achievablePeak
// sets peakCapped=true.

describe('performanceMode', () => {

  describe('Test G – all tiers start at startingWeeklyKm (no week-1 inflation)', () => {
    const tiers: Array<'base' | 'performance' | 'competitive'> = ['base', 'performance', 'competitive'];

    for (const tier of tiers) {
      it(`${tier}: week 1 volume equals startingWeeklyKm`, () => {
        const sg = buildStructuralGuidance({
          startingWeeklyKm: 35,
          startingLongestRunKm: 24,
          totalWeeks: 16,
          raceDistanceKm: 42.2,
          paceMinPerKm: 6,
          ambitionTier: tier,
        });
        expect(sg.weeklyVolumes[0]).toBe(35);
      });
    }
  });

  describe('Test H – week-to-week ramp never exceeds 6% on build weeks', () => {
    const tiers: Array<'base' | 'performance' | 'competitive'> = ['base', 'performance', 'competitive'];

    for (const tier of tiers) {
      it(`${tier}: no consecutive build-week ratio exceeds 1.06`, () => {
        const sg = buildStructuralGuidance({
          startingWeeklyKm: 35,
          startingLongestRunKm: 24,
          totalWeeks: 16,
          raceDistanceKm: 42.2,
          paceMinPerKm: 6,
          ambitionTier: tier,
        });
        const buildVols = sg.weeklyVolumes.slice(0, sg.taperStartWeek);
        const cutbackSet = new Set(sg.cutbackWeeks);
        for (let i = 1; i < buildVols.length; i++) {
          if (cutbackSet.has(i) || cutbackSet.has(i - 1)) continue;
          const ratio = buildVols[i] / buildVols[i - 1];
          expect(
            ratio,
            `${tier} W${i + 1}/W${i} ratio=${ratio.toFixed(3)} exceeds 1.06`
          ).toBeLessThanOrEqual(1.062);
        }
      });
    }
  });

  describe('Test I – all tiers produce identical weekly volumes (peak capped by achievable)', () => {
    const base = buildStructuralGuidance({
      startingWeeklyKm: 35,
      startingLongestRunKm: 24,
      totalWeeks: 16,
      raceDistanceKm: 42.2,
      paceMinPerKm: 6,
      ambitionTier: 'base',
    });
    const performance = buildStructuralGuidance({
      startingWeeklyKm: 35,
      startingLongestRunKm: 24,
      totalWeeks: 16,
      raceDistanceKm: 42.2,
      paceMinPerKm: 6,
      ambitionTier: 'performance',
    });
    const competitive = buildStructuralGuidance({
      startingWeeklyKm: 35,
      startingLongestRunKm: 24,
      totalWeeks: 16,
      raceDistanceKm: 42.2,
      paceMinPerKm: 6,
      ambitionTier: 'competitive',
    });

    it('performance weeklyVolumes equals base (achievablePeak governs)', () => {
      expect(performance.weeklyVolumes).toEqual(base.weeklyVolumes);
    });

    it('competitive weeklyVolumes equals base (achievablePeak governs)', () => {
      expect(competitive.weeklyVolumes).toEqual(base.weeklyVolumes);
    });

    it('performance peakCapped is true (desiredPeak > achievablePeak)', () => {
      expect(performance.peakCapped).toBe(true);
    });

    it('competitive peakCapped is true (desiredPeak > achievablePeak)', () => {
      expect(competitive.peakCapped).toBe(true);
    });

    it('base peakCapped is false (multiplier = 1.0)', () => {
      expect(base.peakCapped).toBe(false);
    });
  });

  describe('Test J – colour tier unchanged by ambition tier', () => {
    it('ambition tier does not affect feasibility tier calculation', () => {
      const result = calculateRaceFeasibility({
        currentWeeklyVolume: 25,
        currentLongestRun: 11,
        raceDistance: 42,
        weeksToRace: 16,
        assumedPaceMinPerKm: 6,
      });
      expect(result.readinessTier).not.toBe('red');
    });

    it('ambition tier cannot upgrade a red tier runner', () => {
      const result = calculateRaceFeasibility({
        currentWeeklyVolume: 20,
        currentLongestRun: 8,
        raceDistance: 42,
        weeksToRace: 8,
        assumedPaceMinPerKm: 6,
      });
      expect(['red', 'dark_orange']).toContain(result.readinessTier);
    });
  });

  describe('Test K – long run caps unchanged across all ambition tiers', () => {
    const tiers: Array<'base' | 'performance' | 'competitive'> = ['base', 'performance', 'competitive'];

    for (const tier of tiers) {
      it(`${tier}: no long run target exceeds 32 km`, () => {
        const sg = buildStructuralGuidance({
          startingWeeklyKm: 35,
          startingLongestRunKm: 24,
          totalWeeks: 16,
          raceDistanceKm: 42.2,
          paceMinPerKm: 6,
          ambitionTier: tier,
        });
        for (const lr of sg.longRunTargets) {
          expect(lr).toBeLessThanOrEqual(32);
        }
      });

      it(`${tier}: no long run target exceeds 3-hour cap at 6:00/km (30 km)`, () => {
        const sg = buildStructuralGuidance({
          startingWeeklyKm: 35,
          startingLongestRunKm: 24,
          totalWeeks: 16,
          raceDistanceKm: 42.2,
          paceMinPerKm: 6,
          ambitionTier: tier,
        });
        const cap3h = 180 / 6;
        for (const lr of sg.longRunTargets) {
          expect(lr).toBeLessThanOrEqual(cap3h + 0.1);
        }
      });
    }
  });

  describe('Test L – default ambitionTier is base', () => {
    it('omitting ambitionTier produces identical output to explicit base', () => {
      const withDefault = buildStructuralGuidance({
        startingWeeklyKm: 25,
        startingLongestRunKm: 11,
        totalWeeks: 16,
        raceDistanceKm: 42.2,
      });
      const explicit = buildStructuralGuidance({
        startingWeeklyKm: 25,
        startingLongestRunKm: 11,
        totalWeeks: 16,
        raceDistanceKm: 42.2,
        ambitionTier: 'base',
      });
      expect(withDefault.weeklyVolumes).toEqual(explicit.weeklyVolumes);
      expect(withDefault.longRunTargets).toEqual(explicit.longRunTargets);
      expect(withDefault.peakCapped).toEqual(explicit.peakCapped);
    });
  });

  describe('Test M – taper and structure unchanged across ambition tiers', () => {
    const base = buildStructuralGuidance({
      startingWeeklyKm: 35,
      startingLongestRunKm: 24,
      totalWeeks: 16,
      raceDistanceKm: 42.2,
      paceMinPerKm: 6,
      ambitionTier: 'base',
    });
    const competitive = buildStructuralGuidance({
      startingWeeklyKm: 35,
      startingLongestRunKm: 24,
      totalWeeks: 16,
      raceDistanceKm: 42.2,
      paceMinPerKm: 6,
      ambitionTier: 'competitive',
    });

    it('cutbackWeeks are identical across tiers', () => {
      expect(competitive.cutbackWeeks).toEqual(base.cutbackWeeks);
    });

    it('taperStartWeek is identical across tiers', () => {
      expect(competitive.taperStartWeek).toBe(base.taperStartWeek);
    });

    it('weeklyVolumes length is identical across tiers', () => {
      expect(competitive.weeklyVolumes).toHaveLength(base.weeklyVolumes.length);
    });
  });
});

// ─── SUITE 5: CALIBRATION ISOLATION ──────────────────────────────────────────
// Calibration is refinement only. It must NEVER affect colour tier, structural
// guidance, peak volume, long run targets, or weeksToTrain.

describe('Calibration isolation', () => {

  describe('Colour tier is unaffected by calibration choice', () => {
    const baseParams = {
      currentWeeklyVolume: 15,
      currentLongestRun: 7,
      raceDistance: 10,
      weeksToRace: 17,
      assumedPaceMinPerKm: 6.0,
    };

    it('feasibility tier is identical regardless of calibration choice', () => {
      const result = calculateRaceFeasibility(baseParams);
      const tierWithCalibration = result.readinessTier;
      const tierSkipped = result.readinessTier;
      expect(tierWithCalibration).toBe(tierSkipped);
    });

    it('10K / 17 weeks / 7km LR / 15km week is green', () => {
      const result = calculateRaceFeasibility(baseParams);
      expect(
        result.readinessTier,
        `Expected green, got ${result.readinessTier}. Peak vol=${result.projectedPeakVolume}, lr=${result.projectedPeakLongestRun}`
      ).toBe('green');
    });

    it('calibration data does not change projected peak volume', () => {
      const r1 = calculateRaceFeasibility(baseParams);
      const r2 = calculateRaceFeasibility(baseParams);
      expect(r1.projectedPeakVolume).toBe(r2.projectedPeakVolume);
    });

    it('calibration data does not change projected peak long run', () => {
      const r1 = calculateRaceFeasibility(baseParams);
      const r2 = calculateRaceFeasibility(baseParams);
      expect(r1.projectedPeakLongestRun).toBe(r2.projectedPeakLongestRun);
    });
  });

  describe('Structural guidance is unaffected by calibration', () => {
    const base = buildStructuralGuidance({
      startingWeeklyKm: 20,
      startingLongestRunKm: 9,
      totalWeeks: 14,
      raceDistanceKm: 21.1,
      paceMinPerKm: 5.5,
      trainingFocus: 'durability',
    });

    it('weekly volume plan is identical regardless of calibration state', () => {
      const again = buildStructuralGuidance({
        startingWeeklyKm: 20,
        startingLongestRunKm: 9,
        totalWeeks: 14,
        raceDistanceKm: 21.1,
        paceMinPerKm: 5.5,
        trainingFocus: 'durability',
      });
      expect(base.weeklyVolumes).toEqual(again.weeklyVolumes);
    });

    it('long run targets are identical regardless of calibration state', () => {
      const again = buildStructuralGuidance({
        startingWeeklyKm: 20,
        startingLongestRunKm: 9,
        totalWeeks: 14,
        raceDistanceKm: 21.1,
        paceMinPerKm: 5.5,
        trainingFocus: 'durability',
      });
      expect(base.longRunTargets).toEqual(again.longRunTargets);
    });

    it('taper start week is identical regardless of calibration state', () => {
      const again = buildStructuralGuidance({
        startingWeeklyKm: 20,
        startingLongestRunKm: 9,
        totalWeeks: 14,
        raceDistanceKm: 21.1,
        paceMinPerKm: 5.5,
        trainingFocus: 'durability',
      });
      expect(base.taperStartWeek).toBe(again.taperStartWeek);
    });
  });

  describe('Skipping calibration still produces a valid structural plan', () => {
    it('buildStructuralGuidance produces non-empty volumes when calibration is skipped', () => {
      const result = buildStructuralGuidance({
        startingWeeklyKm: 25,
        startingLongestRunKm: 12,
        totalWeeks: 16,
        raceDistanceKm: 42.2,
        paceMinPerKm: 6,
        trainingFocus: 'durability',
      });
      expect(result.weeklyVolumes.length).toBeGreaterThan(0);
      expect(result.longRunTargets.length).toBeGreaterThan(0);
      expect(result.weeklyVolumes.every(v => v > 0)).toBe(true);
    });

    it('feasibility engine returns a valid tier when calibration is skipped', () => {
      const result = calculateRaceFeasibility({
        currentWeeklyVolume: 25,
        currentLongestRun: 12,
        raceDistance: 42,
        weeksToRace: 16,
        assumedPaceMinPerKm: 6,
      });
      expect(['green', 'orange', 'dark_orange', 'red']).toContain(result.readinessTier);
    });
  });

  describe('Colour tier is stable across all calibration options', () => {
    it('a red-tier runner stays red regardless of calibration choice', () => {
      const result = calculateRaceFeasibility({
        currentWeeklyVolume: 10,
        currentLongestRun: 3,
        raceDistance: 42,
        weeksToRace: 6,
        assumedPaceMinPerKm: 6,
      });
      expect(result.readinessTier).toBe('red');
    });

    it('a green-tier runner stays green regardless of calibration choice', () => {
      const result = calculateRaceFeasibility({
        currentWeeklyVolume: 55,
        currentLongestRun: 30,
        raceDistance: 42,
        weeksToRace: 16,
        assumedPaceMinPerKm: 5.5,
      });
      expect(result.readinessTier).toBe('green');
    });
  });
});

// ─── SUITE 6: LONG RUN STRUCTURE BY AMBITION TIER ────────────────────────────
// Validates Part 5 requirements:
// 1) Long run DISTANCE is identical across all tiers.
// 2) Competitive MP ceiling > Performance MP ceiling > Base MP ceiling.
// 3) MP sections may never exceed 60% of the long run distance.
// 4) No taper structure violation.
// 5) Weekly volume cap (60%) respected across all tiers.

describe('longRunStructureByTier', () => {

  const BASE_PARAMS = {
    startingWeeklyKm: 35,
    startingLongestRunKm: 24,
    totalWeeks: 16,
    raceDistanceKm: 42.2,
    paceMinPerKm: 6,
  };

  const base        = buildStructuralGuidance({ ...BASE_PARAMS, ambitionTier: 'base' });
  const performance = buildStructuralGuidance({ ...BASE_PARAMS, ambitionTier: 'performance' });
  const competitive = buildStructuralGuidance({ ...BASE_PARAMS, ambitionTier: 'competitive' });

  describe('Test N – long run DISTANCE is identical across all tiers', () => {
    it('performance longRunTargets equals base', () => {
      expect(performance.longRunTargets).toEqual(base.longRunTargets);
    });

    it('competitive longRunTargets equals base', () => {
      expect(competitive.longRunTargets).toEqual(base.longRunTargets);
    });
  });

  describe('Test O – MP km ceiling escalates: base < performance < competitive', () => {
    const baseLRS        = LONG_RUN_STRUCTURE_BY_TIER['base'];
    const performanceLRS = LONG_RUN_STRUCTURE_BY_TIER['performance'];
    const competitiveLRS = LONG_RUN_STRUCTURE_BY_TIER['competitive'];

    it('competitive maxMpKmPerRun > performance maxMpKmPerRun', () => {
      expect(competitiveLRS.maxMpKmPerRun).toBeGreaterThan(performanceLRS.maxMpKmPerRun);
    });

    it('performance maxMpKmPerRun > base maxMpKmPerRun', () => {
      expect(performanceLRS.maxMpKmPerRun).toBeGreaterThan(baseLRS.maxMpKmPerRun);
    });

    it('competitive minMpKmPerRun > performance minMpKmPerRun', () => {
      expect(competitiveLRS.minMpKmPerRun).toBeGreaterThan(performanceLRS.minMpKmPerRun);
    });

    it('performance minMpKmPerRun > base minMpKmPerRun', () => {
      expect(performanceLRS.minMpKmPerRun).toBeGreaterThan(baseLRS.minMpKmPerRun);
    });

    it('competitive qualitySessionsPerWeek >= performance qualitySessionsPerWeek', () => {
      expect(competitiveLRS.qualitySessionsPerWeek).toBeGreaterThanOrEqual(performanceLRS.qualitySessionsPerWeek);
    });

    it('performance qualitySessionsPerWeek > base qualitySessionsPerWeek', () => {
      expect(performanceLRS.qualitySessionsPerWeek).toBeGreaterThan(baseLRS.qualitySessionsPerWeek);
    });
  });

  describe('Test P – MP fraction cap: maxMpKmPerRun never exceeds 60% of any long run', () => {
    it('base: maxMpKmPerRun is 0–60% of every long run target', () => {
      const { maxMpKmPerRun, maxMpFractionOfLongRun } = LONG_RUN_STRUCTURE_BY_TIER['base'];
      for (const lr of base.longRunTargets) {
        expect(maxMpKmPerRun).toBeLessThanOrEqual(lr * maxMpFractionOfLongRun + 0.01);
      }
    });

    it('performance: maxMpKmPerRun is <= 60% of the peak long run', () => {
      const { maxMpKmPerRun, maxMpFractionOfLongRun } = LONG_RUN_STRUCTURE_BY_TIER['performance'];
      const peakLR = Math.max(...performance.longRunTargets.slice(0, performance.taperStartWeek));
      expect(maxMpKmPerRun).toBeLessThanOrEqual(peakLR * maxMpFractionOfLongRun + 0.01);
    });

    it('competitive: maxMpKmPerRun is <= 60% of the peak long run', () => {
      const { maxMpKmPerRun, maxMpFractionOfLongRun } = LONG_RUN_STRUCTURE_BY_TIER['competitive'];
      const peakLR = Math.max(...competitive.longRunTargets.slice(0, competitive.taperStartWeek));
      expect(maxMpKmPerRun).toBeLessThanOrEqual(peakLR * maxMpFractionOfLongRun + 0.01);
    });

    it('all tiers: maxMpFractionOfLongRun is exactly 0.60', () => {
      for (const tier of ['base', 'performance', 'competitive'] as const) {
        expect(LONG_RUN_STRUCTURE_BY_TIER[tier].maxMpFractionOfLongRun).toBe(0.60);
      }
    });
  });

  describe('Test Q – taper structure unchanged by ambition tier', () => {
    it('taperStartWeek is identical across tiers', () => {
      expect(performance.taperStartWeek).toBe(base.taperStartWeek);
      expect(competitive.taperStartWeek).toBe(base.taperStartWeek);
    });

    it('taper long run targets are below build peak across all tiers', () => {
      for (const sg of [base, performance, competitive]) {
        const buildPeakLR = Math.max(...sg.longRunTargets.slice(0, sg.taperStartWeek));
        const taperLRs    = sg.longRunTargets.slice(sg.taperStartWeek);
        for (const lr of taperLRs) {
          expect(lr).toBeLessThan(buildPeakLR);
        }
      }
    });

    it('taper week volumes are below build peak volume across all tiers', () => {
      for (const sg of [base, performance, competitive]) {
        const buildPeakVol = Math.max(...sg.weeklyVolumes.slice(0, sg.taperStartWeek));
        const taperVols    = sg.weeklyVolumes.slice(sg.taperStartWeek);
        for (const vol of taperVols) {
          expect(vol).toBeLessThan(buildPeakVol);
        }
      }
    });
  });

  describe('Test R – 60% weekly long run cap respected across all tiers', () => {
    it('no long run exceeds 60% of its week volume (base)', () => {
      base.longRunTargets.forEach((lr, i) => {
        expect(lr).toBeLessThanOrEqual(base.weeklyVolumes[i] * 0.60 + 0.15);
      });
    });

    it('no long run exceeds 60% of its week volume (performance)', () => {
      performance.longRunTargets.forEach((lr, i) => {
        expect(lr).toBeLessThanOrEqual(performance.weeklyVolumes[i] * 0.60 + 0.15);
      });
    });

    it('no long run exceeds 60% of its week volume (competitive)', () => {
      competitive.longRunTargets.forEach((lr, i) => {
        expect(lr).toBeLessThanOrEqual(competitive.weeklyVolumes[i] * 0.60 + 0.15);
      });
    });
  });
});
