import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { deckDraftHash, parseRunOperation } from "../src/lib/server/presentasi/repository.ts";
import { createStarterDeck } from "../src/lib/presentation/model.ts";

// Tanpa database dan tanpa API: hanya fungsi murni di repository dan pemeriksaan sumber.

test("meta run setelah audit deck tetap terbaca sebagai operasi chat (penyebab 'Layanan AI belum dapat…')", () => {
  const slides = createStarterDeck("editorial").slides;
  const meta = {
    operation: "chat", baseRevision: 3, message: "lanjut",
    draft: { title: "Pustasi", slides },
    deckAuditRound: 2, deckAuditNote: "Deck diserahkan dengan catatan audit: slide 11 …", deckAuditHash: deckDraftHash(slides), deckAuditReminded: true,
    proposedRevision: 4,
  };
  const operation = parseRunOperation(meta);
  assert.equal(operation.operation, "chat");
  assert.equal(JSON.stringify(operation), JSON.stringify({ operation: "chat", baseRevision: 3, message: "lanjut" }));
  // Kunci asing lain tetap ditolak (skema strict tidak dilonggarkan).
  assert.throws(() => parseRunOperation({ operation: "chat", baseRevision: 3, message: "x", lainnya: 1 }));
});

test("hash draft deck berubah bila slide diubah, sama bila tidak", () => {
  const slides = createStarterDeck("editorial").slides;
  assert.equal(deckDraftHash(slides), deckDraftHash(JSON.parse(JSON.stringify(slides))));
  assert.notEqual(deckDraftHash(slides), deckDraftHash([{ ...slides[0], title: "Judul baru" }, ...slides.slice(1)]));
  assert.notEqual(deckDraftHash(slides), deckDraftHash([...slides, { ...slides[0], id: randomUUID() }]));
});

test("finishDeck tidak membayar audit ulang untuk draft yang belum diubah", () => {
  const source = readFileSync(new URL("../src/lib/server/presentasi/assistant.ts", import.meta.url), "utf8");
  assert.match(source, /audit\.slides\.length && audit\.unchanged/);
  assert.match(source, /deckAuditReminded !== true/);
  // Pengingat hanya sekali; panggilan berikutnya diserahkan dengan catatan tanpa memanggil reviewDeck.
  const unchangedBranch = source.slice(source.indexOf("audit.unchanged"), source.indexOf("} else if (audit.slides.length)"));
  assert.doesNotMatch(unchangedBranch, /reviewDeck\(/);
});
