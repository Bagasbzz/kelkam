import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { prisma } from "../src/lib/db/prisma.ts";
import { ApiRequestError } from "../src/lib/server/request-guards.ts";
import { createAndSendOtp, verifyOtp } from "../src/lib/server/email-otp.ts";

function hashCode(code: string): string {
  return crypto.createHash("sha256").update(code).digest("hex");
}

interface FakeRow {
  id: string;
  email: string;
  codeHash: string;
  attempts: number;
  consumedAt: Date | null;
  expiresAt: Date;
  createdAt: Date;
}

function mockEmailOtp(rows: FakeRow[]) {
  const create = prisma.emailOtp.create;
  const findFirst = prisma.emailOtp.findFirst;
  const update = prisma.emailOtp.update;

  prisma.emailOtp.create = (async ({ data }: { data: { email: string; codeHash: string; expiresAt: Date } }) => {
    const row: FakeRow = {
      id: `row-${rows.length}`,
      email: data.email,
      codeHash: data.codeHash,
      attempts: 0,
      consumedAt: null,
      expiresAt: data.expiresAt,
      createdAt: new Date(),
    };
    rows.push(row);
    return row;
  }) as unknown as typeof create;

  prisma.emailOtp.findFirst = (async ({ where }: { where: { email: string; consumedAt: null } }) => {
    const matches = rows.filter((row) => row.email === where.email && row.consumedAt === null);
    matches.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return matches[0] || null;
  }) as unknown as typeof findFirst;

  prisma.emailOtp.update = (async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
    const row = rows.find((item) => item.id === where.id);
    if (!row) throw new Error("row not found");
    if (data.consumedAt) row.consumedAt = data.consumedAt as Date;
    if (data.attempts && typeof data.attempts === "object") {
      row.attempts += (data.attempts as { increment: number }).increment;
    }
    return row;
  }) as unknown as typeof update;

  return () => {
    prisma.emailOtp.create = create;
    prisma.emailOtp.findFirst = findFirst;
    prisma.emailOtp.update = update;
  };
}

test("createAndSendOtp stores a hashed code and rate-limits repeat sends", async (t) => {
  const rows: FakeRow[] = [];
  const restore = mockEmailOtp(rows);
  t.after(restore);

  const email = `otp-send-${crypto.randomUUID()}@example.com`;
  await createAndSendOtp(email);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].email, email);
  assert.match(rows[0].codeHash, /^[0-9a-f]{64}$/);

  await assert.rejects(createAndSendOtp(email), (error: unknown) => error instanceof ApiRequestError && error.status === 429);
});

test("verifyOtp rejects when no code was ever sent", async (t) => {
  const rows: FakeRow[] = [];
  const restore = mockEmailOtp(rows);
  t.after(restore);

  const result = await verifyOtp(`otp-none-${crypto.randomUUID()}@example.com`, "123456");
  assert.deepEqual(result, { ok: false, reason: "invalid" });
});

test("verifyOtp rejects an expired code", async (t) => {
  const email = `otp-expired-${crypto.randomUUID()}@example.com`;
  const rows: FakeRow[] = [{
    id: "row-0", email, codeHash: hashCode("111111"), attempts: 0,
    consumedAt: null, expiresAt: new Date(Date.now() - 1000), createdAt: new Date(),
  }];
  const restore = mockEmailOtp(rows);
  t.after(restore);

  const result = await verifyOtp(email, "111111");
  assert.deepEqual(result, { ok: false, reason: "expired" });
});

test("verifyOtp rejects a wrong code and exhausts after 5 attempts", async (t) => {
  const email = `otp-wrong-${crypto.randomUUID()}@example.com`;
  const rows: FakeRow[] = [{
    id: "row-0", email, codeHash: hashCode("222222"), attempts: 0,
    consumedAt: null, expiresAt: new Date(Date.now() + 10 * 60 * 1000), createdAt: new Date(),
  }];
  const restore = mockEmailOtp(rows);
  t.after(restore);

  for (let i = 0; i < 5; i += 1) {
    const result = await verifyOtp(email, "000000");
    assert.deepEqual(result, { ok: false, reason: "invalid" });
  }
  assert.equal(rows[0].attempts, 5);

  const result = await verifyOtp(email, "222222");
  assert.deepEqual(result, { ok: false, reason: "too_many" });
});

test("verifyOtp accepts a correct code once and consumes it", async (t) => {
  const email = `otp-correct-${crypto.randomUUID()}@example.com`;
  const rows: FakeRow[] = [{
    id: "row-0", email, codeHash: hashCode("333333"), attempts: 0,
    consumedAt: null, expiresAt: new Date(Date.now() + 10 * 60 * 1000), createdAt: new Date(),
  }];
  const restore = mockEmailOtp(rows);
  t.after(restore);

  const result = await verifyOtp(email, "333333");
  assert.deepEqual(result, { ok: true });
  assert.ok(rows[0].consumedAt);

  const reuse = await verifyOtp(email, "333333");
  assert.deepEqual(reuse, { ok: false, reason: "invalid" });
});
