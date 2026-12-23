export function resolveEmployeeFilter(
  selected: "pending" | "all" | null,
  hasPendingEmployees: boolean,
) {
  return selected ?? (hasPendingEmployees ? "pending" : "all");
}

export function filterTimeTrackingEmployees<T extends { id: string; name: string }>(
  users: T[],
  pendingUserIds: Set<string>,
  search: string,
  filter: "pending" | "all",
  branch: string = "all",
) {
  const normalizedSearch = search.trim().toLocaleLowerCase("th");
  return users.filter((user) => (
    user.name.toLocaleLowerCase("th").includes(normalizedSearch)
    && (filter === "all" || pendingUserIds.has(user.id))
    && (
      branch === "all"
      || (branch === "unassigned" && !("primary_location_id" in user && user.primary_location_id))
      || ("primary_location_id" in user && user.primary_location_id === branch)
    )
  ));
}

export type EmployeeWork = { transactions: number; slips: number; missing: number; total: number };

export function indexEmployeeWork(
  users: Array<{ id: string; missing_payroll_months?: unknown }>,
  pendingTransactions: Array<{ profile_id: string }> = [],
  pendingSlips: Array<{ profile_id: string }> = [],
) {
  const work = new Map<string, EmployeeWork>();
  for (const user of users) {
    const missing = Array.isArray(user.missing_payroll_months) ? user.missing_payroll_months.length : 0;
    work.set(user.id, { transactions: 0, slips: 0, missing, total: missing });
  }
  for (const [kind, rows] of [["transactions", pendingTransactions], ["slips", pendingSlips]] as const) {
    for (const row of rows) {
      const counts = work.get(row.profile_id);
      if (!counts) continue;
      counts[kind]++;
      counts.total++;
    }
  }
  return work;
}
