import {useLayoutEffect,useMemo,useRef,useState} from 'react';
import {objectColors} from '@projective3d/basic';
import {inheritedStyleFor,type SessionState} from '@projective3d/document';
import {previewBatchRename} from './batchRename';
import {templateSuggestion} from './nameSuggestions';
import {Formula} from './Formula';
import {Icon} from './Icon';
import {ObjectGlyph} from './ObjectGlyph';
import {objectGlyphType} from './objectTypes';
import './batchRenameDialog.css';

export interface BatchRenameDialogProps {
  readonly state: Pick<SessionState, 'definitions' | 'results' | 'defaultStyles' | 'frameId'>;
  readonly targetIds: readonly string[];
  readonly names: ReadonlyMap<string, string>;
  readonly disabled?: boolean;
  onApply(template: string): void;
  close(): void;
}

export function BatchRenameDialog({state, targetIds, names, disabled = false, onApply, close}: BatchRenameDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [template, setTemplate] = useState('');
  const [error, warn] = useState('');
  const byId = useMemo(() => new Map(state.definitions.map(d => [d.id, d])), [state.definitions]);
  const preview = useMemo(
    () => previewBatchRename(state.definitions, targetIds, template, state.frameId),
    [state.definitions, targetIds, template, state.frameId]
  );
  const candidate = useMemo(() => {
    const value = templateSuggestion(template);
    if (!value) return;
    const next = previewBatchRename(state.definitions, targetIds, value, state.frameId);
    if (next.hasChanges && !next.hasConflicts) return value;
  }, [state.definitions, targetIds, template, state.frameId]);

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    field.current?.focus();
    return () => dialog.close();
  }, []);

  const firstError = error || preview.templateError || preview.entries.find(e => e.error)?.error || '';

  return <dialog className="batch-rename-dialog" ref={ref} aria-modal="true" aria-label="批量重命名"
    onCancel={e => { e.preventDefault(); close(); }}>
    <form onSubmit={e => {
      e.preventDefault();
      if (disabled || !preview.hasChanges || preview.hasConflicts) return;
      try {
        onApply(template);
        close();
      } catch (failure) {
        warn(failure instanceof Error ? failure.message : '无法批量重命名');
      }
    }}>
      <header>
        <Icon name="edit" size={17}/>批量重命名
        <button type="button" className="icon-button" aria-label="关闭批量重命名" onClick={close}>
          <Icon name="close" size={16}/>
        </button>
      </header>
      <label className="batch-rename-field">
        模板
        <input ref={field} value={template} aria-label="重命名模板"
          placeholder="M_{1..6} / P_1..P_4 / +' / {name}'"
          autoComplete="off" disabled={disabled}
          onChange={e => { setTemplate(e.target.value); warn(''); }}/>
      </label>
      {candidate && <button type="button" className="template-suggestion" disabled={disabled}
        onClick={() => { setTemplate(candidate); warn(''); field.current?.focus(); }}>
        使用 {candidate}
      </button>}
      <div className="batch-rename-preview">
        <table className="batch-rename-table" aria-label="重命名预览">
          <thead>
            <tr>
              <th>原名称</th>
              <th aria-hidden="true"/>
              <th>新名称</th>
            </tr>
          </thead>
          <tbody>
            {preview.entries.map(entry => {
              const d = byId.get(entry.id);
              const result = d && state.results.get(d.id);
              const color = d ? (d.appearance?.color ?? inheritedStyleFor(state.defaultStyles, d, byId)?.color ?? objectColors[d.kind]) : 'currentColor';
              const displayOld = names.get(entry.id) ?? entry.oldName;
              return <tr key={entry.id} data-error={entry.error ? 'true' : undefined}>
                <td>
                  <span className="batch-rename-cell">
                    {d && <ObjectGlyph kind={objectGlyphType(d, result)} color={color}/>}
                    <Formula>{displayOld}</Formula>
                  </span>
                </td>
                <td className="batch-rename-arrow" aria-hidden="true">-&gt;</td>
                <td>
                  {entry.newName ? <Formula>{entry.newName}</Formula> : <span className="batch-rename-error">-</span>}
                </td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>
      {firstError && <div role="alert">{firstError}</div>}
      <footer>
        <button type="button" onClick={close}>取消</button>
        <button type="submit" className="apply-button"
          disabled={disabled || !preview.hasChanges || preview.hasConflicts}>应用</button>
      </footer>
    </form>
  </dialog>;
}
