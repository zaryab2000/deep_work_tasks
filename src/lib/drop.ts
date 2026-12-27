/** Works out where a dragged row lands in a sectioned, nested list. */
export interface Row {
  id: string;
  depth: number;
  sectionId: string | null;
  parentId: string | null;
  order: number;
  header?: boolean;
}

export interface Drop { sectionId: string | null; parentId: string | null; order: number; depth: number }

export const INDENT = 28;

export function projectDrop(rows: Row[], activeId: string, overId: string, offsetX: number): Drop | null {
  const active = rows.find((r) => r.id === activeId);
  if (!active) return null;
  // The dragged row's own sub-tasks travel with it, so they are not landing spots.
  const from = rows.indexOf(active);
  let end = from + 1;
  while (end < rows.length && !rows[end].header && rows[end].depth > active.depth) end++;
  const inside = new Set(rows.slice(from + 1, end).map((r) => r.id));
  if (inside.has(overId)) overId = activeId;
  const list = rows.filter((r) => !inside.has(r.id));
  const oldIndex = list.findIndex((r) => r.id === activeId);
  let newIndex = list.findIndex((r) => r.id === overId);
  if (newIndex < 0) return null;
  // Dropping on a heading puts the row under it, whichever direction it came from.
  if (list[newIndex].header && newIndex < oldIndex) newIndex += 1;

  const moved = [...list];
  moved.splice(oldIndex, 1);
  moved.splice(newIndex, 0, active);

  let sectionId: string | null = null;
  for (let i = newIndex - 1; i >= 0; i--) {
    if (moved[i].header) { sectionId = moved[i].sectionId; break; }
  }
  const prev = moved[newIndex - 1];
  const next = moved[newIndex + 1];
  const max = prev && !prev.header ? prev.depth + 1 : 0;
  const min = next && !next.header ? next.depth : 0;
  const depth = Math.max(Math.min(active.depth + Math.round(offsetX / INDENT), max), Math.min(min, max));

  let parentId: string | null = null;
  if (depth > 0) {
    for (let i = newIndex - 1; i >= 0 && !moved[i].header; i--) {
      if (moved[i].depth === depth - 1) { parentId = moved[i].id; break; }
    }
  }
  // Order sits between the nearest siblings above and below.
  let before: number | undefined;
  let after: number | undefined;
  for (let i = newIndex - 1; i >= 0 && !moved[i].header && moved[i].depth >= depth; i--) {
    if (moved[i].depth === depth) { before = moved[i].order; break; }
  }
  for (let i = newIndex + 1; i < moved.length && !moved[i].header && moved[i].depth >= depth; i++) {
    if (moved[i].depth === depth) { after = moved[i].order; break; }
  }
  const order = before === undefined && after === undefined ? 1
    : before === undefined ? after! - 1
    : after === undefined ? before + 1
    : (before + after) / 2;
  return { sectionId, parentId, order, depth };
}
