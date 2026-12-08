import { expect, test } from "@playwright/test";

test("master-data-access rejects anonymous and invalid sessions over real HTTP", async ({ request }) => {
  for (const authorization of [undefined, "Bearer invalid-session"]) {
    const response = await request.patch("/api/lanflow/admin/users/8d080000-0000-4000-8000-000000000001/master-data-access", {
      headers: authorization ? { Authorization: authorization } : {}, data: { canManageMasterData: true },
    });
    expect(response.status()).toBe(401);
    expect(response.headers()["content-type"]).toContain("application/json");
  }
});
