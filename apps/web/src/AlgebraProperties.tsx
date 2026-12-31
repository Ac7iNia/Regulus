import {lazy,Suspense,useMemo,useState,useSyncExternalStore,type ReactNode} from 'react';
import type {AlgebraBook} from './algebraSheets';
import {algebraLabels,deleteAlgebra,editAlgebra,locateAlgebra} from './algebraObjectActions';
import {AlgebraGlyph,ValueLabel} from './AlgebraGlyph';
import {displayNotation,mathName} from './algebraNotation';
import {verification} from './algebraReview';
import {memberTool} from './algebraTree';
import {DependencyGraph,type DependencyNode} from './DependencyCanvas';
import {PropertyBookmarks,PropertyDetails,PropertyMemory,basicTab} from './PropertyBookmarks';
import {EditorHeader} from './ViewHeader';
import {Formula} from './Formula';
import {Icon} from './Icon';

const WorkspaceDependencies=lazy(()=>import('./WorkspaceDependencies').then(m=>({default:m.WorkspaceDependencies})));
const tabs=[basicTab,['construction','构造与依赖','dependencies']] as const;
const definitions=[] as const;
function ObjectDetails({book,reveal}:{book:AlgebraBook;reveal?:()=>void}){
  const sheet=book.active;
  useSyncExternalStore(sheet.subscribe,sheet.snapshot,sheet.snapshot);
  const scope=sheet.scope;
  const fixed=scope.objects.get(sheet.pinnedProperty??'');
  const object=fixed??scope.objects.get(sheet.selectedId??'');
  const [expanded,expand]=useState<string>();
  const {nodes,names}=useMemo(()=>{
    const names=new Map<string,string>();
    const nodes:DependencyNode[]=Array.from(scope.objects.values(),({id,name,value,row,type})=>{
      names.set(id,mathName(name));
      return {id,name,inputs:Object.values(row.bindings??{}).filter(id=>scope.objects.has(id)),typeLabel:algebraLabels[type],
        glyph:<AlgebraGlyph kind={value.homomorphism?'homomorphism':value.kind} tool={memberTool.get(type)} object size={16}/>};
    });
    return {names,nodes};
  },[scope]);
  const editing=!!sheet.snapshot().edit;
  const review=object&&verification(object.value);
  function locate(id:string){
    sheet.pinnedProperty=undefined;
    locateAlgebra(book,id);
  }
  return <section className="properties" aria-label="属性" onKeyDown={e=>{
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){
      e.preventDefault();if(e.shiftKey)sheet.redo();else sheet.undo();
    }
    e.stopPropagation();
  }}>
    <EditorHeader className="property-heading" fallback="属性">
      {object&&<>
        <Icon name="right" size={13}/>
        <AlgebraGlyph kind={object.value.homomorphism?'homomorphism':object.value.kind} tool={memberTool.get(object.type)} object size={16}/>
        <span className="object-name" title={object.name}><Formula>{mathName(object.name)}</Formula></span>
        <div className="card-actions">
          <button className="delete-object" aria-label={'删除 '+object.name} title="同时删除依赖对象, 可撤销" disabled={editing}
            onClick={()=>deleteAlgebra(book,object.id)}><Icon name="trash" size={15}/></button>
          <button className="pin" aria-label="固定属性" aria-pressed={!!fixed} title={fixed?'取消固定属性':'固定属性到 '+object.name}
            onClick={()=>{sheet.pinnedProperty=fixed?undefined:object.id;book.notify();}}><Icon name="pin" size={15}/></button>
        </div>
      </>}
    </EditorHeader>
    {object?<PropertyBookmarks identity={object.id} tabs={tabs} pinned={!!fixed} className="algebra-details">
      <section className="card-properties" id="properties-basic" aria-labelledby="tab-basic">
        <PropertyDetails name="section:basic" open className="property-group basic-section">
          <summary>基础信息</summary>
          <div className="prop-stack">
            <div className="prop-card prop-identity">
              <div className="property-row"><span>名称</span>
                <button className="name-field" disabled={editing} aria-label={'编辑定义 '+object.name} title="编辑定义"
                  onClick={()=>{reveal?.();editAlgebra(book,object);}}><Formula>{mathName(object.name)}</Formula><Icon name="edit" size={13}/></button>
              </div>
              <div className="property-row"><span>类型</span><div>{algebraLabels[object.value.homomorphism?'homomorphism':object.type]}</div></div>
              <div className="property-row"><span>工作表</span><div>{sheet.name}</div></div>
              <div className="property-row math-value"><span>定义</span><div><Formula>{displayNotation(object.row,scope)??object.row.draft.value}</Formula></div></div>
            </div>
            {(object.value.family!=='abstract'&&!object.value.formal||review||object.row.shared||object.row.fixed||object.value.detail)&&<div className="prop-card property-data">
              {object.value.family!=='abstract'&&!object.value.formal&&<div className="property-row math-value"><span>值</span><div><ValueLabel value={object.value} scope={scope}/></div></div>}
              {review&&<div className="property-row"><span>验证</span><div title={review.detail}>{review.label}</div></div>}
              {object.row.shared&&<div className="property-row"><span>范围</span><div>全局</div></div>}
              {object.row.fixed&&<div className="property-row"><span>固定来源</span><div>{object.row.draft.value}</div></div>}
              {object.value.detail&&<div className="property-row math-value"><span>关系</span><div><Formula>{object.value.detail}</Formula></div></div>}
            </div>}
          </div>
        </PropertyDetails>
      </section>
      <section className="card-properties" id="properties-construction" aria-labelledby="tab-construction">
        <PropertyDetails name="section:construction" open className="property-group">
          <summary>构造与依赖</summary>
          {object.row.link&&<div className="property-row"><span>全局来源</span><button onClick={()=>{
            const id=object.row.link!.id;
            const source=book.sheets.find(s=>s.snapshot().rows.some(r=>r.id===id&&r.shared));
            if(source){book.active=source;locateAlgebra(book,id);}
          }}>{scope.linked?.get(object.row.link.id)?.name}</button></div>}
          {object.value.frameId!==undefined&&<div className="property-row"><span>几何输入</span>
            <div><Formula>{String(object.value.pointName)}</Formula> | <Formula>{String(object.value.frameName)}</Formula></div>
          </div>}
          {typeof object.value.drawingName==='string'&&<div className="property-row"><span>几何输入</span>
            <div><Formula>{object.value.drawingName}</Formula></div>
          </div>}
          {Object.values(object.row.bindings??{}).filter(id=>scope.objects.has(id)).map((id,i)=><div key={id+i} className="detach-action">
            <span>输入 {i+1}</span>
            <button className="card-link" type="button" onClick={()=>locate(id)}><Formula>{names.get(id)??id}</Formula></button>
          </div>)}
          <DependencyGraph compact root={object.id} definitions={definitions} nodes={nodes} names={names}
            locate={locate} expand={()=>expand(object.id)}/>
        </PropertyDetails>
      </section>
    </PropertyBookmarks>:<div className="property-empty">未选择对象</div>}
    {expanded&&<Suspense fallback={null}><WorkspaceDependencies definitions={definitions} nodes={nodes} names={names} initial={expanded}
      locate={id=>{expand(undefined);locate(id);}} close={()=>expand(undefined)}/></Suspense>}
  </section>;
}

export function ObjectProperties({book,reveal,matrix,children}:{book:AlgebraBook;reveal?:()=>void;matrix?:string;children:ReactNode}){
  useSyncExternalStore(book.subscribe,book.snapshot,book.snapshot);
  if(book.category==='geometry'||matrix&&matrix===book.active.drawingMatrix)return children;
  return <PropertyMemory><ObjectDetails book={book} key={book.active.id} reveal={reveal}/></PropertyMemory>;
}
