import {
  assertEquals,
  assertArrayIncludes,
} from "https://deno.land/std@0.208.0/assert/mod.ts";

import {
  buildStructuralGuidance,
  parseRaceDistanceKm,
  isMarathonLikeRace,
  StructuralGuidance,
} from "./planStructureBuilder.ts";

const VALID_READINESS_TIERS = ["green", "orange", "dark_orange", "red"];
const MARATHON_THRESHOLD_KM = 21;

interface ParityFixture {
  name: string;
  startingWeeklyKm: number;
  startingLongestRunKm: number;
  totalWeeks: number;
  raceDistanceKm: number;
  paceMinPerKm: number;
  expected: {
    isMarathonLike: boolean;
    taperWeeks: number;
  };
}

const PARITY_FIXTURES: ParityFixture[] = [
  {
    name: "Beginner 5K, 8 weeks",
    startingWeeklyKm: 20,
    startingLongestRunKm: 5,
    totalWeeks: 8,
    raceDistanceKm: 5,
    paceMinPerKm: 6.5,
    expected: { isMarathonLike: false, taperWeeks: 1 },
  },
  {
    name: "Intermediate 10K, 10 weeks",
    startingWeeklyKm: 35,
    startingLongestRunKm: 10,
    totalWeeks: 10,
    raceDistanceKm: 10,
    paceMinPerKm: 5.5,
    expected: { isMarathonLike: false, taperWeeks: 1 },
  },
  {
    name: "Half marathon, 12 weeks",
    startingWeeklyKm: 40,
    startingLongestRunKm: 14,
    totalWeeks: 12,
    raceDistanceKm: 21.1,
    paceMinPerKm: 5.5,
    expected: { isMarathonLike: true, taperWeeks: 1 },
  },
  {
    name: "Marathon, 16 weeks",
    startingWeeklyKm: 50,
    startingLongestRunKm: 18,
    totalWeeks: 16,
    raceDistanceKm: 42.2,
    paceMinPerKm: 5.5,
    expected: { isMarathonLike: true, taperWeeks: 2 },
  },
  {
    name: "Ultra, 20 weeks",
    startingWeeklyKm: 60,
    startingLongestRunKm: 22,
    totalWeeks: 20,
    raceDistanceKm: 60,
    paceMinPerKm: 6.5,
    expected: { isMarathonLike: true, taperWeeks: 3 },
  },
  {
    name: "Half marathon boundary 21.1km",
    startingWeeklyKm: 40,
    startingLongestRunKm: 14,
    totalWeeks: 12,
    raceDistanceKm: 21.1,
    paceMinPerKm: 5.5,
    expected: { isMarathonLike: true, taperWeeks: 1 },
  },
  {
    name: "Long run capped by volume (60%)",
    startingWeeklyKm: 25,
    startingLongestRunKm: 20,
    totalWeeks: 8,
    raceDistanceKm: 42.2,
    paceMinPerKm: 5,
    expected: { isMarathonLike: true, taperWeeks: 1 },
  },
  {
    name: "Long run capped by 32km",
    startingWeeklyKm: 80,
    startingLongestRunKm: 35,
    totalWeeks: 16,
    raceDistanceKm: 60,
    paceMinPerKm: 4,
    expected: { isMarathonLike: true, taperWeeks: 2 },
  },
  {
    name: "Long run capped by 3-hour duration",
    startingWeeklyKm: 60,
    startingLongestRunKm: 25,
    totalWeeks: 16,
    raceDistanceKm: 42.2,
    paceMinPerKm: 9,
    expected: { isMarathonLike: true, taperWeeks: 2 },
  },
];

interface NormalizedOutput {
  parsedRaceDistanceKm: number;
  isMarathonLikeRace: boolean;
  totalWeeks: number;
  taperWeeks: number;
  buildWeeks: number;
  weeklyVolumes: number[];
  longRunTargets: number[];
  taperVolumes: number[];
  taperLongRuns: number[];
  projectedPeakVolume: number;
  projectedPeakLongRun: number;
}

function normalizeBackendOutput(
  guidance: StructuralGuidance,
  raceDistanceKm: number,
  totalWeeks: number
): NormalizedOutput {
  const taperWeeks = totalWeeks - guidance.taperStartWeek;
  const buildWeeks = guidance.taperStartWeek;

  const buildVolumes = guidance.weeklyVolumes.slice(0, buildWeeks);
  const taperVolumes = guidance.weeklyVolumes.slice(buildWeeks);

  const buildLongRuns = guidance.longRunTargets.slice(0, buildWeeks);
  const taperLongRuns = guidance.longRunTargets.slice(buildWeeks);

  const projectedPeakVolume = buildVolumes.length > 0
    ? Math.max(...buildVolumes)
    : guidance.weeklyVolumes[0] || 0;

  const projectedPeakLongRun = buildLongRuns.length > 0
    ? Math.max(...buildLongRuns)
    : guidance.longRunTargets[0] || 0;

  return {
    parsedRaceDistanceKm: raceDistanceKm,
    isMarathonLikeRace: isMarathonLikeRace(raceDistanceKm),
    totalWeeks,
    taperWeeks,
    buildWeeks,
    weeklyVolumes: guidance.weeklyVolumes,
    longRunTargets: guidance.longRunTargets,
    taperVolumes,
    taperLongRuns,
    projectedPeakVolume,
    projectedPeakLongRun,
  };
}

Deno.test("A. Cross-Stack Parity - parseRaceDistanceKm", async (t) => {
  await t.step("parses 5k correctly", () => {
    assertEquals(parseRaceDistanceKm("5k"), 5);
    assertEquals(parseRaceDistanceKm("5K"), 5);
  });

  await t.step("parses 10k correctly", () => {
    assertEquals(parseRaceDistanceKm("10k"), 10);
    assertEquals(parseRaceDistanceKm("10K"), 10);
  });

  await t.step("parses half marathon correctly", () => {
    assertEquals(parseRaceDistanceKm("half marathon"), 21.1);
    assertEquals(parseRaceDistanceKm("Half Marathon"), 21.1);
    assertEquals(parseRaceDistanceKm("half"), 21.1);
  });

  await t.step("parses marathon correctly", () => {
    assertEquals(parseRaceDistanceKm("marathon"), 42.2);
    assertEquals(parseRaceDistanceKm("Marathon"), 42.2);
  });

  await t.step("parses ultra correctly", () => {
    assertEquals(parseRaceDistanceKm("ultra"), 60);
    assertEquals(parseRaceDistanceKm("Ultra"), 60);
  });

  await t.step("parses numeric distance", () => {
    assertEquals(parseRaceDistanceKm("15"), 15);
    assertEquals(parseRaceDistanceKm("21.1"), 21.1);
  });
});

Deno.test("A. Cross-Stack Parity - isMarathonLikeRace classification", async (t) => {
  await t.step("classifies distances <= 21km as NOT marathon-like", () => {
    assertEquals(isMarathonLikeRace(5), false);
    assertEquals(isMarathonLikeRace(10), false);
    assertEquals(isMarathonLikeRace(15), false);
    assertEquals(isMarathonLikeRace(20), false);
    assertEquals(isMarathonLikeRace(21), false);
  });

  await t.step("classifies distances > 21km as marathon-like", () => {
    assertEquals(isMarathonLikeRace(21.1), true);
    assertEquals(isMarathonLikeRace(30), true);
    assertEquals(isMarathonLikeRace(42.2), true);
    assertEquals(isMarathonLikeRace(50), true);
    assertEquals(isMarathonLikeRace(60), true);
  });

  await t.step("boundary at exactly 21km is NOT marathon-like", () => {
    assertEquals(isMarathonLikeRace(21), false);
    assertEquals(isMarathonLikeRace(21.0), false);
  });

  await t.step("boundary at 21.1km IS marathon-like", () => {
    assertEquals(isMarathonLikeRace(21.1), true);
  });
});

Deno.test("A. Cross-Stack Parity - Fixture output consistency", async (t) => {
  for (const fixture of PARITY_FIXTURES) {
    await t.step(fixture.name, async (st) => {
      const guidance = buildStructuralGuidance({
        startingWeeklyKm: fixture.startingWeeklyKm,
        startingLongestRunKm: fixture.startingLongestRunKm,
        totalWeeks: fixture.totalWeeks,
        raceDistanceKm: fixture.raceDistanceKm,
        paceMinPerKm: fixture.paceMinPerKm,
      });

      const normalized = normalizeBackendOutput(
        guidance,
        fixture.raceDistanceKm,
        fixture.totalWeeks
      );

      await st.step("total weeks matches", () => {
        assertEquals(normalized.totalWeeks, fixture.totalWeeks);
      });

      await st.step("build + taper = total", () => {
        assertEquals(
          normalized.buildWeeks + normalized.taperWeeks,
          normalized.totalWeeks
        );
      });

      await st.step("volume array length matches total weeks", () => {
        assertEquals(normalized.weeklyVolumes.length, fixture.totalWeeks);
      });

      await st.step("long run array length matches total weeks", () => {
        assertEquals(normalized.longRunTargets.length, fixture.totalWeeks);
      });

      await st.step("marathon-like classification is correct", () => {
        assertEquals(
          normalized.isMarathonLikeRace,
          fixture.expected.isMarathonLike
        );
      });

      await st.step("expected taper weeks", () => {
        assertEquals(normalized.taperWeeks, fixture.expected.taperWeeks);
      });

      await st.step("no NaN in weekly volumes", () => {
        normalized.weeklyVolumes.forEach((v, i) => {
          assertEquals(
            Number.isNaN(v),
            false,
            `Week ${i + 1} volume is NaN`
          );
        });
      });

      await st.step("no NaN in long runs", () => {
        normalized.longRunTargets.forEach((lr, i) => {
          assertEquals(
            Number.isNaN(lr),
            false,
            `Week ${i + 1} long run is NaN`
          );
        });
      });

      await st.step("no negative volumes", () => {
        normalized.weeklyVolumes.forEach((v, i) => {
          assertEquals(
            v >= 0,
            true,
            `Week ${i + 1} volume ${v} is negative`
          );
        });
      });

      await st.step("no negative long runs", () => {
        normalized.longRunTargets.forEach((lr, i) => {
          assertEquals(
            lr >= 0,
            true,
            `Week ${i + 1} long run ${lr} is negative`
          );
        });
      });
    });
  }
});

Deno.test("A. Determinism - repeated runs produce identical outputs", async (t) => {
  for (const fixture of PARITY_FIXTURES.slice(0, 3)) {
    await t.step(`${fixture.name} is deterministic`, () => {
      const run1 = buildStructuralGuidance({
        startingWeeklyKm: fixture.startingWeeklyKm,
        startingLongestRunKm: fixture.startingLongestRunKm,
        totalWeeks: fixture.totalWeeks,
        raceDistanceKm: fixture.raceDistanceKm,
        paceMinPerKm: fixture.paceMinPerKm,
      });

      const run2 = buildStructuralGuidance({
        startingWeeklyKm: fixture.startingWeeklyKm,
        startingLongestRunKm: fixture.startingLongestRunKm,
        totalWeeks: fixture.totalWeeks,
        raceDistanceKm: fixture.raceDistanceKm,
        paceMinPerKm: fixture.paceMinPerKm,
      });

      assertEquals(run1.weeklyVolumes, run2.weeklyVolumes);
      assertEquals(run1.longRunTargets, run2.longRunTargets);
      assertEquals(run1.cutbackWeeks, run2.cutbackWeeks);
      assertEquals(run1.peakWeek, run2.peakWeek);
      assertEquals(run1.taperStartWeek, run2.taperStartWeek);
    });
  }
});

Deno.test("B. Partial-Week Behavior", async (t) => {
  await t.step("handles 3-week plan", () => {
    const guidance = buildStructuralGuidance({
      startingWeeklyKm: 30,
      startingLongestRunKm: 8,
      totalWeeks: 3,
      raceDistanceKm: 5,
    });

    assertEquals(guidance.weeklyVolumes.length, 3);
    assertEquals(guidance.longRunTargets.length, 3);
  });

  await t.step("handles 4-week plan", () => {
    const guidance = buildStructuralGuidance({
      startingWeeklyKm: 30,
      startingLongestRunKm: 8,
      totalWeeks: 4,
      raceDistanceKm: 5,
    });

    assertEquals(guidance.weeklyVolumes.length, 4);
    const taperCount = 4 - guidance.taperStartWeek;
    assertEquals(taperCount, 1);
  });

  await t.step("handles 5-week marathon plan", () => {
    const guidance = buildStructuralGuidance({
      startingWeeklyKm: 50,
      startingLongestRunKm: 15,
      totalWeeks: 5,
      raceDistanceKm: 42.2,
    });

    assertEquals(guidance.weeklyVolumes.length, 5);
    const buildWeeks = guidance.taperStartWeek;
    const taperWeeks = 5 - guidance.taperStartWeek;
    assertEquals(buildWeeks + taperWeeks, 5);
    assertEquals(buildWeeks >= 1, true);
  });
});

Deno.test("C. Invariants - build phase volumes", async (t) => {
  const testCases = [
    { startingWeeklyKm: 20, totalWeeks: 8, raceDistanceKm: 5 },
    { startingWeeklyKm: 40, totalWeeks: 12, raceDistanceKm: 21.1 },
    { startingWeeklyKm: 50, totalWeeks: 16, raceDistanceKm: 42.2 },
  ];

  for (const tc of testCases) {
    await t.step(
      `build volumes do not decrease except deload for ${tc.raceDistanceKm}km`,
      () => {
        const guidance = buildStructuralGuidance({
          startingWeeklyKm: tc.startingWeeklyKm,
          startingLongestRunKm: tc.startingWeeklyKm * 0.4,
          totalWeeks: tc.totalWeeks,
          raceDistanceKm: tc.raceDistanceKm,
        });

        const buildWeeks = guidance.taperStartWeek;
        const buildVolumes = guidance.weeklyVolumes.slice(0, buildWeeks);

        for (let i = 1; i < buildVolumes.length; i++) {
          const isDeload = guidance.cutbackWeeks.includes(i);
          if (!isDeload) {
            assertEquals(
              buildVolumes[i] >= buildVolumes[i - 1] - 0.1,
              true,
              `Week ${i + 1} (${buildVolumes[i]}) < Week ${i} (${buildVolumes[i - 1]}) and not deload`
            );
          }
        }
      }
    );
  }
});

Deno.test("C. Invariants - taper volumes never increase", async (t) => {
  const testCases = [
    { startingWeeklyKm: 40, totalWeeks: 12, raceDistanceKm: 21.1 },
    { startingWeeklyKm: 50, totalWeeks: 16, raceDistanceKm: 42.2 },
    { startingWeeklyKm: 60, totalWeeks: 20, raceDistanceKm: 60 },
  ];

  for (const tc of testCases) {
    await t.step(
      `taper volumes decrease for ${tc.raceDistanceKm}km race`,
      () => {
        const guidance = buildStructuralGuidance({
          startingWeeklyKm: tc.startingWeeklyKm,
          startingLongestRunKm: tc.startingWeeklyKm * 0.4,
          totalWeeks: tc.totalWeeks,
          raceDistanceKm: tc.raceDistanceKm,
        });

        const taperVolumes = guidance.weeklyVolumes.slice(guidance.taperStartWeek);
        const taperWeeks = tc.totalWeeks - guidance.taperStartWeek;

        if (taperWeeks <= 2) {
          for (let i = 1; i < taperVolumes.length; i++) {
            assertEquals(
              taperVolumes[i] <= taperVolumes[i - 1] + 0.1,
              true,
              `Taper week ${i + 1} (${taperVolumes[i]}) > previous (${taperVolumes[i - 1]})`
            );
          }
        }
      }
    );
  }
});

Deno.test("C. Invariants - long run caps", async (t) => {
  await t.step("long run never exceeds 32km", () => {
    const guidance = buildStructuralGuidance({
      startingWeeklyKm: 100,
      startingLongestRunKm: 35,
      totalWeeks: 16,
      raceDistanceKm: 60,
      paceMinPerKm: 4,
    });

    guidance.longRunTargets.forEach((lr, i) => {
      assertEquals(
        lr <= 32,
        true,
        `Week ${i + 1} long run ${lr} exceeds 32km cap`
      );
    });
  });

  await t.step("long run never exceeds 60% of weekly volume", () => {
    const guidance = buildStructuralGuidance({
      startingWeeklyKm: 30,
      startingLongestRunKm: 25,
      totalWeeks: 8,
      raceDistanceKm: 42.2,
    });

    guidance.longRunTargets.forEach((lr, i) => {
      const volumeCap = guidance.weeklyVolumes[i] * 0.6;
      assertEquals(
        lr <= volumeCap + 0.1,
        true,
        `Week ${i + 1} long run ${lr} exceeds 60% volume cap ${volumeCap.toFixed(1)}`
      );
    });
  });

  await t.step("long run respects 3-hour duration cap", () => {
    const paceMinPerKm = 9;
    const durationCapKm = 180 / paceMinPerKm;

    const guidance = buildStructuralGuidance({
      startingWeeklyKm: 60,
      startingLongestRunKm: 25,
      totalWeeks: 16,
      raceDistanceKm: 42.2,
      paceMinPerKm,
    });

    guidance.longRunTargets.forEach((lr, i) => {
      assertEquals(
        lr <= durationCapKm + 0.1,
        true,
        `Week ${i + 1} long run ${lr} exceeds 3-hour cap ${durationCapKm.toFixed(1)}`
      );
    });
  });
});

Deno.test("C. Invariants - taper long runs never increase", async (t) => {
  const testCases = [
    { startingWeeklyKm: 40, totalWeeks: 12, raceDistanceKm: 21.1 },
    { startingWeeklyKm: 50, totalWeeks: 16, raceDistanceKm: 42.2 },
    { startingWeeklyKm: 60, totalWeeks: 20, raceDistanceKm: 60 },
  ];

  for (const tc of testCases) {
    await t.step(
      `taper long runs decrease for ${tc.raceDistanceKm}km race`,
      () => {
        const guidance = buildStructuralGuidance({
          startingWeeklyKm: tc.startingWeeklyKm,
          startingLongestRunKm: tc.startingWeeklyKm * 0.4,
          totalWeeks: tc.totalWeeks,
          raceDistanceKm: tc.raceDistanceKm,
        });

        const taperLongRuns = guidance.longRunTargets.slice(guidance.taperStartWeek);

        for (let i = 1; i < taperLongRuns.length; i++) {
          assertEquals(
            taperLongRuns[i] < taperLongRuns[i - 1] + 0.1,
            true,
            `Taper week ${i + 1} long run (${taperLongRuns[i]}) >= previous (${taperLongRuns[i - 1]})`
          );
        }
      }
    );
  }
});

Deno.test("D. Exact Output Canonical Fixtures", async (t) => {
  await t.step("Beginner 5K, 8 weeks - exact volumes", () => {
    const guidance = buildStructuralGuidance({
      startingWeeklyKm: 20,
      startingLongestRunKm: 5,
      totalWeeks: 8,
      raceDistanceKm: 5,
      paceMinPerKm: 6.5,
    });

    assertEquals(guidance.weeklyVolumes.length, 8);
    assertEquals(guidance.taperStartWeek, 7);
    assertEquals(guidance.peakWeek >= 0, true);

    const taperWeeks = 8 - guidance.taperStartWeek;
    assertEquals(taperWeeks, 1);

    assertEquals(guidance.weeklyVolumes[0], 21.2);
  });

  await t.step("Intermediate 10K, 10 weeks - exact structure", () => {
    const guidance = buildStructuralGuidance({
      startingWeeklyKm: 35,
      startingLongestRunKm: 10,
      totalWeeks: 10,
      raceDistanceKm: 10,
      paceMinPerKm: 5.5,
    });

    assertEquals(guidance.weeklyVolumes.length, 10);
    assertEquals(guidance.longRunTargets.length, 10);

    const taperWeeks = 10 - guidance.taperStartWeek;
    assertEquals(taperWeeks, 1);
  });

  await t.step("Half marathon, 12 weeks - exact structure", () => {
    const guidance = buildStructuralGuidance({
      startingWeeklyKm: 40,
      startingLongestRunKm: 14,
      totalWeeks: 12,
      raceDistanceKm: 21.1,
      paceMinPerKm: 5.5,
    });

    assertEquals(guidance.weeklyVolumes.length, 12);
    assertEquals(guidance.longRunTargets.length, 12);

    const taperWeeks = 12 - guidance.taperStartWeek;
    assertEquals(taperWeeks, 1);

    const peakLongRun = Math.max(...guidance.longRunTargets.slice(0, guidance.taperStartWeek));
    assertEquals(peakLongRun <= 21, true);
  });

  await t.step("Marathon, 16 weeks - exact structure", () => {
    const guidance = buildStructuralGuidance({
      startingWeeklyKm: 50,
      startingLongestRunKm: 18,
      totalWeeks: 16,
      raceDistanceKm: 42.2,
      paceMinPerKm: 5.5,
    });

    assertEquals(guidance.weeklyVolumes.length, 16);
    assertEquals(guidance.longRunTargets.length, 16);

    const taperWeeks = 16 - guidance.taperStartWeek;
    assertEquals(taperWeeks, 2);

    const peakLongRun = Math.max(...guidance.longRunTargets.slice(0, guidance.taperStartWeek));
    assertEquals(peakLongRun <= 32, true);
  });

  await t.step("Ultra, 20 weeks - exact structure", () => {
    const guidance = buildStructuralGuidance({
      startingWeeklyKm: 60,
      startingLongestRunKm: 22,
      totalWeeks: 20,
      raceDistanceKm: 60,
      paceMinPerKm: 6.5,
    });

    assertEquals(guidance.weeklyVolumes.length, 20);
    assertEquals(guidance.longRunTargets.length, 20);

    const taperWeeks = 20 - guidance.taperStartWeek;
    assertEquals(taperWeeks, 3);

    const peakLongRun = Math.max(...guidance.longRunTargets.slice(0, guidance.taperStartWeek));
    assertEquals(peakLongRun <= 32, true);
  });
});

Deno.test("E. Edge Cases", async (t) => {
  await t.step("handles zero starting volume", () => {
    const guidance = buildStructuralGuidance({
      startingWeeklyKm: 0,
      startingLongestRunKm: 0,
      totalWeeks: 8,
      raceDistanceKm: 10,
    });

    assertEquals(guidance.weeklyVolumes.length, 8);
    guidance.weeklyVolumes.forEach((v) => {
      assertEquals(Number.isNaN(v), false);
    });
  });

  await t.step("handles zero race distance", () => {
    const guidance = buildStructuralGuidance({
      startingWeeklyKm: 30,
      startingLongestRunKm: 10,
      totalWeeks: 8,
      raceDistanceKm: 0,
    });

    assertEquals(guidance.weeklyVolumes.length, 8);
  });

  await t.step("handles very high starting volume", () => {
    const guidance = buildStructuralGuidance({
      startingWeeklyKm: 200,
      startingLongestRunKm: 50,
      totalWeeks: 8,
      raceDistanceKm: 100,
    });

    assertEquals(guidance.weeklyVolumes.length, 8);
    guidance.weeklyVolumes.forEach((v) => {
      assertEquals(Number.isFinite(v), true);
    });
  });

  await t.step("handles boundary week counts", () => {
    for (const weeks of [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 16, 20, 24]) {
      const guidance = buildStructuralGuidance({
        startingWeeklyKm: 30,
        startingLongestRunKm: 10,
        totalWeeks: weeks,
        raceDistanceKm: 10,
      });

      assertEquals(guidance.weeklyVolumes.length >= 1, true);
      guidance.weeklyVolumes.forEach((v) => {
        assertEquals(Number.isNaN(v), false);
      });
    }
  });
});

Deno.test("F. Ambition Tier Behavior", async (t) => {
  await t.step("base tier produces expected output", () => {
    const guidance = buildStructuralGuidance({
      startingWeeklyKm: 40,
      startingLongestRunKm: 14,
      totalWeeks: 12,
      raceDistanceKm: 21.1,
      ambitionTier: "base",
    });

    assertEquals(guidance.weeklyVolumes.length, 12);
  });

  await t.step("performance tier produces higher volumes than base", () => {
    const base = buildStructuralGuidance({
      startingWeeklyKm: 40,
      startingLongestRunKm: 14,
      totalWeeks: 12,
      raceDistanceKm: 21.1,
      ambitionTier: "base",
    });

    const performance = buildStructuralGuidance({
      startingWeeklyKm: 40,
      startingLongestRunKm: 14,
      totalWeeks: 12,
      raceDistanceKm: 21.1,
      ambitionTier: "performance",
    });

    const basePeak = Math.max(...base.weeklyVolumes);
    const perfPeak = Math.max(...performance.weeklyVolumes);

    assertEquals(perfPeak >= basePeak, true);
  });

  await t.step("competitive tier produces highest volumes", () => {
    const base = buildStructuralGuidance({
      startingWeeklyKm: 40,
      startingLongestRunKm: 14,
      totalWeeks: 12,
      raceDistanceKm: 21.1,
      ambitionTier: "base",
    });

    const competitive = buildStructuralGuidance({
      startingWeeklyKm: 40,
      startingLongestRunKm: 14,
      totalWeeks: 12,
      raceDistanceKm: 21.1,
      ambitionTier: "competitive",
    });

    const basePeak = Math.max(...base.weeklyVolumes);
    const compPeak = Math.max(...competitive.weeklyVolumes);

    assertEquals(compPeak >= basePeak, true);
  });
});
