import type {ConstructionDefinition} from '@projective3d/contracts';
import type {ConstructionDocument,ObjectCollection,PageText} from '@projective3d/document';
import {DependencyGraph} from '@projective3d/graph';
import {drawingKeys,type FormulaRow} from './algebraDocument.ts';

export interface CleanupScanInput {
  readonly definitions: readonly ConstructionDefinition[];
  readonly frameId?: string;
  readonly pageTexts?: readonly Pick<PageText, 'references'>[];
  readonly collections?: readonly Pick<ObjectCollection, 'ids'>[];
  readonly algebraRows?: readonly FormulaRow[];
  readonly extraProtectedIds?: ReadonlySet<string> | readonly string[];
}

export interface CleanupCandidate {
  readonly definition: ConstructionDefinition;
  readonly isLeaf: boolean;
  readonly downstreamIds: readonly string[];
}

export interface CleanupCascadePreview {
  readonly selectedIds: readonly string[];
  readonly cascadedIds: readonly string[];
  readonly totalRemovedIds: readonly string[];
}

function collectRecipeRows(rows: readonly FormulaRow[], target: Set<string>): void {
  for (const row of rows) {
    if (row.bindings) {
      for (const key of drawingKeys) {
        const value = row.bindings[key];
        if (typeof value === 'string' && value) target.add(value);
      }
    }
    if (row.fixed) {
      for (const recipe of Object.values(row.fixed)) {
        if (recipe?.rows?.length) collectRecipeRows(recipe.rows, target);
      }
    }
  }
}

export function collectAlgebraReferencedIds(rows?: readonly FormulaRow[]): Set<string> {
  const ids = new Set<string>();
  if (rows?.length) collectRecipeRows(rows, ids);
  return ids;
}

export function collectAlgebraBookReferencedIds(book?: {
  readonly sheets: readonly {
    snapshot(): {readonly rows: readonly FormulaRow[]};
    readonly drawingMatrix?: string;
  }[];
}): Set<string> {
  const ids = new Set<string>();
  if (!book) return ids;
  for (const sheet of book.sheets) {
    collectRecipeRows(sheet.snapshot().rows, ids);
    if (sheet.drawingMatrix) ids.add(sheet.drawingMatrix);
  }
  return ids;
}

export function scanDanglingAuxiliary(input: CleanupScanInput): readonly CleanupCandidate[] {
  const {definitions, frameId, pageTexts, collections, algebraRows, extraProtectedIds} = input;
  if (!definitions.length) return [];
  const byId = new Map(definitions.map(d => [d.id, d]));
  const protectedIds = new Set<string>();
  const protect = (id?: string) => {
    if (id && byId.has(id)) protectedIds.add(id);
  };

  for (const d of definitions) {
    if (d.internal) {
      protectedIds.add(d.id);
      for (const parentId of d.inputs) protect(parentId);
    } else if (d.appearance?.visible !== false) {
      protectedIds.add(d.id);
    }
    if (d.parameters.inputMembers) {
      d.parameters.inputMembers.forEach((member, i) => {
        if (member) protect(d.inputs[i]);
      });
    }
  }

  protect(frameId);
  for (const text of pageTexts ?? []) {
    for (const ref of text.references ?? []) protect(ref.id);
  }
  for (const group of collections ?? []) {
    for (const id of group.ids) protect(id);
  }
  for (const id of collectAlgebraReferencedIds(algebraRows)) protect(id);
  if (extraProtectedIds) {
    for (const id of extraProtectedIds) protect(id);
  }

  // Propagate protection upstream so deleting any candidate can never
  // cascade-delete a visible or externally referenced object.
  const queue = [...protectedIds];
  for (let i = 0; i < queue.length; i++) {
    const def = byId.get(queue[i]);
    if (!def) continue;
    for (const parentId of def.inputs) {
      if (byId.has(parentId) && !protectedIds.has(parentId)) {
        protectedIds.add(parentId);
        queue.push(parentId);
      }
    }
  }

  const graph = new DependencyGraph(definitions);
  const candidates: CleanupCandidate[] = [];
  for (const d of definitions) {
    if (d.internal || protectedIds.has(d.id)) continue;
    const affected = graph.affected([d.id]);
    const downstreamIds = definitions
      .filter(other => other.id !== d.id && !other.internal && affected.has(other.id))
      .map(other => other.id);
    candidates.push({
      definition: d,
      isLeaf: downstreamIds.length === 0,
      downstreamIds
    });
  }
  return candidates;
}

export function previewCleanupCascade(
  definitions: readonly ConstructionDefinition[],
  selectedIds: readonly string[]
): CleanupCascadePreview {
  const live = new Set(definitions.filter(d => !d.internal).map(d => d.id));
  const uniqueSelected = [...new Set(selectedIds.filter(id => live.has(id)))];
  if (!uniqueSelected.length) {
    return {selectedIds: [], cascadedIds: [], totalRemovedIds: []};
  }
  const affected = new DependencyGraph(definitions).affected(uniqueSelected);
  const selectedSet = new Set(uniqueSelected);
  const totalRemovedIds = definitions
    .filter(d => !d.internal && affected.has(d.id))
    .map(d => d.id);
  const cascadedIds = totalRemovedIds.filter(id => !selectedSet.has(id));
  return {selectedIds: uniqueSelected, cascadedIds, totalRemovedIds};
}

export function applyCleanup(
  doc: Pick<ConstructionDocument, 'deleteMany'>,
  ids: readonly string[]
): void {
  if (!ids.length) return;
  doc.deleteMany(ids);
}
