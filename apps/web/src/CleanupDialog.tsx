import {useLayoutEffect,useMemo,useRef,useState} from 'react';
import {objectColors} from '@projective3d/basic';
import {inheritedStyleFor,type SessionState} from '@projective3d/document';
import {Formula} from './Formula';
import {Icon} from './Icon';
import {ObjectGlyph} from './ObjectGlyph';
import {objectGlyphType,objectTypeName} from './objectTypes';
import {previewCleanupCascade,scanDanglingAuxiliary} from './projectCleanup';
import './cleanupDialog.css';

export interface CleanupDialogProps {
  readonly state: Pick<SessionState, 'definitions' | 'results' | 'defaultStyles' | 'frameId' | 'pageTexts' | 'collections'>;
  readonly names: ReadonlyMap<string, string>;
  readonly algebraProtectedIds?: ReadonlySet<string>;
  readonly disabled?: boolean;
  onConfirm(ids: readonly string[]): void;
  close(): void;
}

export function CleanupDialog({state, names, algebraProtectedIds, disabled = false, onConfirm, close}: CleanupDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const byId = useMemo(() => new Map(state.definitions.map(d => [d.id, d])), [state.definitions]);
  const candidates = useMemo(() => scanDanglingAuxiliary({
    definitions: state.definitions,
    frameId: state.frameId,
    pageTexts: state.pageTexts,
    collections: state.collections,
    extraProtectedIds: algebraProtectedIds
  }), [state.definitions, state.frameId, state.pageTexts, state.collections, algebraProtectedIds]);
  const [checked, setChecked] = useState<readonly string[]>(() => candidates.map(c => c.definition.id));
  const [error, warn] = useState('');

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  const checkedSet = useMemo(() => new Set(checked), [checked]);
  const cascade = useMemo(
    () => previewCleanupCascade(state.definitions, checked),
    [state.definitions, checked]
  );
  const cascadedSet = useMemo(() => new Set(cascade.cascadedIds), [cascade.cascadedIds]);
  const cascadedNames = useMemo(
    () => cascade.cascadedIds.map(id => names.get(id) ?? byId.get(id)?.name ?? id),
    [cascade.cascadedIds, names, byId]
  );

  const allChecked = candidates.length > 0 && checked.length === candidates.length;
  const toggleOne = (id: string, next: boolean) => {
    warn('');
    setChecked(prev => next ? (prev.includes(id) ? prev : [...prev, id]) : prev.filter(item => item !== id));
  };

  return <dialog className="cleanup-dialog" ref={ref} aria-modal="true" aria-label="清理悬空辅助对象"
    onCancel={e => { e.preventDefault(); close(); }}>
    <form onSubmit={e => {
      e.preventDefault();
      if (!checked.length) return;
      try {
        onConfirm(checked);
        close();
      } catch (failure) {
        warn(failure instanceof Error ? failure.message : '无法清理对象');
      }
    }}>
      <header>
        <Icon name="broom" size={17}/>清理悬空辅助对象
        <button type="button" className="icon-button" aria-label="关闭清理窗口" onClick={close}>
          <Icon name="close" size={16}/>
        </button>
      </header>
      {candidates.length > 0 && <div className="cleanup-actions">
        <button type="button" disabled={disabled || allChecked}
          onClick={() => { warn(''); setChecked(candidates.map(c => c.definition.id)); }}>全选</button>
        <button type="button" disabled={disabled || !checked.length}
          onClick={() => { warn(''); setChecked([]); }}>全不选</button>
      </div>}
      <div className="cleanup-list" role="group" aria-label="悬空辅助对象列表">
        {candidates.map(({definition: d}) => {
          const result = state.results.get(d.id);
          const color = d.appearance?.color ?? inheritedStyleFor(state.defaultStyles, d, byId)?.color ?? objectColors[d.kind];
          const label = names.get(d.id) ?? d.name;
          const isChecked = checkedSet.has(d.id);
          const isCascaded = !isChecked && cascadedSet.has(d.id);
          return <label key={d.id} className="cleanup-row"
            data-checked={isChecked || undefined} data-cascaded={isCascaded || undefined}>
            <input type="checkbox" aria-label={'选择清理 ' + label} checked={isChecked} disabled={disabled}
              onChange={e => toggleOne(d.id, e.target.checked)}/>
            <ObjectGlyph kind={objectGlyphType(d, result)} color={color}/>
            <span className="object-name"><Formula>{label}</Formula></span>
            {isCascaded && <span className="cleanup-cascade-tag">级联删除</span>}
            <span className="member-kind">{objectTypeName(d, result)}</span>
          </label>;
        })}
        {!candidates.length && <div className="cleanup-empty">当前工程没有可清理的悬空辅助对象</div>}
      </div>
      {cascadedNames.length > 0 && <div className="cleanup-note" role="status">
        含级联删除: {cascadedNames.join(', ')}
      </div>}
      {error && <div className="cleanup-note" role="alert">{error}</div>}
      <footer>
        <button type="button" onClick={close}>取消</button>
        <button type="submit" className="apply-button" disabled={disabled || !checked.length}>清理所选</button>
      </footer>
    </form>
  </dialog>;
}
