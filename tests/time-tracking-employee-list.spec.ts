import { expect, test } from "@playwright/test";

import {
  indexEmployeeWork,
  filterTimeTrackingEmployees,
  resolveEmployeeFilter,
} from "../src/components/time-tracking/employee-list";

test.describe("Time Tracking employee list", () => {
  const users = [
    { id: "a", name: "แอน", primary_location_id: "north" },
    { id: "b", name: "บี", primary_location_id: "south" },
    { id: "c", name: "ซี", primary_location_id: null },
  ];

  test("defaults to pending only when an employee has pending work", () => {
    expect(resolveEmployeeFilter(null, true)).toBe("pending");
    expect(resolveEmployeeFilter(null, false)).toBe("all");
  });

  test("filters pending employees and keeps search deterministic", () => {
    expect(filterTimeTrackingEmployees(users, new Set(["b"]), "บี", "pending", "south")).toEqual([users[1]]);
    expect(filterTimeTrackingEmployees(users, new Set(["b"]), "", "all", "north")).toEqual([users[0]]);
    expect(filterTimeTrackingEmployees(users, new Set(["b"]), "", "all", "all")).toHaveLength(3);
    expect(filterTimeTrackingEmployees(users, new Set(["b"]), "", "all", "unassigned")).toEqual([users[2]]);
  });

  test("counts pending items and missing-slip months only for users in the selected branch", () => {
    const pendingTransactions = [{ profile_id: "a" }, { profile_id: "a" }, { profile_id: "b" }];
    const pendingSlips = [{ profile_id: "a" }, { profile_id: "c" }];
    const workUsers = [
      { id: "a", missing_payroll_months: ["2026-07", "2026-08"] },
      { id: "b", missing_payroll_months: ["2026-08"] },
      { id: "c", missing_payroll_months: [] },
    ];

    const work = indexEmployeeWork(workUsers, pendingTransactions, pendingSlips);
    expect(work.get("a")).toEqual({ transactions: 2, slips: 1, missing: 2, total: 5 });
    const branch = filterTimeTrackingEmployees(users, new Set(), "", "all", "north");
    expect(branch.reduce((sum, user) => sum + work.get(user.id)!.total, 0)).toBe(5);
    expect(users.reduce((sum, user) => sum + work.get(user.id)!.total, 0)).toBe(8);
  });

  test("reads each pending row once and ignores profiles outside the directory", () => {
    let reads = 0;
    const staff = Array.from({ length: 1000 }, (_, i) => ({ id: String(i) }));
    const rows = staff.map(user => ({ get profile_id() { reads++; return user.id; } }));
    const work = indexEmployeeWork(staff, rows, [...rows, { profile_id: "other" }]);
    expect(reads).toBe(2000);
    expect(work.size).toBe(staff.length);
    expect(work.get("999")?.total).toBe(2);
    expect(work.has("other")).toBe(false);
    expect(indexEmployeeWork(users).get("a")?.total).toBe(0);
  });
});
