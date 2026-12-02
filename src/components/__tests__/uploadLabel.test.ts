import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as XLSX from "xlsx";
import UploadLabelPicker from "@/components/UploadLabelPicker";
import {
  autoPeriodMonth,
  dominantPeriodMonth,
  isValidPeriodKey,
  labelFormState,
  periodMonthOptions,
  uploadFields,
  uploadLabelSummary,
  utamaPeriodMismatch,
} from "@/lib/uploadLabel";
import { periodDatesFromBuffer, toDateWib } from "@/lib/detectUploadFile";

// T-013 batch 25 B: form upload -- pilihan periode + jenis (Utama / On Proses).
const FILES = [
  { name: "Order.all.xlsx", detectedMonth: "2026-10" },
  { name: "Income.xlsx", detectedMonth: "2026-10" },
];

describe("tombol upload nonaktif sampai kedua pilihan terisi", () => {
  it("jenis tanpa bawaan: kosong -> belum boleh; periode kosong -> belum boleh; keduanya -> boleh", () => {
    expect(labelFormState({ kind: "", month: "2026-10", files: FILES, ack: false }).ok).toBe(false);
    expect(labelFormState({ kind: "UTAMA", month: "", files: FILES, ack: false }).ok).toBe(false);
    expect(labelFormState({ kind: "UTAMA", month: "2026-10", files: FILES, ack: false }).ok).toBe(true);
    expect(labelFormState({ kind: "ON_PROSES", month: "2026-10", files: FILES, ack: false }).ok).toBe(true);
  });
});

describe("pasangan pilihan yang sama untuk dua file sekaligus", () => {
  it("field form tiap file identik (kind + periodKey sah)", () => {
    const a = uploadFields("store-1", "ON_PROSES", "2026-10");
    const b = uploadFields("store-1", "ON_PROSES", "2026-10");
    expect(a).toEqual(b);
    expect(a).toEqual([
      ["storeId", "store-1"],
      ["kind", "ON_PROSES"],
      ["periodKey", "2026-09-26_2026-10-25"],
    ]);
    expect(isValidPeriodKey(a[2][1], 25)).toBe(true);
  });
});

describe("peringatan Utama beda periode", () => {
  it("Utama + periode file beda -> peringatan, perlu Tetap lanjut; On Proses -> tidak", () => {
    const utama = labelFormState({ kind: "UTAMA", month: "2026-11", files: FILES, ack: false });
    expect(utama.mismatches.map((f) => f.name)).toEqual(["Order.all.xlsx", "Income.xlsx"]);
    expect(utama.ok).toBe(false);
    expect(labelFormState({ kind: "UTAMA", month: "2026-11", files: FILES, ack: true }).ok).toBe(true);
    const onp = labelFormState({ kind: "ON_PROSES", month: "2026-11", files: FILES, ack: false });
    expect(onp.mismatches).toEqual([]);
    expect(onp.ok).toBe(true);
    expect(utamaPeriodMismatch("UTAMA", null, "2026-11")).toBe(false); // periode file tidak terbaca -> tanpa peringatan
  });

  const render = (kind: any, month: string, ack = false) => {
    const st = labelFormState({ kind, month, files: [FILES[0]], ack });
    return renderToStaticMarkup(
      createElement(UploadLabelPicker, {
        kind,
        month,
        options: periodMonthOptions("2026-12", 12, ["2026-10"]),
        cutoffDay: 25,
        mismatches: st.mismatches,
        ack,
        onKind: () => {},
        onMonth: () => {},
        onAck: () => {},
      })
    );
  };
  it("kotak kuning tampil untuk Utama beda periode, dengan teks & dua tombol", () => {
    const html = render("UTAMA", "2026-11");
    expect(html).toContain("File ini isinya tanggal 26 Sep - 25 Okt 2026, tapi kamu pilih periode 26 Okt - 25 Nov 2026.");
    expect(html).toContain("Tetap lanjut");
    expect(html).toContain("Ubah pilihan");
    expect(html).toContain("bg-amber-50");
  });
  it("On Proses / sudah Tetap lanjut / periode sama -> tidak ada kotak kuning", () => {
    expect(render("ON_PROSES", "2026-11")).not.toContain("data-upload-warning");
    expect(render("UTAMA", "2026-11", true)).not.toContain("data-upload-warning");
    expect(render("UTAMA", "2026-10")).not.toContain("data-upload-warning");
  });
  it("jenis tanpa pilihan bawaan; dropdown memakai label rentang tanggal", () => {
    const html = render("", "2026-10");
    expect(html).not.toContain("checked");
    expect(html).toContain(">26 Sep - 25 Okt 2026</option>");
    expect(html).toContain("Laporan bulan apa");
  });
});

describe("periode otomatis dari isi file", () => {
  const xlsx = (rows: unknown[][], sheet = "Sheet1") => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), sheet);
    return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }));
  };
  it("pesanan: Waktu Pesanan Dibuat terbanyak; income: Tanggal Transaksi terbanyak", () => {
    const pesanan = xlsx([
      ["No. Pesanan", "Status Pesanan", "Waktu Pesanan Dibuat"],
      ["A", "Selesai", "2026-10-01 10:00"],
      ["B", "Selesai", "2026-10-20 10:00"],
      ["C", "Selesai", "2026-10-27 10:00"], // periode berikutnya (cut-off 25)
    ]);
    expect(dominantPeriodMonth(periodDatesFromBuffer(pesanan, "pesanan"), 25)).toBe("2026-10");
    const income = xlsx(
      [
        ["Tanggal Transaksi", "No. Pesanan", "Jumlah"],
        ["2026-10-26 00:30", "A", 1],
        ["2026-11-10 10:00", "B", 1],
        ["2026-10-25 23:59", "C", 1],
      ],
      "Transaction Report"
    );
    expect(dominantPeriodMonth(periodDatesFromBuffer(income, "income"), 25)).toBe("2026-11");
  });
  it("tanggal teks dibaca WIB (25 Okt 23:59 WIB masih periode Okt)", () => {
    expect(toDateWib("2026-10-25 23:59")?.toISOString()).toBe("2026-10-25T16:59:00.000Z");
    expect(toDateWib("25/10/2026 23:59")?.toISOString()).toBe("2026-10-25T16:59:00.000Z");
    expect(toDateWib("bukan tanggal")).toBeNull();
  });
  it("auto pilih dari file pertama yang punya periode; daftar memuat periode terdeteksi di luar 12 terbaru", () => {
    expect(autoPeriodMonth([{ name: "x", detectedMonth: null }, ...FILES])).toBe("2026-10");
    const opts = periodMonthOptions("2026-12", 12, ["2024-03"]);
    expect(opts[0]).toBe("2026-12");
    expect(opts).toHaveLength(13);
    expect(opts[opts.length - 1]).toBe("2024-03");
  });
  it("ringkasan hasil: label + periode; data tanpa label -> null", () => {
    expect(uploadLabelSummary("UTAMA", "2026-09-26_2026-10-25")).toBe("Utama · 26 Sep - 25 Okt 2026");
    expect(uploadLabelSummary(null, null)).toBeNull();
  });
});
