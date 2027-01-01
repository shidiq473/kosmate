import { beforeEach, describe, expect, it, vi } from "vitest";
import { revalidatePath } from "next/cache";

class RedirectSignal extends Error {
  constructor(public readonly url: string) {
    super(`NEXT_REDIRECT:${url}`);
  }
}

const HH_A = "11111111-1111-4111-8111-111111111111";
const HH_B = "22222222-2222-4222-8222-222222222222";
const HH_FOREIGN = "33333333-3333-4333-8333-333333333333";

type MockDbError = {
  code?: string;
  message: string;
  details?: string | null;
};

const mockState = {
  user: {
    id: "user-ani",
    email: "ani@example.com",
    email_confirmed_at: "2026-12-01T00:00:00Z",
  } as { id: string; email: string; email_confirmed_at: string | null } | null,
  profileRow: { id: "user-ani", full_name: "Anisa Putri" } as Record<string, unknown> | null,
  privacyRow: { active_household_id: HH_A } as { active_household_id: string | null } | null,
  membershipRows: [] as Array<Record<string, unknown>>,
  householdsById: {} as Record<string, Record<string, unknown>>,
  privacySelectError: null as MockDbError | null,
  privacyUpdateError: null as MockDbError | null,
  privacyInsertError: null as MockDbError | null,
  membershipSelectError: null as MockDbError | null,
  throwOnMembershipSelect: false,
  lastInsert: null as Record<string, unknown> | null,
  lastUpdate: null as Record<string, unknown> | null,
  updateCalls: [] as Array<Record<string, unknown>>,
  insertCalls: [] as Array<Record<string, unknown>>,
  hideHouseholdFromList: null as string | null,
  fromCallCount: 0,
};

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new RedirectSignal(url);
  }),
}));

function buildMockClient() {
  return {
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: mockState.user },
        error: null,
      })),
    },
    from: (table: string) => {
      mockState.fromCallCount += 1;
      if (table === "profiles") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: mockState.profileRow, error: null }),
            }),
          }),
        };
      }
      if (table === "profile_sensitive_details") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: mockState.privacySelectError ? null : mockState.privacyRow,
                error: mockState.privacySelectError,
              }),
            }),
          }),
          update: (payload: Record<string, unknown>) => {
            mockState.lastUpdate = payload;
            mockState.updateCalls.push({ ...payload });
            const filters: Record<string, unknown> = {};
            const chain = {
              eq: (col: string, val: unknown) => {
                filters[col] = val;
                return chain;
              },
              select: async () => {
                if (mockState.privacyUpdateError) {
                  return { data: null, error: mockState.privacyUpdateError };
                }
                if (!mockState.privacyRow) {
                  return { data: [], error: null };
                }
                if ("active_household_id" in payload) {
                  mockState.privacyRow = {
                    active_household_id:
                      typeof payload.active_household_id === "string"
                        ? payload.active_household_id
                        : null,
                  };
                }
                return { data: [{ user_id: "user-ani" }], error: null };
              },
              then: (resolve: (v: unknown) => void) => {
                if (
                  !mockState.privacyUpdateError &&
                  mockState.privacyRow &&
                  (!("active_household_id" in filters) ||
                    mockState.privacyRow.active_household_id === filters.active_household_id) &&
                  "active_household_id" in payload
                ) {
                  mockState.privacyRow = {
                    active_household_id:
                      typeof payload.active_household_id === "string"
                        ? payload.active_household_id
                        : null,
                  };
                }
                resolve({ error: mockState.privacyUpdateError });
              },
            };
            return chain;
          },
          insert: async (payload: Record<string, unknown>) => {
            mockState.lastInsert = payload;
            mockState.insertCalls.push({ ...payload });
            if (mockState.privacyInsertError) {
              return { error: mockState.privacyInsertError };
            }
            if (mockState.privacyRow) {
              return {
                error: {
                  code: "23505",
                  message:
                    'duplicate key value violates unique constraint "profile_sensitive_details_pkey"',
                  details: "Key (user_id)=(user-ani) already exists.",
                },
              };
            }
            mockState.privacyRow = {
              active_household_id:
                typeof payload.active_household_id === "string"
                  ? payload.active_household_id
                  : null,
            };
            return { error: null };
          },
        };
      }
      if (table === "household_members") {
        return {
          select: () => {
            const filters: Record<string, unknown> = {};
            const chain = {
              eq: (col: string, val: unknown) => {
                filters[col] = val;
                return chain;
              },
              order: async () => {
                if (mockState.membershipSelectError) {
                  return { data: null, error: mockState.membershipSelectError };
                }
                return {
                  data: mockState.membershipRows.filter((row) => {
                    if (filters.user_id && row.user_id !== filters.user_id) return false;
                    if (filters.status && row.status !== filters.status) return false;
                    if (
                      mockState.hideHouseholdFromList &&
                      row.household_id === mockState.hideHouseholdFromList
                    ) {
                      return false;
                    }
                    return true;
                  }),
                  error: null,
                };
              },
              maybeSingle: async () => {
                if (mockState.throwOnMembershipSelect) {
                  throw new Error("UNEXPECTED_DRIVER_CRASH");
                }
                if (mockState.membershipSelectError) {
                  return { data: null, error: mockState.membershipSelectError };
                }
                const found =
                  mockState.membershipRows.find(
                    (row) =>
                      (!filters.household_id || row.household_id === filters.household_id) &&
                      (!filters.user_id || row.user_id === filters.user_id) &&
                      (!filters.status || row.status === filters.status)
                  ) ?? null;
                return { data: found, error: null };
              },
            };
            return chain;
          },
        };
      }
      if (table === "households") {
        return {
          select: () => {
            let targetId = "";
            const chain = {
              eq: (_col: string, val: string) => {
                targetId = val;
                return chain;
              },
              maybeSingle: async () => ({
                data: mockState.householdsById[targetId] ?? null,
                error: null,
              }),
            };
            return chain;
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };
}

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: vi.fn(async () => buildMockClient()),
}));

import { switchHouseholdAction } from "@/features/households/actions";
import {
  buildHouseholdSwitchTargetPath,
  sanitizeHouseholdSubpath,
} from "@/features/households/constants";
import {
  HouseholdLoadError,
  mapOnboardingQueryError,
  mapOnboardingQueryErrorAlert,
} from "@/features/households/errors";
import {
  getVerifiedHouseholdContext,
  getVerifiedHouseholdShellData,
  listUserActiveHouseholds,
  resolveAuthenticatedEntryDestination,
  resolvePreferredHouseholdId,
} from "@/features/households/queries";
import {
  executeSwitchHouseholdForUser,
  healStaleActiveHouseholdPreference,
  isProfileSensitiveDetailsUserPkConflict,
} from "@/features/households/service";
import type { KosMateSupabaseClient } from "@/lib/supabase/rpc";

function makeFormData(entries: Record<string, string>): FormData {
  const fd = new FormData();
  Object.entries(entries).forEach(([k, v]) => fd.set(k, v));
  return fd;
}

/**
 * Harness dua client independen yang berbagi row `profile_sensitive_details`
 * yang awalnya `null` dan disinkronkan lewat barrier tepat setelah kedua UPDATE
 * awal mengembalikan 0 baris (memaksa race INSERT & recovery 23505 deterministik).
 */
function buildBarrierRaceHarness(options?: {
  insertErrorOnSecond?: MockDbError | null;
  recoveryUpdateError?: MockDbError | null;
}) {
  let sharedRow: { user_id: string; active_household_id: string | null } | null = null;
  let waitingAtBarrier = 0;
  let releaseBarrier!: () => void;
  const barrier = new Promise<void>((resolve) => {
    releaseBarrier = resolve;
  });
  let insertAttempt = 0;
  const clientLogs: Array<{ client: string; op: string; payload: Record<string, unknown> }> = [];

  function createRaceClient(label: string): KosMateSupabaseClient {
    return {
      from: (table: string) => {
        if (table === "household_members") {
          return {
            select: () => {
              const filters: Record<string, unknown> = {};
              const chain = {
                eq: (col: string, val: unknown) => {
                  filters[col] = val;
                  return chain;
                },
                maybeSingle: async () => {
                  const found =
                    mockState.membershipRows.find(
                      (row) =>
                        (!filters.household_id || row.household_id === filters.household_id) &&
                        (!filters.user_id || row.user_id === filters.user_id) &&
                        (!filters.status || row.status === filters.status)
                    ) ?? null;
                  return { data: found, error: null };
                },
              };
              return chain;
            },
          };
        }
        if (table === "households") {
          return {
            select: () => {
              let targetId = "";
              const chain = {
                eq: (_col: string, val: string) => {
                  targetId = val;
                  return chain;
                },
                maybeSingle: async () => ({
                  data: mockState.householdsById[targetId] ?? null,
                  error: null,
                }),
              };
              return chain;
            },
          };
        }
        if (table === "profile_sensitive_details") {
          return {
            update: (payload: Record<string, unknown>) => {
              const filters: Record<string, unknown> = {};
              const chain = {
                eq: (col: string, val: unknown) => {
                  filters[col] = val;
                  return chain;
                },
                select: async () => {
                  clientLogs.push({ client: label, op: "update", payload: { ...payload } });
                  if (!sharedRow) {
                    waitingAtBarrier += 1;
                    if (waitingAtBarrier >= 2) {
                      releaseBarrier();
                    }
                    await barrier;
                    return { data: [], error: null };
                  }
                  if (options?.recoveryUpdateError) {
                    return { data: null, error: options.recoveryUpdateError };
                  }
                  sharedRow = {
                    user_id: sharedRow.user_id,
                    active_household_id:
                      typeof payload.active_household_id === "string"
                        ? payload.active_household_id
                        : null,
                  };
                  return { data: [{ user_id: sharedRow.user_id }], error: null };
                },
                then: (resolve: (v: unknown) => void) => {
                  clientLogs.push({ client: label, op: "heal", payload: { ...payload } });
                  if (
                    sharedRow &&
                    sharedRow.active_household_id === filters.active_household_id
                  ) {
                    sharedRow = {
                      user_id: sharedRow.user_id,
                      active_household_id:
                        typeof payload.active_household_id === "string"
                          ? payload.active_household_id
                          : null,
                    };
                  }
                  resolve({ error: null });
                },
              };
              return chain;
            },
            insert: async (payload: Record<string, unknown>) => {
              insertAttempt += 1;
              clientLogs.push({ client: label, op: "insert", payload: { ...payload } });
              if (!sharedRow && insertAttempt === 1) {
                sharedRow = {
                  user_id: String(payload.user_id),
                  active_household_id:
                    typeof payload.active_household_id === "string"
                      ? payload.active_household_id
                      : null,
                };
                return { error: null };
              }
              if (options?.insertErrorOnSecond) {
                return { error: options.insertErrorOnSecond };
              }
              return {
                error: {
                  code: "23505",
                  message:
                    'duplicate key value violates unique constraint "profile_sensitive_details_pkey"',
                  details: `Key (user_id)=(${String(payload.user_id)}) already exists.`,
                },
              };
            },
          };
        }
        throw new Error(`Unexpected table in race harness: ${table}`);
      },
    } as unknown as KosMateSupabaseClient;
  }

  return {
    createRaceClient,
    getSharedRow: () => sharedRow,
    getLogs: () => clientLogs,
  };
}

beforeEach(() => {
  mockState.user = {
    id: "user-ani",
    email: "ani@example.com",
    email_confirmed_at: "2026-12-01T00:00:00Z",
  };
  mockState.profileRow = { id: "user-ani", full_name: "Anisa Putri" };
  mockState.privacyRow = { active_household_id: HH_A };
  mockState.privacySelectError = null;
  mockState.privacyUpdateError = null;
  mockState.privacyInsertError = null;
  mockState.membershipSelectError = null;
  mockState.throwOnMembershipSelect = false;
  mockState.lastInsert = null;
  mockState.lastUpdate = null;
  mockState.updateCalls = [];
  mockState.insertCalls = [];
  mockState.hideHouseholdFromList = null;
  mockState.fromCallCount = 0;

  mockState.householdsById = {
    [HH_A]: {
      id: HH_A,
      name: "Kos Alpha",
      description: "Alpha",
      address: "Jl. Alpha",
      timezone: "Asia/Jakarta",
      created_at: "2026-12-01T00:00:00Z",
    },
    [HH_B]: {
      id: HH_B,
      name: "Kos Beta",
      description: "Beta",
      address: "Jl. Beta",
      timezone: "Asia/Makassar",
      created_at: "2026-12-10T00:00:00Z",
    },
  };

  mockState.membershipRows = [
    {
      household_id: HH_A,
      user_id: "user-ani",
      role: "admin",
      status: "active",
      joined_at: "2026-12-01T00:00:00Z",
      households: mockState.householdsById[HH_A],
    },
    {
      household_id: HH_B,
      user_id: "user-ani",
      role: "member",
      status: "active",
      joined_at: "2026-12-10T00:00:00Z",
      households: mockState.householdsById[HH_B],
    },
    {
      household_id: HH_FOREIGN,
      user_id: "user-ani",
      role: "member",
      status: "inactive",
      joined_at: "2026-11-01T00:00:00Z",
      households: { id: HH_FOREIGN, name: "Kos Mantan", timezone: "Asia/Jakarta" },
    },
  ];
});

describe("Phase 2E — multi-household helpers & discovery", () => {
  it("menyanitasi subpath switching agar hanya mengizinkan root atau /members", () => {
    expect(sanitizeHouseholdSubpath("")).toBe("");
    expect(sanitizeHouseholdSubpath("/h/abc")).toBe("");
    expect(sanitizeHouseholdSubpath("/h/abc/members")).toBe("/members");
    expect(sanitizeHouseholdSubpath("/h/abc/members?tab=1")).toBe("/members");
    expect(sanitizeHouseholdSubpath("/members")).toBe("/members");
    expect(sanitizeHouseholdSubpath("//evil.com/members")).toBe("");
    expect(buildHouseholdSwitchTargetPath(HH_B, `/h/${HH_A}/members`)).toBe(
      `/h/${HH_B}/members`
    );
    expect(buildHouseholdSwitchTargetPath(HH_B, "/unknown")).toBe(`/h/${HH_B}`);
  });

  it("listUserActiveHouseholds hanya mengembalikan membership aktif beserta role database", async () => {
    const active = await listUserActiveHouseholds(
      buildMockClient() as unknown as KosMateSupabaseClient,
      "user-ani"
    );
    expect(active).toHaveLength(2);
    expect(active.map((h) => [h.householdId, h.role])).toEqual([
      [HH_A, "admin"],
      [HH_B, "member"],
    ]);

    expect(resolvePreferredHouseholdId([], HH_A)).toBeNull();
    expect(resolvePreferredHouseholdId(active, HH_FOREIGN)).toBe(HH_A);
    expect(resolvePreferredHouseholdId(active, HH_B)).toBe(HH_B);
  });
});

describe("Phase 2E — read-only entry resolution & separated healing (AUD-2E-03)", () => {
  it("resolveAuthenticatedEntryDestination bersifat murni read-only tanpa mutasi profile_sensitive_details", async () => {
    mockState.privacyRow = { active_household_id: HH_FOREIGN };
    const dest = await resolveAuthenticatedEntryDestination();
    expect(dest).toBe(`/h/${HH_A}`);
    expect(mockState.lastUpdate).toBeNull();
    expect(mockState.updateCalls).toHaveLength(0);

    mockState.membershipRows = [];
    mockState.privacyRow = { active_household_id: HH_A };
    const emptyDest = await resolveAuthenticatedEntryDestination();
    expect(emptyDest).toBe("/onboarding");
    expect(mockState.lastUpdate).toBeNull();
    expect(mockState.updateCalls).toHaveLength(0);
  });

  it("healStaleActiveHouseholdPreference terpisah dan hanya menyentuh baris yang cocok staleHouseholdId", async () => {
    mockState.privacyRow = { active_household_id: HH_FOREIGN };
    await healStaleActiveHouseholdPreference(
      buildMockClient() as unknown as KosMateSupabaseClient,
      "user-ani",
      HH_FOREIGN,
      null
    );
    expect(mockState.lastUpdate).toEqual({ active_household_id: null });
    expect(mockState.privacyRow.active_household_id).toBeNull();

    // Tidak menimpa preferensi valid lain jika staleHouseholdId berbeda
    mockState.privacyRow = { active_household_id: HH_B };
    await healStaleActiveHouseholdPreference(
      buildMockClient() as unknown as KosMateSupabaseClient,
      "user-ani",
      HH_FOREIGN,
      null
    );
    expect(mockState.privacyRow.active_household_id).toBe(HH_B);
  });
});

describe("Phase 2E — switching error classification & layout revalidation (AUD-2E-02, AUD-2E-04)", () => {
  it("memetakan keempat kode error onboarding secara berbeda tanpa membocorkan detail DB", () => {
    const denied = mapOnboardingQueryErrorAlert("household_access_denied");
    const invalid = mapOnboardingQueryErrorAlert("household_switch_invalid_input");
    const failed = mapOnboardingQueryErrorAlert("household_switch_failed");
    const unexpected = mapOnboardingQueryErrorAlert("household_switch_unexpected");

    expect(denied?.variant).toBe("warning");
    expect(invalid?.variant).toBe("warning");
    expect(failed?.variant).toBe("danger");
    expect(unexpected?.variant).toBe("danger");
    expect(
      new Set([denied?.title, invalid?.title, failed?.title, unexpected?.title]).size
    ).toBe(4);
    expect(mapOnboardingQueryError("household_switch_failed")).toBe(failed?.message);
    expect(mapOnboardingQueryErrorAlert("unknown_code")).toBeNull();
    expect(failed?.message).not.toMatch(/SQL|postgres|23505|57014/i);
  });

  it("switchHouseholdAction memisahkan guest, input invalid, membership ditolak, error DB, dan error tak terduga", async () => {
    // Guest
    mockState.user = null;
    await expect(
      switchHouseholdAction(makeFormData({ targetHouseholdId: HH_A }))
    ).rejects.toThrow("NEXT_REDIRECT:/login?next=%2Fonboarding&reason=session_expired");

    // Authenticated again
    mockState.user = {
      id: "user-ani",
      email: "ani@example.com",
      email_confirmed_at: "2026-12-01T00:00:00Z",
    };

    // Invalid input
    await expect(
      switchHouseholdAction(makeFormData({ targetHouseholdId: "bukan-uuid" }))
    ).rejects.toThrow("NEXT_REDIRECT:/onboarding?error=household_switch_invalid_input");
    await expect(
      switchHouseholdAction(makeFormData({ targetHouseholdId: "" }))
    ).rejects.toThrow("NEXT_REDIRECT:/onboarding?error=household_switch_invalid_input");

    // Inactive / foreign membership heals stale preference & redirects to access_denied
    mockState.privacyRow = { active_household_id: HH_FOREIGN };
    await expect(
      switchHouseholdAction(makeFormData({ targetHouseholdId: HH_FOREIGN }))
    ).rejects.toThrow("NEXT_REDIRECT:/onboarding?error=household_access_denied");
    expect(mockState.privacyRow.active_household_id).toBeNull();

    // Transient DB error on membership SELECT preserves valid preference & redirects to switch_failed
    mockState.privacyRow = { active_household_id: HH_A };
    mockState.membershipSelectError = { code: "57014", message: "statement timeout" };
    await expect(
      switchHouseholdAction(makeFormData({ targetHouseholdId: HH_B }))
    ).rejects.toThrow("NEXT_REDIRECT:/onboarding?error=household_switch_failed");
    expect(mockState.privacyRow.active_household_id).toBe(HH_A);

    // Transient DB error on preference UPDATE redirects to switch_failed
    mockState.membershipSelectError = null;
    mockState.privacyUpdateError = { code: "08006", message: "connection failure" };
    await expect(
      switchHouseholdAction(makeFormData({ targetHouseholdId: HH_B }))
    ).rejects.toThrow("NEXT_REDIRECT:/onboarding?error=household_switch_failed");

    // Unexpected thrown exception redirects to switch_unexpected
    mockState.privacyUpdateError = null;
    mockState.throwOnMembershipSelect = true;
    await expect(
      switchHouseholdAction(makeFormData({ targetHouseholdId: HH_B }))
    ).rejects.toThrow("NEXT_REDIRECT:/onboarding?error=household_switch_unexpected");
  });

  it("switchHouseholdAction menyinkronkan preferensi, merevalidasi layout, dan menjaga isolasi dua tab", async () => {
    await expect(
      switchHouseholdAction(
        makeFormData({
          targetHouseholdId: HH_B,
          subpath: `/h/${HH_A}/members`,
        })
      )
    ).rejects.toThrow(`NEXT_REDIRECT:/h/${HH_B}/members`);

    expect(mockState.lastUpdate).toEqual({ active_household_id: HH_B });
    expect(revalidatePath).toHaveBeenCalledWith(`/h/${HH_B}`, "layout");
    expect(revalidatePath).toHaveBeenCalledWith("/onboarding");
    expect(revalidatePath).toHaveBeenCalledWith("/dashboard");

    const tabA = await getVerifiedHouseholdContext(HH_A);
    expect(tabA.household.name).toBe("Kos Alpha");
    expect(tabA.membership.role).toBe("admin");

    const tabB = await getVerifiedHouseholdContext(HH_B);
    expect(tabB.household.name).toBe("Kos Beta");
    expect(tabB.membership.role).toBe("member");
  });
});

describe("Phase 2E — fallback INSERT race condition & 23505 recovery (AUD-2E-01, NV-2E-01)", () => {
  it("isProfileSensitiveDetailsUserPkConflict hanya menerima 23505 khusus PK user_id", () => {
    expect(
      isProfileSensitiveDetailsUserPkConflict({
        code: "23505",
        message:
          'duplicate key value violates unique constraint "profile_sensitive_details_pkey"',
        details: "Key (user_id)=(u1) already exists.",
      })
    ).toBe(true);
    expect(
      isProfileSensitiveDetailsUserPkConflict({
        code: "23505",
        message: 'duplicate key value violates unique constraint "unrelated_idx"',
        details: "Key (email)=(a@b.com) already exists.",
      })
    ).toBe(false);
    expect(
      isProfileSensitiveDetailsUserPkConflict({
        code: "57014",
        message: "profile_sensitive_details_pkey timeout",
      })
    ).toBe(false);
    expect(isProfileSensitiveDetailsUserPkConflict(null)).toBe(false);
  });

  it("dua request paralel dengan household SAMA berhasil pulih dari 23505 via UPDATE active_household_id saja", async () => {
    const harness = buildBarrierRaceHarness();
    const c1 = harness.createRaceClient("tab-1");
    const c2 = harness.createRaceClient("tab-2");

    const [r1, r2] = await Promise.all([
      executeSwitchHouseholdForUser(c1, "user-ani", {
        targetHouseholdId: HH_A,
        subpath: "",
      }),
      executeSwitchHouseholdForUser(c2, "user-ani", {
        targetHouseholdId: HH_A,
        subpath: "/members",
      }),
    ]);

    expect(r1).toEqual({ ok: true, householdId: HH_A, destinationPath: `/h/${HH_A}` });
    expect(r2).toEqual({
      ok: true,
      householdId: HH_A,
      destinationPath: `/h/${HH_A}/members`,
    });
    expect(harness.getSharedRow()?.active_household_id).toBe(HH_A);

    const updatePayloads = harness
      .getLogs()
      .filter((entry) => entry.op === "update")
      .map((entry) => Object.keys(entry.payload));
    expect(updatePayloads.length).toBe(3); // 2 UPDATE awal + 1 UPDATE recovery
    expect(updatePayloads.every((keys) => keys.length === 1 && keys[0] === "active_household_id")).toBe(true);
  });

  it("dua request paralel dengan household BERBEDA tetap konsisten tanpa kegagalan palsu", async () => {
    const harness = buildBarrierRaceHarness();
    const c1 = harness.createRaceClient("tab-1");
    const c2 = harness.createRaceClient("tab-2");

    const [r1, r2] = await Promise.all([
      executeSwitchHouseholdForUser(c1, "user-ani", {
        targetHouseholdId: HH_A,
        subpath: "",
      }),
      executeSwitchHouseholdForUser(c2, "user-ani", {
        targetHouseholdId: HH_B,
        subpath: "",
      }),
    ]);

    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect([HH_A, HH_B]).toContain(harness.getSharedRow()?.active_household_id);
  });

  it("menolak foreign household, error non-23505, dan 23505 pada constraint lain tanpa recovery keliru", async () => {
    const harness = buildBarrierRaceHarness();
    const denied = await executeSwitchHouseholdForUser(
      harness.createRaceClient("tab-foreign"),
      "user-ani",
      { targetHouseholdId: HH_FOREIGN, subpath: "" }
    );
    expect(denied).toEqual({ ok: false, reason: "access_denied" });

    // Non-23505 error on INSERT
    mockState.privacyRow = null;
    mockState.privacyInsertError = {
      code: "57014",
      message: "canceling statement due to statement timeout",
    };
    const timeoutRes = await executeSwitchHouseholdForUser(
      buildMockClient() as unknown as KosMateSupabaseClient,
      "user-ani",
      { targetHouseholdId: HH_A, subpath: "" }
    );
    expect(timeoutRes.ok).toBe(false);
    if (!timeoutRes.ok) {
      expect(timeoutRes.reason).toBe("database_error");
      expect(timeoutRes.message).not.toMatch(/57014|statement timeout/i);
    }

    // 23505 on unrelated constraint must NOT trigger recovery UPDATE
    mockState.updateCalls = [];
    mockState.privacyRow = null;
    mockState.privacyInsertError = {
      code: "23505",
      message: 'duplicate key value violates unique constraint "unrelated_unique_idx"',
      details: "Key (code)=(XYZ) already exists.",
    };
    const unrelatedRes = await executeSwitchHouseholdForUser(
      buildMockClient() as unknown as KosMateSupabaseClient,
      "user-ani",
      { targetHouseholdId: HH_A, subpath: "" }
    );
    expect(unrelatedRes.ok).toBe(false);
    if (!unrelatedRes.ok) {
      expect(unrelatedRes.reason).toBe("database_error");
    }
    expect(mockState.updateCalls).toHaveLength(1); // hanya UPDATE awal, tanpa UPDATE recovery

    // Mid-flight deactivation on recovery UPDATE returns access_denied
    const deactivatedHarness = buildBarrierRaceHarness({
      recoveryUpdateError: {
        code: "P0001",
        message: "FORBIDDEN_ACTIVE_HOUSEHOLD",
      },
    });
    const [d1, d2] = await Promise.all([
      executeSwitchHouseholdForUser(
        deactivatedHarness.createRaceClient("tab-1"),
        "user-ani",
        { targetHouseholdId: HH_A, subpath: "" }
      ),
      executeSwitchHouseholdForUser(
        deactivatedHarness.createRaceClient("tab-2"),
        "user-ani",
        { targetHouseholdId: HH_B, subpath: "" }
      ),
    ]);
    expect(d1.ok).toBe(true);
    expect(d2).toEqual({ ok: false, reason: "access_denied" });
  });
});

describe("Phase 2E — getVerifiedHouseholdShellData boundary coverage (NV-2E-03)", () => {
  it("mengembalikan shell context aktif terverifikasi dan tidak memakai active_household_id sebagai otorisasi", async () => {
    mockState.privacyRow = { active_household_id: HH_B };
    const shell = await getVerifiedHouseholdShellData(HH_A);
    expect(shell.context.household.id).toBe(HH_A);
    expect(shell.context.membership.role).toBe("admin");
    expect(shell.activeHouseholds).toHaveLength(2);
    expect(shell.preferredHouseholdId).toBe(HH_B);
  });

  it("menolak UUID invalid tanpa query DB, guest, foreign household, dan ex-member", async () => {
    await expect(getVerifiedHouseholdShellData("bukan-uuid")).rejects.toThrow(
      "NEXT_REDIRECT:/onboarding?error=household_access_denied"
    );
    expect(mockState.fromCallCount).toBe(0);

    mockState.user = null;
    await expect(getVerifiedHouseholdShellData(HH_A)).rejects.toThrow(
      `NEXT_REDIRECT:/login?next=${encodeURIComponent(`/h/${HH_A}`)}&reason=session_expired`
    );

    mockState.user = {
      id: "user-ani",
      email: "ani@example.com",
      email_confirmed_at: "2026-12-01T00:00:00Z",
    };

    // Foreign household
    const unknownHh = "44444444-4444-4444-8444-444444444444";
    await expect(getVerifiedHouseholdShellData(unknownHh)).rejects.toThrow(
      "NEXT_REDIRECT:/onboarding?error=household_access_denied"
    );

    // Ex-member (status = inactive)
    await expect(getVerifiedHouseholdShellData(HH_FOREIGN)).rejects.toThrow(
      "NEXT_REDIRECT:/onboarding?error=household_access_denied"
    );
  });

  it("menolak bila daftar activeHouseholds tidak memuat household hasil verifikasi awal dan menyaring DB error", async () => {
    mockState.hideHouseholdFromList = HH_A;
    await expect(getVerifiedHouseholdShellData(HH_A)).rejects.toThrow(
      "NEXT_REDIRECT:/onboarding?error=household_access_denied"
    );

    mockState.hideHouseholdFromList = null;
    mockState.privacySelectError = {
      code: "XX000",
      message: "INTERNAL: profile_sensitive_details failure",
    };
    await expect(getVerifiedHouseholdShellData(HH_A)).rejects.toBeInstanceOf(
      HouseholdLoadError
    );
  });
});
