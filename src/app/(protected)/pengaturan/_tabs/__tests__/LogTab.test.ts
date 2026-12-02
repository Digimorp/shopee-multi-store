import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LogTextCell } from "../LogTab";

// T-013 batch 28 B: kolom Data/Alasan Log Aktivitas tidak lagi dipotong satu baris.
describe("LogTextCell", () => {
  const long = "Pesanan 2410250001ABCDE · Kaos Polos Hitam XL (varian: Hitam, XL) · alasan panjang sekali";
  it("teks penuh ada di sel + tooltip; dibungkus maks 2 baris, tanpa truncate satu baris", () => {
    const h = renderToStaticMarkup(createElement(LogTextCell, { text: long }));
    expect(h).toContain(`title="${long}"`);
    expect(h).toContain(`>${long}</span>`);
    expect(h).toContain("line-clamp-2");
    expect(h).toContain("break-words");
    expect(h).not.toContain("truncate");
    expect(h).not.toContain("max-w-[160px]");
  });
  it("kosong -> tanda —", () => {
    expect(renderToStaticMarkup(createElement(LogTextCell, { text: null }))).toContain("—");
  });
});
