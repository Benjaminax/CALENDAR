export interface TimingTemplateConfig {
  startTime: string; // "HH:MM" 24-hour format, e.g. "08:00"
  periodsPerDay: number; // e.g. 9
  periodDurationMinutes: number; // e.g. 60
  breakMinutes: number; // e.g. 10
}

export const DEFAULT_TIMING_TEMPLATE: TimingTemplateConfig = {
  startTime: "08:00",
  periodsPerDay: 9,
  periodDurationMinutes: 60,
  breakMinutes: 10,
};

export interface ComputedTimingGrid {
  slots: string[]; // ["08:00 - 09:00", ...]
  startTimes: [number, number][]; // [[8, 0], ...]
  endTimes: [number, number][]; // [[9, 0], ...]
  config: TimingTemplateConfig;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function sanitizeTimingConfig(
  raw?: Partial<TimingTemplateConfig> | null,
): TimingTemplateConfig {
  const startStr =
    typeof raw?.startTime === "string" && /^\d{1,2}:\d{2}$/.test(raw.startTime.trim())
      ? raw.startTime.trim()
      : DEFAULT_TIMING_TEMPLATE.startTime;

  const [rawH, rawM] = startStr.split(":").map((v) => parseInt(v, 10));
  const h = Number.isFinite(rawH) ? Math.max(0, Math.min(23, rawH)) : 8;
  const m = Number.isFinite(rawM) ? Math.max(0, Math.min(59, rawM)) : 0;

  const periodsPerDay = Number.isFinite(Number(raw?.periodsPerDay))
    ? Math.max(1, Math.min(16, Math.round(Number(raw?.periodsPerDay))))
    : DEFAULT_TIMING_TEMPLATE.periodsPerDay;

  const periodDurationMinutes = Number.isFinite(Number(raw?.periodDurationMinutes))
    ? Math.max(15, Math.min(180, Math.round(Number(raw?.periodDurationMinutes))))
    : DEFAULT_TIMING_TEMPLATE.periodDurationMinutes;

  const breakMinutes = Number.isFinite(Number(raw?.breakMinutes))
    ? Math.max(0, Math.min(60, Math.round(Number(raw?.breakMinutes))))
    : DEFAULT_TIMING_TEMPLATE.breakMinutes;

  return {
    startTime: `${pad2(h)}:${pad2(m)}`,
    periodsPerDay,
    periodDurationMinutes,
    breakMinutes,
  };
}

export function computeTimingGrid(raw?: Partial<TimingTemplateConfig> | null): ComputedTimingGrid {
  const config = sanitizeTimingConfig(raw);
  const [startH, startM] = config.startTime.split(":").map((v) => parseInt(v, 10));
  const baseMinutes = startH * 60 + startM;

  const slots: string[] = [];
  const startTimes: [number, number][] = [];
  const endTimes: [number, number][] = [];

  for (let i = 0; i < config.periodsPerDay; i++) {
    const sMin = (baseMinutes + i * (config.periodDurationMinutes + config.breakMinutes)) % (24 * 60);
    const eMin = (sMin + config.periodDurationMinutes) % (24 * 60);
    const sh = Math.floor(sMin / 60);
    const sm = sMin % 60;
    const eh = Math.floor(eMin / 60);
    const em = eMin % 60;

    slots.push(`${pad2(sh)}:${pad2(sm)} - ${pad2(eh)}:${pad2(em)}`);
    startTimes.push([sh, sm]);
    endTimes.push([eh, em]);
  }

  return { slots, startTimes, endTimes, config };
}

let activeGrid: ComputedTimingGrid = computeTimingGrid(DEFAULT_TIMING_TEMPLATE);

export function setActiveTimingTemplate(config: TimingTemplateConfig): ComputedTimingGrid {
  activeGrid = computeTimingGrid(config);
  return activeGrid;
}

export function getActiveTimingGrid(): ComputedTimingGrid {
  return activeGrid;
}

export function getActiveTimeSlots(): string[] {
  return activeGrid.slots;
}
