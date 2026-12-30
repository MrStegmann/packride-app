import { assertEquals } from "jsr:@std/assert";
import { handleGroupManage, mapPgErrorToNormalized } from "./index.ts";

const GROUP_ID = "550e8400-e29b-41d4-a716-446655440000";
const MEMBER_ID = "6ba7b810-9dad-41d1-80b4-00c04fd430c8";
const VEHICLE_ID = "7ba7b810-9dad-41d1-80b4-00c04fd430c8";
const USER_ID = "11111111-1111-4111-8111-111111111111";

Deno.test("returns 401 UNAUTHORIZED when Authorization header is missing", async () => {
  const req = new Request("http://localhost/group-manage", {
    method: "POST",
    body: JSON.stringify({ action: "leave_group", group_id: GROUP_ID }),
  });

  const res = await handleGroupManage(req, {
    verifyUserJwt: () => Promise.resolve(USER_ID),
    callRpc: () => Promise.resolve({ data: {}, error: null }),
  });

  assertEquals(res.status, 401);
  const body = await res.json();
  assertEquals(body.error.code, "UNAUTHORIZED");
});

Deno.test("returns 422 VALIDATION_ERROR for invalid Zod payload", async () => {
  const req = new Request("http://localhost/group-manage", {
    method: "POST",
    headers: { Authorization: "Bearer valid-token" },
    body: JSON.stringify({ action: "create_group", name: "", leader_display_name: "Alex" }),
  });

  const res = await handleGroupManage(req, {
    verifyUserJwt: () => Promise.resolve(USER_ID),
    callRpc: () => Promise.resolve({ data: {}, error: null }),
  });

  assertEquals(res.status, 422);
  const body = await res.json();
  assertEquals(body.error.code, "VALIDATION_ERROR");
});

Deno.test("maps Postgres 23505 on copilot index to 409 COPILOT_LIMIT_REACHED", async () => {
  const mapped = mapPgErrorToNormalized({
    code: "23505",
    message: 'duplicate key value violates unique constraint "group_members_one_copilot_per_vehicle_idx"',
  });
  assertEquals(mapped.code, "COPILOT_LIMIT_REACHED");

  const req = new Request("http://localhost/group-manage", {
    method: "POST",
    headers: { Authorization: "Bearer valid-token" },
    body: JSON.stringify({
      action: "set_member_copilot",
      group_id: GROUP_ID,
      member_id: MEMBER_ID,
      vehicle_id: VEHICLE_ID,
      is_copilot: true,
    }),
  });

  const res = await handleGroupManage(req, {
    verifyUserJwt: () => Promise.resolve(USER_ID),
    callRpc: () =>
      Promise.resolve({
        data: null,
        error: {
          code: "23505",
          message:
            'duplicate key value violates unique constraint "group_members_one_copilot_per_vehicle_idx"',
        },
      }),
  });

  assertEquals(res.status, 409);
  const body = await res.json();
  assertEquals(body.error.code, "COPILOT_LIMIT_REACHED");
});

Deno.test("maps FORBIDDEN_NOT_LEADER (403) and LEADER_CHANGE_BLOCKED_DRIVING (409)", async () => {
  const req1 = new Request("http://localhost/group-manage", {
    method: "POST",
    headers: { Authorization: "Bearer valid-token" },
    body: JSON.stringify({
      action: "transfer_leader",
      group_id: GROUP_ID,
      new_leader_member_id: MEMBER_ID,
    }),
  });

  const res1 = await handleGroupManage(req1, {
    verifyUserJwt: () => Promise.resolve(USER_ID),
    callRpc: () =>
      Promise.resolve({
        data: null,
        error: { code: "42501", message: "FORBIDDEN_NOT_LEADER: Only leader" },
      }),
  });
  assertEquals(res1.status, 403);
  assertEquals((await res1.json()).error.code, "FORBIDDEN_NOT_LEADER");

  const req2 = new Request("http://localhost/group-manage", {
    method: "POST",
    headers: { Authorization: "Bearer valid-token" },
    body: JSON.stringify({
      action: "transfer_leader",
      group_id: GROUP_ID,
      new_leader_member_id: MEMBER_ID,
    }),
  });

  const res2 = await handleGroupManage(req2, {
    verifyUserJwt: () => Promise.resolve(USER_ID),
    callRpc: () =>
      Promise.resolve({
        data: null,
        error: { code: "P0001", message: "LEADER_CHANGE_BLOCKED_DRIVING: driving" },
      }),
  });
  assertEquals(res2.status, 409);
  assertEquals((await res2.json()).error.code, "LEADER_CHANGE_BLOCKED_DRIVING");
});
