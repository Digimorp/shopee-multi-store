import { describe, it, expect, vi } from "vitest";

// T-013 batch 23: pesan hasil upload dengan kontrol total.
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: null }) }));
import { incomeResultText, pesananResultText, resultMismatch } from "@/components/UploadForm";

describe("pesan hasil upload Income Report", () => {
  it("cocok", () => {
    const d = { fileRows: 10, newRows: 6, existingRows: 4, errorRows: 1, controlOk: true };
    expect(incomeResultText(d)).toBe("11 baris di file: 6 baru masuk, 4 sudah ada (dilewati), 1 gagal dibaca. Cocok.");
    expect(resultMismatch("income", d)).toBe(false);
  });
  it("0 baru", () => {
    expect(incomeResultText({ fileRows: 10, newRows: 0, existingRows: 10, errorRows: 0, controlOk: true })).toBe(
      "Semua 10 baris sudah ada. Tidak ada yang berubah."
    );
  });
  it("tidak cocok -> merah", () => {
    const d = { fileRows: 10, newRows: 5, existingRows: 4, errorRows: 0, controlOk: false };
    expect(incomeResultText(d)).toContain("TIDAK COCOK, jangan dipakai dulu, hubungi Owner");
    expect(resultMismatch("income", d)).toBe(true);
  });
  it("tidak lagi menyebut import lama kadaluarsa", () => {
    expect(incomeResultText({ orderRows: 1, adjustmentRows: 0, supersededCount: 2 })).not.toContain("kadaluarsa");
  });
});

describe("pesan hasil upload Pesanan", () => {
  it("cocok bila baru + diperbarui + tidak berubah + dilewati = baris valid", () => {
    const d = { totalRows: 12, fileRows: 10, errorRows: 1, created: 3, updated: 2, unchanged: 4, skippedLocked: 1, statusKept: 0 };
    expect(pesananResultText(d)).toBe(
      "12 baris di file: 3 baru, 2 diperbarui, 4 tidak berubah, 1 dilewati (periode terkunci), 1 gagal dibaca, 1 tanpa No. Pesanan (diabaikan). Cocok."
    );
    expect(resultMismatch("pesanan", d)).toBe(false);
  });
  it("tidak cocok", () => {
    const d = { totalRows: 10, fileRows: 10, errorRows: 0, created: 3, updated: 2, unchanged: 4, skippedLocked: 0 };
    expect(pesananResultText(d)).toContain("TIDAK COCOK");
    expect(resultMismatch("pesanan", d)).toBe(true);
  });
  it("respons lama tanpa fileRows -> teks lama, tidak ditandai merah", () => {
    const d = { totalRows: 5, created: 5, updated: 0, unchanged: 0, skippedLocked: 0 };
    expect(pesananResultText(d)).toBe("Dari 5 baris: 5 baru, 0 diperbarui, 0 tidak berubah, 0 dilewati (periode terkunci).");
    expect(resultMismatch("pesanan", d)).toBe(false);
  });
});
