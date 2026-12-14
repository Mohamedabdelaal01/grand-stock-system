import { describe, expect, it, beforeAll } from "vitest";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { SYSTEM_ACTOR } from "@/domain/core/actor";
import {
  cancelContract,
  cancelReservation,
  createContractRequest,
  decideReservation,
  expireHolds,
  previewContract,
} from "@/domain/contracts/service";
import { addUnits, makeUser, makeVariant, reqStatus, rid, unitStates, inDays } from "../helpers/fixtures";

let sales: Actor;
let sales2: Actor;
let manager: Actor;
let otherManager: Actor;

beforeAll(async () => {
  sales = await makeUser("SALES", "FSL");
  sales2 = await makeUser("SALES", "FSL");
  manager = await makeUser("BRANCH_MANAGER", "FSL");
  otherManager = await makeUser("BRANCH_MANAGER", "NSR");
});

const phone = "01012345678";

describe("R2 contract request", () => {
  it("holds what exists and records the rest as short (partial stock)", async () => {
    const { variant, skus } = await makeVariant([["سرير", 1], ["كومود", 2]]);
    await addUnits(skus["سرير"]!.id, "WH1", 1);
    await addUnits(skus["كومود"]!.id, "WH1", 1);
    const preview = await previewContract(prisma, sales, { lines: [{ variantId: variant.id, kind: "SET", qty: 1 }] });
    expect(preview.pieces.map((p) => [p.pieceName, p.willHold, p.short])).toEqual(
      expect.arrayContaining([["سرير", 1, 0], ["كومود", 1, 1]]),
    );
    const res = await createContractRequest(sales, { promisedDeliveryDate: inDays(30),
      requestId: rid(),
      contractNumber: `C-${Date.now()}`,
      customerName: "أحمد علي",
      customerPhone: phone,
      lines: [{ variantId: variant.id, kind: "SET", qty: 1 }],
    });
    expect(res.held).toBe(2);
    expect(res.short).toBe(1);
    expect(res.reservationStatus).toBe("PENDING");
    const rs = await reqStatus(res.contractId);
    const kom = rs.find((r) => r.pieceSkuId === skus["كومود"]!.id)!;
    expect(kom).toMatchObject({ qtyRequired: 2, qtyHeld: 1, qtyShort: 1 });
    const units = await prisma.stockUnit.findMany({ where: { pieceSku: { variantId: variant.id } } });
    expect(units.every((u) => u.commitment === "HELD")).toBe(true);
    const notes = await prisma.notification.findMany({ where: { userId: manager.id, type: "hold.pending" } });
    expect(notes.length).toBeGreaterThan(0);
  });

  it("registers a contract with zero stock: all short, no reservation", async () => {
    const { variant } = await makeVariant([["سرير", 1]]);
    const res = await createContractRequest(sales, { promisedDeliveryDate: inDays(30),
      requestId: rid(),
      contractNumber: `Z-${Date.now()}`,
      customerName: "منى",
      customerPhone: phone,
      lines: [{ variantId: variant.id, kind: "SET", qty: 2 }],
    });
    expect(res.reservationId).toBeNull();
    expect(res.held).toBe(0);
    expect(res.short).toBe(2);
    const n = await prisma.notification.count({ where: { userId: manager.id, type: "contract.short" } });
    expect(n).toBeGreaterThan(0);
  });

  it("same salesperson re-using his OPEN contract number adds lines; others are rejected", async () => {
    const { variant, skus } = await makeVariant([["سرير", 1]]);
    await addUnits(skus["سرير"]!.id, "WH1", 2);
    const no = `D-${Date.now()}`;
    const a = await createContractRequest(sales, { promisedDeliveryDate: inDays(30),
      requestId: rid(), contractNumber: no, customerName: "عميل", customerPhone: phone,
      lines: [{ variantId: variant.id, kind: "PIECE", pieceSkuId: skus["سرير"]!.id, qty: 1 }],
    });
    const b = await createContractRequest(sales, { promisedDeliveryDate: inDays(30),
      requestId: rid(), contractNumber: no, customerName: "عميل", customerPhone: phone,
      lines: [{ variantId: variant.id, kind: "PIECE", pieceSkuId: skus["سرير"]!.id, qty: 1 }],
    });
    expect(b.contractId).toBe(a.contractId);
    expect(b.addedToExisting).toBe(true);
    await expect(
      createContractRequest(sales2, { promisedDeliveryDate: inDays(30),
        requestId: rid(), contractNumber: no, customerName: "عميل", customerPhone: phone,
        lines: [{ variantId: variant.id, kind: "SET", qty: 1 }],
      }),
    ).rejects.toThrow(/متسجل قبل كده/);
  });

  it("rejects invalid phone numbers", async () => {
    const { variant } = await makeVariant([["سرير", 1]]);
    await expect(
      createContractRequest(sales, { promisedDeliveryDate: inDays(30),
        requestId: rid(), contractNumber: "P1", customerName: "عميل", customerPhone: "0123",
        lines: [{ variantId: variant.id, kind: "SET", qty: 1 }],
      }),
    ).rejects.toThrow();
  });
});

describe("R1 no double booking", () => {
  it("20 parallel contract requests for the last 3 units hold exactly 3, no duplicates", async () => {
    const { variant, skus } = await makeVariant([["سرير", 1]]);
    const ids = await addUnits(skus["سرير"]!.id, "WH1", 3);
    const salesUsers = await Promise.all(Array.from({ length: 20 }, () => makeUser("SALES", "NSR")));
    const results = await Promise.allSettled(
      salesUsers.map((s, i) =>
        createContractRequest(s, { promisedDeliveryDate: inDays(30),
          requestId: rid(),
          contractNumber: `R1-${Date.now()}-${i}`,
          customerName: "عميل",
          customerPhone: phone,
          lines: [{ variantId: variant.id, kind: "SET", qty: 1 }],
        }),
      ),
    );
    const ok = results.filter((r) => r.status === "fulfilled").map((r) => (r as PromiseFulfilledResult<Awaited<ReturnType<typeof createContractRequest>>>).value);
    expect(ok.length).toBe(20);
    expect(ok.reduce((s, r) => s + r.held, 0)).toBe(3);
    const allocs = await prisma.allocation.findMany({ where: { unitId: { in: ids }, isActive: true } });
    expect(allocs.length).toBe(3);
    expect(new Set(allocs.map((a) => a.unitId)).size).toBe(3);
    const units = await unitStates(ids);
    expect(units.every((u) => u.commitment === "HELD")).toBe(true);
  });

  it("the partial unique index rejects a second active allocation on one unit", async () => {
    const { variant, skus } = await makeVariant([["سرير", 1]]);
    const [unitId] = await addUnits(skus["سرير"]!.id, "WH1", 1);
    const res = await createContractRequest(sales, { promisedDeliveryDate: inDays(30),
      requestId: rid(), contractNumber: `IX-${Date.now()}`, customerName: "عميل", customerPhone: phone,
      lines: [{ variantId: variant.id, kind: "SET", qty: 1 }],
    });
    const alloc = await prisma.allocation.findFirstOrThrow({ where: { unitId } });
    await expect(
      prisma.allocation.create({ data: { reservationId: res.reservationId!, requirementId: alloc.requirementId, unitId: unitId! } }),
    ).rejects.toThrow();
  });
});

describe("R3 approval", () => {
  async function pending() {
    const { variant, skus } = await makeVariant([["دولاب", 1]]);
    const ids = await addUnits(skus["دولاب"]!.id, "WH1", 1);
    const res = await createContractRequest(sales, { promisedDeliveryDate: inDays(30),
      requestId: rid(), contractNumber: `A-${Date.now()}-${Math.random()}`.slice(0, 28), customerName: "عميل", customerPhone: phone,
      lines: [{ variantId: variant.id, kind: "SET", qty: 1 }],
    });
    return { res, ids, variant };
  }

  it("approve: units become RESERVED and the salesperson is notified", async () => {
    const { res, ids } = await pending();
    await decideReservation(manager, { requestId: rid(), reservationId: res.reservationId!, approve: true });
    const [u] = await unitStates(ids);
    expect(u!.commitment).toBe("RESERVED");
    const r = await prisma.reservation.findUniqueOrThrow({ where: { id: res.reservationId! } });
    expect(r.status).toBe("APPROVED");
    expect(await prisma.notification.count({ where: { userId: sales.id, type: "reservation.approved" } })).toBeGreaterThan(0);
  });

  it("reject needs a reason and frees the units", async () => {
    const { res, ids } = await pending();
    await expect(decideReservation(manager, { requestId: rid(), reservationId: res.reservationId!, approve: false })).rejects.toThrow(/سبب/);
    await decideReservation(manager, { requestId: rid(), reservationId: res.reservationId!, approve: false, reason: "العميل اتراجع" });
    const [u] = await unitStates(ids);
    expect(u!.commitment).toBe("FREE");
  });

  it("only the branch manager of that branch can decide; sales cannot", async () => {
    const { res } = await pending();
    await expect(decideReservation(otherManager, { requestId: rid(), reservationId: res.reservationId!, approve: true })).rejects.toThrow(/فرعك/);
    await expect(decideReservation(sales, { requestId: rid(), reservationId: res.reservationId!, approve: true })).rejects.toThrow();
  });

  it("expiry job frees overdue holds and notifies", async () => {
    const { res, ids } = await pending();
    await prisma.reservation.update({ where: { id: res.reservationId! }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });
    const n = await expireHolds(SYSTEM_ACTOR);
    expect(n).toBeGreaterThanOrEqual(1);
    const r = await prisma.reservation.findUniqueOrThrow({ where: { id: res.reservationId! } });
    expect(r.status).toBe("EXPIRED");
    const [u] = await unitStates(ids);
    expect(u!.commitment).toBe("FREE");
  });

  it("a request created by the branch manager is auto-approved", async () => {
    const { variant, skus } = await makeVariant([["سرير", 1]]);
    const ids = await addUnits(skus["سرير"]!.id, "WH1", 1);
    const res = await createContractRequest(manager, { promisedDeliveryDate: inDays(30),
      requestId: rid(), contractNumber: `M-${Date.now()}`, customerName: "عميل", customerPhone: phone,
      lines: [{ variantId: variant.id, kind: "SET", qty: 1 }],
    });
    expect(res.reservationStatus).toBe("APPROVED");
    const [u] = await unitStates(ids);
    expect(u!.commitment).toBe("RESERVED");
  });
});

describe("R10 cancellations", () => {
  it("sales cancels own pending; cannot cancel approved", async () => {
    const { variant, skus } = await makeVariant([["سرير", 1]]);
    const ids = await addUnits(skus["سرير"]!.id, "WH1", 2);
    const a = await createContractRequest(sales, { promisedDeliveryDate: inDays(30),
      requestId: rid(), contractNumber: `X-${Date.now()}`, customerName: "عميل", customerPhone: phone,
      lines: [{ variantId: variant.id, kind: "PIECE", pieceSkuId: skus["سرير"]!.id, qty: 1 }],
    });
    await cancelReservation(sales, { requestId: rid(), reservationId: a.reservationId! });
    expect((await unitStates(ids)).every((u) => u.commitment === "FREE")).toBe(true);
    const b = await createContractRequest(sales, { promisedDeliveryDate: inDays(30),
      requestId: rid(), contractNumber: `Y-${Date.now()}`, customerName: "عميل", customerPhone: phone,
      lines: [{ variantId: variant.id, kind: "PIECE", pieceSkuId: skus["سرير"]!.id, qty: 1 }],
    });
    await decideReservation(manager, { requestId: rid(), reservationId: b.reservationId!, approve: true });
    await expect(cancelReservation(sales, { requestId: rid(), reservationId: b.reservationId! })).rejects.toThrow();
    await expect(cancelReservation(manager, { requestId: rid(), reservationId: b.reservationId! })).rejects.toThrow(/سبب/);
    await cancelReservation(manager, { requestId: rid(), reservationId: b.reservationId!, reason: "العميل لغى" });
  });

  it("branch manager cancels a whole contract", async () => {
    const { variant, skus } = await makeVariant([["سرير", 1]]);
    const ids = await addUnits(skus["سرير"]!.id, "WH1", 1);
    const a = await createContractRequest(manager, { promisedDeliveryDate: inDays(30),
      requestId: rid(), contractNumber: `CC-${Date.now()}`, customerName: "عميل", customerPhone: phone,
      lines: [{ variantId: variant.id, kind: "SET", qty: 1 }],
    });
    await expect(cancelContract(otherManager, { requestId: rid(), contractId: a.contractId, reason: "غلط" })).rejects.toThrow();
    await cancelContract(manager, { requestId: rid(), contractId: a.contractId, reason: "العميل لغى" });
    const c = await prisma.contract.findUniqueOrThrow({ where: { id: a.contractId } });
    expect(c.status).toBe("CANCELLED");
    expect((await unitStates(ids))[0]!.commitment).toBe("FREE");
  });
});

describe("R15 idempotency", () => {
  it("the same client_request_id returns the first result and holds once", async () => {
    const { variant, skus } = await makeVariant([["سرير", 1]]);
    await addUnits(skus["سرير"]!.id, "WH1", 5);
    const input = {
      requestId: rid(), contractNumber: `I-${Date.now()}`, customerName: "عميل", customerPhone: phone, promisedDeliveryDate: inDays(30),
      lines: [{ variantId: variant.id, kind: "SET" as const, qty: 1 }],
    };
    const [a, b] = await Promise.all([createContractRequest(sales, input), createContractRequest(sales, input)]);
    const c = await createContractRequest(sales, input);
    expect(a).toEqual(b);
    expect(c).toEqual(a);
    const held = await prisma.stockUnit.count({ where: { pieceSkuId: skus["سرير"]!.id, commitment: "HELD" } });
    expect(held).toBe(1);
  });
});

describe("A: change notice between review and submit", () => {
  it("snapshot 1 → another contract takes the unit → TAKEN, requirement short, no double booking", async () => {
    const { variant, skus } = await makeVariant([["كومود", 1]]);
    const [unitId] = await addUnits(skus["كومود"]!.id, "WH1", 1);
    const lines = [{ variantId: variant.id, kind: "PIECE" as const, pieceSkuId: skus["كومود"]!.id, qty: 1 }];
    const preview = await previewContract(prisma, sales, { lines });
    expect(preview.pieces[0]!.willHold).toBe(1);
    const snapshot = preview.pieces.map((p) => ({ lineRef: p.key, pieceSkuId: p.pieceSkuId, expected: p.willHold }));

    // Someone else registers first and takes the only unit.
    const other = await createContractRequest(sales2, { promisedDeliveryDate: inDays(30),
      requestId: rid(), contractNumber: `T1-${Date.now()}`, customerName: "عميل تاني", customerPhone: phone, lines,
    });
    expect(other.held).toBe(1);
    expect(other.changes).toEqual([]);

    const mine = await createContractRequest(sales, { promisedDeliveryDate: inDays(30),
      requestId: rid(), contractNumber: `T2-${Date.now()}`, customerName: "عميل", customerPhone: phone, lines, snapshot,
    });
    expect(mine.changes).toEqual([
      { pieceSkuId: skus["كومود"]!.id, lineRef: preview.pieces[0]!.key, expected: 1, actual: 0, kind: "TAKEN" },
    ]);
    expect(mine.pieces[0]).toMatchObject({ qty: 1, held: 0, short: 1 });
    const rs = await reqStatus(mine.contractId);
    expect(rs[0]!.qtyShort).toBe(1);
    const active = await prisma.allocation.count({ where: { unitId: unitId!, isActive: true } });
    expect(active).toBe(1);
    // The response never names who took it.
    expect(JSON.stringify(mine)).not.toContain(other.contractNumber);
  });

  it("snapshot 0 → a unit is freed → BECAME_AVAILABLE, unit held", async () => {
    const { variant, skus } = await makeVariant([["كومود", 1]]);
    const [unitId] = await addUnits(skus["كومود"]!.id, "WH1", 1);
    const lines = [{ variantId: variant.id, kind: "PIECE" as const, pieceSkuId: skus["كومود"]!.id, qty: 1 }];
    const other = await createContractRequest(sales2, { promisedDeliveryDate: inDays(30),
      requestId: rid(), contractNumber: `F1-${Date.now()}`, customerName: "عميل تاني", customerPhone: phone, lines,
    });
    const preview = await previewContract(prisma, manager, { lines });
    expect(preview.pieces[0]!.willHold).toBe(0);
    const snapshot = preview.pieces.map((p) => ({ lineRef: p.key, pieceSkuId: p.pieceSkuId, expected: p.willHold }));

    await cancelReservation(sales2, { requestId: rid(), reservationId: other.reservationId! });

    const mine = await createContractRequest(manager, { promisedDeliveryDate: inDays(30),
      requestId: rid(), contractNumber: `F2-${Date.now()}`, customerName: "عميل", customerPhone: phone, lines, snapshot,
    });
    expect(mine.changes).toEqual([
      { pieceSkuId: skus["كومود"]!.id, lineRef: preview.pieces[0]!.key, expected: 0, actual: 1, kind: "BECAME_AVAILABLE" },
    ]);
    expect(mine.reservationStatus).toBe("APPROVED");
    const [u] = await unitStates([unitId!]);
    expect(u!.commitment).toBe("RESERVED");
  });

  it("no snapshot or an unchanged snapshot reports no changes", async () => {
    const { variant, skus } = await makeVariant([["كومود", 2]]);
    await addUnits(skus["كومود"]!.id, "WH1", 1);
    const lines = [{ variantId: variant.id, kind: "SET" as const, qty: 1 }];
    const preview = await previewContract(prisma, sales, { lines });
    const snapshot = preview.pieces.map((p) => ({ lineRef: p.key, pieceSkuId: p.pieceSkuId, expected: p.willHold }));
    const res = await createContractRequest(sales, { promisedDeliveryDate: inDays(30),
      requestId: rid(), contractNumber: `N-${Date.now()}`, customerName: "عميل", customerPhone: phone, lines, snapshot,
    });
    expect(res.changes).toEqual([]);
    expect(res.pieces[0]).toMatchObject({ qty: 2, held: 1, short: 1 });
  });
});
