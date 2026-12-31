import type {ConstructionDefinition} from '@projective3d/contracts';
import {renamedDefinitions,type ConstructionDocument} from '@projective3d/document';

export interface BatchRenameEntry {
  readonly id: string;
  readonly oldName: string;
  readonly newName: string;
  readonly changed: boolean;
  readonly error?: string;
}

export interface BatchRenamePreview {
  readonly entries: readonly BatchRenameEntry[];
  readonly templateError?: string;
  readonly hasConflicts: boolean;
  readonly hasChanges: boolean;
}

function formatIndex(value: number, width: number): string {
  const text = String(value);
  return width > 0 ? text.padStart(width, '0') : text;
}

function parseRangeBounds(startStr: string, endStr: string, needed: number): {
  start: number;
  step: number;
  width: number;
  error?: string;
} {
  const start = Number.parseInt(startStr, 10);
  const end = Number.parseInt(endStr, 10);
  const step = end >= start ? 1 : -1;
  const count = Math.abs(end - start) + 1;
  const width = startStr.length > 1 && startStr.startsWith('0') ? startStr.length : 0;
  if (count < needed) {
    return {
      start,
      step,
      width,
      error: `模板范围仅有 ${count} 项, 少于所选 ${needed} 个对象`
    };
  }
  return {start, step, width};
}

const braceRangePattern = /\{(\d+)\.\.(\d+)\}/;
const repeatedPrefixRangePattern = /^([^.]*?)(\d+)([^\d.]*)\.\.\1(\d+)\3$/;
const inlineRangePattern = /^([^.]*?)(\d+)\.\.(\d+)([^\d.]*)$/;

export function parseBatchRenameTemplate(
  template: string,
  targets: readonly Pick<ConstructionDefinition, 'id' | 'name'>[]
): {names?: readonly string[]; error?: string} {
  const raw = template.trim();
  if (!raw || !targets.length) return {};

  const lower = raw.toLowerCase();
  if (lower.startsWith('append:')) {
    const suffix = raw.slice(7);
    if (!suffix) return {error: '请输入要追加的后缀'};
    return {names: targets.map(t => t.name + suffix)};
  }
  if (lower.startsWith('prepend:')) {
    const prefix = raw.slice(8);
    if (!prefix) return {error: '请输入要添加的前缀'};
    return {names: targets.map(t => prefix + t.name)};
  }
  if (raw.startsWith('+') && raw.length > 1 && !raw.includes('{name}') && !raw.includes('..')) {
    const suffix = raw.slice(1);
    return {names: targets.map(t => t.name + suffix)};
  }

  const braceMatch = braceRangePattern.exec(raw);
  if (braceMatch || raw.includes('{name}') || raw.includes('{i}')) {
    let range: ReturnType<typeof parseRangeBounds> | undefined;
    if (braceMatch) {
      range = parseRangeBounds(braceMatch[1], braceMatch[2], targets.length);
      if (range.error) return {error: range.error};
    }
    const names = targets.map((t, k) => {
      let next = raw.replaceAll('{name}', t.name).replaceAll('{i}', String(k + 1));
      if (range) {
        const value = formatIndex(range.start + k * range.step, range.width);
        next = next.replace(braceRangePattern, value);
      }
      return next;
    });
    return {names};
  }

  const repeatedMatch = repeatedPrefixRangePattern.exec(raw);
  if (repeatedMatch) {
    const [, prefix, startStr, suffix, endStr] = repeatedMatch;
    const range = parseRangeBounds(startStr, endStr, targets.length);
    if (range.error) return {error: range.error};
    return {
      names: targets.map((_, k) => prefix + formatIndex(range.start + k * range.step, range.width) + suffix)
    };
  }

  const inlineMatch = inlineRangePattern.exec(raw);
  if (inlineMatch) {
    const [, prefix, startStr, endStr, suffix] = inlineMatch;
    const range = parseRangeBounds(startStr, endStr, targets.length);
    if (range.error) return {error: range.error};
    return {
      names: targets.map((_, k) => prefix + formatIndex(range.start + k * range.step, range.width) + suffix)
    };
  }

  return {names: targets.map(() => raw)};
}

function prepareBatchRename(
  definitions: readonly ConstructionDefinition[],
  targetIds: readonly string[],
  template: string,
  frameId?: string
): BatchRenamePreview & {next?: readonly ConstructionDefinition[]} {
  const byId = new Map(definitions.map(d => [d.id, d]));
  const seen = new Set<string>();
  const targets: ConstructionDefinition[] = [];
  for (const id of targetIds) {
    if (seen.has(id)) continue;
    const def = byId.get(id);
    if (def && !def.internal) {
      seen.add(id);
      targets.push(def);
    }
  }
  if (!targets.length) {
    return {entries: [], hasConflicts: false, hasChanges: false};
  }

  const parsed = parseBatchRenameTemplate(template, targets);
  if (parsed.error || !parsed.names) {
    return {
      entries: targets.map(t => ({id: t.id, oldName: t.name, newName: t.name, changed: false})),
      templateError: parsed.error,
      hasConflicts: !!parsed.error,
      hasChanges: false
    };
  }

  const externalNames = new Set<string>();
  for (const d of definitions) {
    if (!d.internal && !seen.has(d.id) && d.name.trim()) externalNames.add(d.name);
  }

  const trimmed = parsed.names.map(name => name.trim());
  const counts = new Map<string, number>();
  for (const name of trimmed) {
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }

  const entries: BatchRenameEntry[] = targets.map((t, i) => {
    const next = trimmed[i];
    let error: string | undefined;
    if (!next) error = '名称不能为空';
    else if (next.length > 4096) error = '对象名称最多 4096 个字符';
    else if (t.kind === 'scalar' && next === 'e') error = 'e 是自然常数, 请使用其他名称';
    else if (t.kind === 'scalar' && next === 'pi') error = 'pi 是圆周率, 请使用其他名称';
    else if (externalNames.has(next)) error = `名称 "${next}" 已被其他对象使用`;
    else if ((counts.get(next) ?? 0) > 1) error = `批量结果中存在重复名称 "${next}"`;
    return {
      id: t.id,
      oldName: t.name,
      newName: next,
      changed: next !== t.name,
      ...(error && {error})
    };
  });

  const hasConflicts = entries.some(e => !!e.error);
  const changes = new Map(entries.filter(e => e.changed).map(e => [e.id, e.newName]));
  if (hasConflicts || !changes.size) return {entries, hasConflicts, hasChanges: changes.size > 0};

  // Simulate the entire rename before committing. A named edge can still
  // reserve a structural path that does not occur in the literal names.
  let next: readonly ConstructionDefinition[];
  try {
    next = renamedDefinitions(definitions, changes, frameId);
  } catch (failure) {
    return {entries, hasConflicts: true, hasChanges: true,
      templateError: failure instanceof Error ? failure.message : '无法批量重命名'};
  }
  // Automatic members follow a renamed host outside the template range.
  for (const d of next) {
    const old = byId.get(d.id);
    if (!seen.has(d.id) && old && !d.internal && d.name !== old.name) {
      entries.push({id: d.id, oldName: old.name, newName: d.name, changed: true});
    }
  }
  return {entries, hasConflicts: false, hasChanges: true, next};
}

export function previewBatchRename(
  definitions: readonly ConstructionDefinition[],
  targetIds: readonly string[],
  template: string,
  frameId?: string
): BatchRenamePreview {
  const {next: _, ...preview} = prepareBatchRename(definitions, targetIds, template, frameId);
  return preview;
}

export function applyBatchRename(
  doc: Pick<ConstructionDocument, 'definitions' | 'frameId' | 'replace'>,
  targetIds: readonly string[],
  template: string
): BatchRenamePreview {
  const {next, ...preview} = prepareBatchRename(doc.definitions, targetIds, template, doc.frameId);
  if (preview.templateError) throw new Error(preview.templateError);
  if (preview.hasConflicts) {
    throw new Error(preview.entries.find(e => e.error)?.error ?? '存在名称冲突');
  }
  if (next) doc.replace(next);
  return preview;
}
