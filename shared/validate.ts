import { DEFAULTS } from './snapshot';
import type { Collection } from './types';

const textOrNull = (v: unknown) => v === null || typeof v === 'string';

function goodRecurrence(v: unknown) {
  if (v === null) return true;
  if (typeof v !== 'object') return false;
  const r = v as { every?: unknown; unit?: unknown; days?: unknown };
  return Number.isInteger(r.every) && (r.every as number) >= 1 && (r.every as number) <= 999
    && ['day', 'weekday', 'week', 'month', 'year'].includes(r.unit as string)
    && (r.days === undefined || (Array.isArray(r.days) && r.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)));
}

/** Fields whose default is null, so the default says nothing about their type. */
const NULLABLE: Record<string, (v: unknown) => boolean> = {
  sectionId: textOrNull, parentId: textOrNull, due: textOrNull, time: textOrNull, deadline: textOrNull, plannedFor: textOrNull,
  completedAt: (v) => v === null || Number.isFinite(v),
  recurrence: goodRecurrence,
};

/**
 * True when a value has the wrong type for its field and would break the app if stored.
 * Unknown fields pass, so a newer version of the app can add its own.
 */
export function badField(c: Collection, key: string, value: unknown): boolean {
  if (key === 'deleted') return typeof value !== 'boolean';
  if (key === 'createdAt') return !Number.isFinite(value);
  const defaults = DEFAULTS[c] as Record<string, unknown>;
  if (!Object.hasOwn(defaults, key)) return false;
  const usual = defaults[key];
  if (usual === null) return NULLABLE[key] ? !NULLABLE[key](value) : false;
  if (Array.isArray(usual)) return !Array.isArray(value) || (key === 'labels' && value.some((x) => typeof x !== 'string'));
  if (key === 'priority') return ![1, 2, 3, 4].includes(value as number);
  return typeof value !== typeof usual || (typeof usual === 'number' && !Number.isFinite(value));
}
