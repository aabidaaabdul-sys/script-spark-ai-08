import type { jsPDF } from "jspdf";

/** Browser text shaping preserves native glyphs and RTL in image-backed PDF pages. */
export async function renderUnicodePdf(doc: jsPDF, text: string, rtl: boolean): Promise<void> {
  await document.fonts.ready;
  const canvas = document.createElement("canvas");
  canvas.width = 1275;
  canvas.height = 1650;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("PDF text rendering is unavailable in this browser.");
  const margin = 150;
  const lineHeight = 32;
  const width = canvas.width - 2 * margin;
  let y = margin;
  let first = true;
  const reset = () => {
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "black";
    context.font = '24px "Noto Sans Devanagari", "Noto Nastaliq Urdu", sans-serif';
    context.direction = rtl ? "rtl" : "ltr";
    context.textAlign = rtl ? "right" : "left";
    y = margin;
  };
  const flush = () => {
    if (!first) doc.addPage();
    first = false;
    doc.addImage(canvas.toDataURL("image/png"), "PNG", 0, 0, 8.5, 11);
  };
  reset();
  const line = (value: string) => {
    if (y + lineHeight > canvas.height - margin) { flush(); reset(); }
    context.fillText(value, rtl ? canvas.width - margin : margin, y);
    y += lineHeight;
  };
  for (const paragraph of text.split("\n")) {
    if (!paragraph) { line(""); continue; }
    let current = "";
    // Unicode code points rather than UTF-16 halves; browser shaping handles glyph clusters.
    for (const character of paragraph) {
      if (context.measureText(current + character).width > width && current) { line(current); current = ""; }
      current += character;
    }
    line(current);
  }
  flush();
}