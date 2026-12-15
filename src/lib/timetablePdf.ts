import type { jsPDF } from "jspdf";
import type { TimetableEvent } from "../App";

export interface VectorTimetablePdfData {
  title: string;
  subtitle: string;
  events: TimetableEvent[];
  timeSlots: string[];
  includeSaturday: boolean;
}

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function splitCellLines(
  pdf: jsPDF,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const cleaned = text.trim();
  if (!cleaned) return [];
  const wrapped = pdf.splitTextToSize(cleaned, Math.max(8, maxWidth)) as string[];
  if (wrapped.length <= maxLines) return wrapped;
  const sliced = wrapped.slice(0, maxLines);
  const last = sliced[maxLines - 1] ?? "";
  sliced[maxLines - 1] = last.length > 3 ? `${last.slice(0, -1)}…` : `${last}…`;
  return sliced;
}

export function renderVectorTimetablePdf(pdf: jsPDF, data: VectorTimetablePdfData): void {
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 10;
  const availWidth = pageWidth - margin * 2;
  const numDays = data.includeSaturday ? 6 : 5;
  const slots = data.timeSlots.length > 0 ? data.timeSlots : ["08:00 - 09:00"];

  // Header block
  pdf.setTextColor(17, 17, 17);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(12);
  const titleLines = splitCellLines(
    pdf,
    data.title || "Academic City University · Timetable",
    availWidth,
    1,
  );
  pdf.text(titleLines[0] || "Timetable", margin, margin + 5);

  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(8.5);
  pdf.setTextColor(90, 90, 90);
  const subtitleLines = splitCellLines(pdf, data.subtitle || "", availWidth, 1);
  if (subtitleLines[0]) {
    pdf.text(subtitleLines[0], margin, margin + 10);
  }

  const gridTop = margin + 14;
  const headerH = 8;
  const gridHeight = pageHeight - gridTop - margin;
  const slotH = Math.max(10, (gridHeight - headerH) / slots.length);
  const timeColW = 28;
  const dayColW = (availWidth - timeColW) / numDays;

  // Table header background
  pdf.setFillColor(245, 245, 245);
  pdf.setDrawColor(17, 17, 17);
  pdf.setLineWidth(0.3);
  pdf.rect(margin, gridTop, availWidth, headerH, "FD");

  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(8);
  pdf.setTextColor(17, 17, 17);
  pdf.text("Time", margin + 2, gridTop + 5.2);

  for (let d = 0; d < numDays; d++) {
    const colX = margin + timeColW + d * dayColW;
    pdf.line(colX, gridTop, colX, gridTop + headerH + slots.length * slotH);
    pdf.text(WEEKDAYS[d], colX + dayColW / 2, gridTop + 5.2, { align: "center" });
  }

  // Outer border & period rows
  const totalGridH = headerH + slots.length * slotH;
  pdf.rect(margin, gridTop, availWidth, totalGridH);

  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(7.5);
  for (let s = 0; s < slots.length; s++) {
    const rowY = gridTop + headerH + s * slotH;
    pdf.setDrawColor(210, 210, 210);
    pdf.line(margin, rowY, margin + availWidth, rowY);
    pdf.setTextColor(50, 50, 50);
    pdf.text(slots[s], margin + 2, rowY + slotH / 2 + 1.5);
  }
  // Re-stroke day divider lines over light horizontal lines
  pdf.setDrawColor(17, 17, 17);
  pdf.line(margin + timeColW, gridTop, margin + timeColW, gridTop + totalGridH);

  // Place scheduled events (handling concurrent blocks in the same day/slot cleanly)
  for (let d = 0; d < numDays; d++) {
    const dayEvents = data.events
      .filter((ev) => ev.day === d && ev.start >= 0 && ev.start < slots.length)
      .sort((a, b) => a.start - b.start || a.code.localeCompare(b.code));

    dayEvents.forEach((ev) => {
      const concurrent = dayEvents.filter(
        (other) =>
          other.start < ev.start + (ev.span || 1) &&
          ev.start < other.start + (other.span || 1),
      );
      const laneIdx = Math.max(0, concurrent.indexOf(ev));
      const laneCount = Math.max(1, concurrent.length);

      const startSlot = Math.max(0, Math.min(slots.length - 1, ev.start));
      const span = Math.max(1, Math.min(slots.length - startSlot, ev.span || 1));

      const blockW = (dayColW - 1.5) / laneCount;
      const blockX = margin + timeColW + d * dayColW + 0.75 + laneIdx * blockW;
      const blockY = gridTop + headerH + startSlot * slotH + 0.75;
      const blockH = span * slotH - 1.5;

      pdf.setFillColor(250, 250, 250);
      pdf.setDrawColor(17, 17, 17);
      pdf.setLineWidth(0.25);
      pdf.rect(blockX, blockY, Math.max(6, blockW - 0.5), Math.max(6, blockH), "FD");

      const textMaxW = Math.max(6, blockW - 3);
      let cursorY = blockY + 3.4;

      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(7.5);
      pdf.setTextColor(176, 38, 34);
      const codeLabel = ev.group ? `${ev.code} (${ev.group})` : ev.code;
      const codeLines = splitCellLines(pdf, codeLabel, textMaxW, 1);
      if (codeLines[0]) {
        pdf.text(codeLines[0], blockX + 1.5, cursorY);
        cursorY += 3;
      }

      if (cursorY + 2.5 < blockY + blockH) {
        pdf.setFont("helvetica", "bold");
        pdf.setFontSize(6.8);
        pdf.setTextColor(17, 17, 17);
        const titleCellLines = splitCellLines(
          pdf,
          ev.title,
          textMaxW,
          span > 1 ? 2 : 1,
        );
        for (const line of titleCellLines) {
          if (cursorY + 1.5 > blockY + blockH) break;
          pdf.text(line, blockX + 1.5, cursorY);
          cursorY += 2.8;
        }
      }

      const roomText = ev.onlineMeeting ? "Online Meeting" : ev.room;
      if (roomText && cursorY + 2 < blockY + blockH) {
        pdf.setFont("helvetica", "bold");
        pdf.setFontSize(6.5);
        pdf.setTextColor(30, 30, 30);
        const roomLines = splitCellLines(pdf, roomText, textMaxW, 1);
        if (roomLines[0]) {
          pdf.text(roomLines[0], blockX + 1.5, cursorY);
          cursorY += 2.6;
        }
      }

      if (ev.person && cursorY + 2 < blockY + blockH) {
        pdf.setFont("helvetica", "normal");
        pdf.setFontSize(6.2);
        pdf.setTextColor(80, 80, 80);
        const personLines = splitCellLines(pdf, ev.person, textMaxW, 1);
        if (personLines[0]) {
          pdf.text(personLines[0], blockX + 1.5, cursorY);
        }
      }
    });
  }
}

export async function generateTimetablePdfBlob({
  element,
  renderCanvas,
  fallbackData,
}: {
  element: HTMLElement | null;
  renderCanvas?: (el: HTMLElement) => Promise<HTMLCanvasElement>;
  fallbackData: VectorTimetablePdfData;
}): Promise<Blob> {
  const { jsPDF: JsPDF } = await import("jspdf");
  const pdf = new JsPDF({ orientation: "landscape", unit: "mm", format: "a4", compress: true });

  let renderedViaCanvas = false;
  if (element && renderCanvas) {
    try {
      const canvas = await renderCanvas(element);
      if (canvas.width > 0 && canvas.height > 0) {
        const dataUrl = canvas.toDataURL("image/png");
        if (dataUrl.startsWith("data:image/png") && dataUrl.length > 100) {
          const pageWidth = pdf.internal.pageSize.getWidth();
          const pageHeight = pdf.internal.pageSize.getHeight();
          const margin = 8;
          const availWidth = pageWidth - margin * 2;
          const availHeight = pageHeight - margin * 2;
          const scale = Math.min(availWidth / canvas.width, availHeight / canvas.height);
          const width = canvas.width * scale;
          const height = canvas.height * scale;

          pdf.addImage(
            dataUrl,
            "PNG",
            (pageWidth - width) / 2,
            (pageHeight - height) / 2,
            width,
            height,
          );
          renderedViaCanvas = true;
        }
      }
    } catch (error) {
      console.warn("Canvas PDF snapshot failed, using vector PDF renderer instead:", error);
    }
  }

  if (!renderedViaCanvas) {
    renderVectorTimetablePdf(pdf, fallbackData);
  }

  return pdf.output("blob");
}
