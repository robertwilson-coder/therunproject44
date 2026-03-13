const DEFAULT_RAMP_RATE = 0.06;
const DEFAULT_DELOAD_EVERY = 4;
const DEFAULT_DELOAD_DROP = 0.12;

function round1(x: number): number {
  return Math.round(x * 10) / 10;
}

function clamp(x: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, x));
}

export interface WeeklyProgressionParams {
  startingVolume: number;
  weeks: number;
  rampRate?: number;
  deloadEvery?: number;
  deloadDrop?: number;
  taperWeeks?: number;
  raceDistance?: number;
  ambitionMultiplier?: number;
}

export interface WeeklyVolumeEntry {
  weekIndex: number;
  actualVolume: number;
  structuralVolume: number;
  isDeload: boolean;
  isTaper: boolean;
  taperReduction: number;
}

export function isDeloadWeek(weekIndex: number, deloadEvery: number): boolean {
  return (weekIndex + 1) % deloadEvery === 0;
}

export function computeTaperWeeks(raceDistance: number, totalWeeks: number): number {
  const raw = Math.round(raceDistance / 21);
  const clamped = clamp(raw, 1, 3);
  const maxByDuration = Math.max(1, Math.floor(totalWeeks * 0.2));
  return Math.min(clamped, maxByDuration);
}

export function computeMaxVolumeReduction(raceDistance: number): number {
  return 0.15 + raceDistance / 200;
}

const TAPER_VOL_MULTS: Record<number, number[]> = {
  1: [0.65],
  2: [0.80, 0.55],
  3: [1.00, 0.80, 0.55],
};

export function generateDetailedWeeklyVolumePlan(params: WeeklyProgressionParams): WeeklyVolumeEntry[] {
  const {
    startingVolume,
    weeks,
    rampRate = DEFAULT_RAMP_RATE,
    deloadEvery = DEFAULT_DELOAD_EVERY,
    deloadDrop = DEFAULT_DELOAD_DROP,
    raceDistance = 0,
    ambitionMultiplier = 1.0,
  } = params;

  const taperWeeks = params.taperWeeks ?? (raceDistance > 0 ? computeTaperWeeks(raceDistance, weeks) : 0);
  const buildWeeks = Math.max(1, weeks - taperWeeks);

  const plan: WeeklyVolumeEntry[] = [];
  let structuralVolume = startingVolume;

  for (let week = 0; week < buildWeeks; week++) {
    const deload = isDeloadWeek(week, deloadEvery);

    if (deload) {
      plan.push({
        weekIndex: week,
        structuralVolume: structuralVolume,
        actualVolume: round1(structuralVolume * (1 - deloadDrop)),
        isDeload: true,
        isTaper: false,
        taperReduction: 0,
      });
    } else {
      structuralVolume = round1(structuralVolume * (1 + rampRate));
      plan.push({
        weekIndex: week,
        structuralVolume: structuralVolume,
        actualVolume: structuralVolume,
        isDeload: false,
        isTaper: false,
        taperReduction: 0,
      });
    }
  }

  const achievablePeakVolume = plan.length > 0
    ? Math.max(...plan.map(e => e.actualVolume))
    : structuralVolume;

  const desiredPeakVolume = round1(achievablePeakVolume * ambitionMultiplier);

  const taperVolMults = TAPER_VOL_MULTS[taperWeeks] ?? TAPER_VOL_MULTS[2];

  for (let t = 0; t < taperWeeks; t++) {
    const taperVolume = round1(desiredPeakVolume * taperVolMults[t]);

    plan.push({
      weekIndex: buildWeeks + t,
      structuralVolume: desiredPeakVolume,
      actualVolume: taperVolume,
      isDeload: false,
      isTaper: true,
      taperReduction: 1 - taperVolMults[t],
    });
  }

  return plan;
}

export function generateWeeklyVolumePlan(params: WeeklyProgressionParams): number[] {
  return generateDetailedWeeklyVolumePlan(params).map(e => e.actualVolume);
}

export function getStructuralPeak(plan: WeeklyVolumeEntry[]): number {
  const buildEntries = plan.filter(e => !e.isTaper);
  if (buildEntries.length === 0) return 0;
  return Math.max(...buildEntries.map(e => e.structuralVolume));
}

export function getStructuralVolumesForLongRunModel(plan: WeeklyVolumeEntry[]): number[] {
  return plan.map(e => e.structuralVolume);
}
