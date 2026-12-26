import { readFileSync } from "node:fs";
export const individualActor = "ba010000-0000-4000-8000-000000000001";
export const individualEmployee = "ba010000-0000-4000-8000-000000000002";
export const individualOther = "ba010000-0000-4000-8000-000000000003";
export const individualA = "ba020000-0000-4000-8000-000000000001";
export const individualB = "ba020000-0000-4000-8000-000000000002";
export function individualFixture() {
  const fixture = readFileSync("supabase/tests/individual_bonus_test.sql", "utf8").split("-- BEGIN INDIVIDUAL FIXTURE\n")[1].split("-- END INDIVIDUAL FIXTURE")[0];
  return `begin;\n${fixture}\ncommit;`;
}
export function individualInput(profileId = individualEmployee) {
  return { profileId, days: [{ date: "2020-01-01", locationId: individualA }, { date: "2020-01-02", locationId: individualB }],
    branches: [{ locationId: individualA, rate: .03, countRate: 10, lossTarget: 2, ageTarget: 4, lossWeight: 70, ageWeight: 30 },
      { locationId: individualB, rate: .04, countRate: 15, lossTarget: 2, ageTarget: 3, lossWeight: 50, ageWeight: 50 }] };
}
