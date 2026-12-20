import { expect, test } from "@playwright/test";
import {
  invalidateBootstrapSnapshot,
  readBootstrapCache,
  readBootstrapCacheGeneration,
  readLastLocationPreference,
  resolveSelectedLocationId,
  writeBootstrapCache,
  writeLastLocationPreference,
} from "../src/lib/lanflow/bootstrap-cache";
import {
  resolveBranchConfirmationMinutes,
} from "../src/lib/lanflow/branch-create-guard";
import type { Location, Profile } from "../src/types";
import { profileAccessKey } from "../src/lib/permissions";

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>();

  get length() {
    return this.values.size;
  }

  clear() {
    this.values.clear();
  }

  getItem(key: string) {
    return this.values.get(key) ?? null;
  }

  key(index: number) {
    return [...this.values.keys()][index] ?? null;
  }

  removeItem(key: string) {
    this.values.delete(key);
  }

  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
}

test.describe("last location preference", () => {
  const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

  test.beforeEach(() => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: new MemoryStorage(),
    });
  });

  test.afterEach(() => {
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, "localStorage", originalLocalStorage);
    } else {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  });

  test("stores a separate location for each account", () => {
    writeLastLocationPreference("user-a", "location-a");
    writeLastLocationPreference("user-b", "location-b");

    expect(readLastLocationPreference("user-a")).toBe("location-a");
    expect(readLastLocationPreference("user-b")).toBe("location-b");
  });

  test("uses the preferred accessible location and falls back when access is gone", () => {
    const locations = [
      { id: "location-a", active: true },
      { id: "location-b", active: true },
      { id: "location-c", active: true },
    ];

    expect(resolveSelectedLocationId(locations, ["location-a", "location-b"], "location-b"))
      .toBe("location-b");
    expect(resolveSelectedLocationId(locations, ["location-a"], "location-b"))
      .toBe("location-a");
    expect(resolveSelectedLocationId(locations, [], "location-b")).toBe("");
  });

  test("does not restore or fall back to an inactive location", () => {
    const locations = [
      { id: "retired-location", active: false },
      { id: "first-active", active: true },
      { id: "chanauman", active: true },
    ];

    expect(resolveSelectedLocationId(
      locations,
      ["retired-location", "first-active", "chanauman"],
      "retired-location",
      "chanauman",
    )).toBe("chanauman");
  });

  test("keeps a valid cached confirmation duration and defaults old caches to 15", () => {
    const locations: Location[] = [{ id: "location-a", name: "A", code: "A1", active: true }];
    const profile: Profile = {
      id: "user-a", name: "A", phone: "0800000000", role: "admin", isActive: true,
      locationIds: ["location-a"], primaryLocationId: "location-a",
    };
    localStorage.setItem("lanflow_bootstrap_cache:user-a", JSON.stringify({
      locations, profile, selectedLocationId: "location-a",
    }));
    expect(readBootstrapCache("user-a")?.confirmationMinutes).toBe(15);
    expect(readBootstrapCache("user-a", profileAccessKey(profile))?.profile.role).toBe("admin");
    expect(readBootstrapCache("user-a", profileAccessKey({ ...profile, role: "super_admin" }))).toBeNull();
    expect(readBootstrapCache("user-a", profileAccessKey({ ...profile, locationIds: [] }))).toBeNull();
    expect(readBootstrapCache("user-a", profileAccessKey({ ...profile, canAccessMoneyTransfer: false }))).not.toBeNull();
    expect(readBootstrapCache("user-a", profileAccessKey({ ...profile, canAccessMoneyTransfer: true }))).toBeNull();

    writeBootstrapCache("user-a", {
      locations,
      profile,
      selectedLocationId: "location-a",
      confirmationMinutes: 30,
      rubberWeightAlertConfig: { thresholdKg: 20_000, intervalMinutes: 90 },
    });
    expect(readBootstrapCache("user-a")?.confirmationMinutes).toBe(30);
    expect(readBootstrapCache("user-a")?.rubberWeightAlertConfig).toEqual({
      thresholdKg: 20_000,
      intervalMinutes: 90,
    });
    expect(resolveBranchConfirmationMinutes(null, 30)).toBe(30);
    expect(resolveBranchConfirmationMinutes(45, 30)).toBe(45);
    expect(resolveBranchConfirmationMinutes(0, 30)).toBe(30);
    expect(resolveBranchConfirmationMinutes(null, 121)).toBe(15);
  });

  test("a late write from an older tab cannot restore an invalidated snapshot", () => {
    const locations: Location[] = [{ id: "location-a", name: "A", code: "A1", active: true }];
    const profile: Profile = {
      id: "user-a", name: "A", phone: "0800000000", role: "admin", isActive: true,
      locationIds: ["location-a"], primaryLocationId: "location-a",
    };
    const snapshot = {
      locations, profile, selectedLocationId: "location-a", confirmationMinutes: 15,
      rubberWeightAlertConfig: { thresholdKg: 20_000, intervalMinutes: 90 },
    };
    writeBootstrapCache(profile.id, snapshot);
    expect(readBootstrapCache(profile.id)).not.toBeNull();

    invalidateBootstrapSnapshot(profile.id);
    writeBootstrapCache(profile.id, snapshot);
    expect(readBootstrapCache(profile.id)).toBeNull();

    // An open tab on the previous bundle can still write the legacy format.
    localStorage.setItem(`lanflow_bootstrap_cache:${profile.id}`, JSON.stringify(snapshot));
    expect(readBootstrapCache(profile.id)).toBeNull();

    const generation = readBootstrapCacheGeneration(profile.id);
    expect(generation).not.toBeNull();
    writeBootstrapCache(profile.id, { ...snapshot, confirmationMinutes: 30 }, generation);
    writeBootstrapCache(profile.id, snapshot);
    expect(readBootstrapCache(profile.id)?.confirmationMinutes).toBe(30);

    invalidateBootstrapSnapshot(profile.id);
    writeBootstrapCache(profile.id, snapshot, generation);
    expect(readBootstrapCache(profile.id)).toBeNull();
  });
});
