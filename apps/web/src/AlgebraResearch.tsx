import {useState,useSyncExternalStore} from 'react';
import type {AlgebraValue} from '@projective3d/basic/algebra';
import type {AlgebraBook} from './algebraSheets';
import type {AlgebraObject} from './algebraScope';
import {OrbitPreview} from './AlgebraOrbitPreview';
import {pointCommand} from './algebraGeometry';
import {Formula} from './Formula';
import {AlgebraGlyph} from './AlgebraGlyph';
import {Icon} from './Icon';
import {AlgebraObjectPicker} from './AlgebraObjectPicker';
import {mathName} from './algebraNotation';
import {IntrinsicActions} from './AlgebraIntrinsicActions';

export function GeometryLink({book,selected,close}:{book:AlgebraBook;selected:string|null;close:()=>void}){
  const sheet=book.active;
  const drawing=sheet.drawing;
  useSyncExternalStore(sheet.subscribe,sheet.snapshot,sheet.snapshot);
  const [labels,set]=useState<Record<string,string>>({});
  const [name,rename]=useState(()=>sheet.suggest('p'));
  const [error,fail]=useState('');
  const controls=[['point','几何点'],['tetrahedron','四面体']].map(([kind,label])=>{
    const items=(drawing?.definitions??[]).filter(d=>d.kind===kind&&!d.internal).map(({name,id})=>({name,id,value:{kind,display:name}}));
    const choice=items.find(d=>d.id===(labels[kind]??selected))??(!labels[kind]?items[0]:undefined);
    return {kind,label,items,choice};
  });
  return <div className="algebra-panel">
    <div className="algebra-heading">关联几何点
      <button title="取消" aria-label="取消关联" onClick={close}><Icon name="close" size={16}/></button>
    </div>
    <form className="algebra-construction" onKeyDown={e=>{e.stopPropagation();if(e.key==='Escape')close();}} onSubmit={e=>{
      e.preventDefault();
      const command=name.trim()+':=Barycentric('+controls.map(c=>c.choice?.name).join(',')+')';
      const message=sheet.record({format:'text',value:command},true);
      if(message){fail(message);return;}
      book.browse('algebra',sheet.selectedId);close();
    }}>
      <label>名称<span className="algebra-name-input">
        <input value={name} onChange={e=>rename(e.target.value)}/>
        {name&&<Formula>{mathName(name)}</Formula>}
      </span></label>
      {controls.map(({kind,label,items,choice})=><AlgebraObjectPicker key={kind} scope={sheet.scope} label={label} items={items}
        selected={choice?.name??''} change={next=>{set({...labels,[kind]:items.find(o=>o.name===next)!.id});fail('');}}/>)}
      {error&&<span role="alert">{error}</span>}
      <button className="accent" type="submit" disabled={!name.trim()||!drawing||drawing.pending||controls.some(c=>!c.choice)}>关联重心坐标</button>
    </form>
  </div>;
}

export type DrawingTarget={execute:(input:string)=>boolean;disabled:boolean};
export function StudyActions({book,object,execute,disabled,choose}:DrawingTarget&{
  book:AlgebraBook;object:AlgebraObject;choose:(id:string)=>void;
}){
  const {name,value:v}=object;
  const sheet=book.active;
  const [error,fail]=useState('');
  const actions:string[][]=[];
  const parent=(v.parent as AlgebraValue|undefined)?.objectId;
  if(v.kind==='group'){
    actions.push(['IsAbelian','交换性','b']);
    if(v.n===4&&['permutation','symmetric','alternating'].includes(String(v.family))){
      actions.push(['VertexAction','顶点作用','X'],['EdgeAction','棱作用','X'],['FaceAction','面作用','X'],['LineAction','棱载线作用','X']);
    }
    const owner=parent&&sheet.scope.objects.get(parent);
    if(owner)actions.push(['IsNormal','正规性','b',owner.name]);
  }
  if(['ring','field','algebra'].includes(v.kind))actions.push(['IsField','域判定','b']);
  if(v.kind==='map'&&v.rule!=='bilinear')actions.push(['IsInjective','验证单射','b'],['IsSurjective','验证满射','b']);
  if(v.kind==='action'&&v.family==='tetrahedral')actions.push(['FixedPoints','不动点','F']);
  if(v.kind==='action'){
    actions.push(['PermutationRepresentation','置换表示','r'],['Invariants','不变子空间','U']);
  }
  if(v.kind==='stabilizer')actions.push(['StabGroup','构造稳定子群','H']);
  if(v.kind==='representation')actions.push(['Invariants','不变子空间','U']);
  if(v.kind==='parameterMatrix')actions.push(['Rank','秩分层','r']);
  const source=(v.kind==='matrix'?v:v.point) as AlgebraValue|undefined;
  const frame=typeof source?.frameId==='string'&&sheet.drawing?.definitions.find(d=>d.kind==='tetrahedron'&&d.id===source.frameId);
  const points:AlgebraValue[]=v.kind==='orbit'&&Array.isArray(v.points)?v.points:v.kind==='matrix'?[v]:[];
  if(frame&&v.kind==='matrix')actions.push(['SymmetryGroup','四面体等距群','G'],['RotationGroup','保向等距群','H']);
  const point=typeof source?.pointId==='string'&&sheet.drawing?.definitions.find(d=>d.kind==='point'&&d.id===source.pointId);
  const action=v.action as AlgebraValue|undefined;
  const group=action?.group as AlgebraValue|undefined;
  const tool=group?.family==='symmetric'?'FullTetraOrbit':'TetraOrbit';
  const dynamic=frame&&point&&v.kind==='orbit'&&v.family==='tetrahedral'&&
    (group?.family==='symmetric'||group?.family==='alternating')?{frame,point}:undefined;
  const linked=dynamic&&sheet.drawing?.definitions.some(d=>d.tool.name===tool&&
    d.inputs[0]===dynamic.frame.id&&d.inputs[1]===dynamic.point.id);
  function calculate(input:string,prefix:string){
    const message=sheet.record({format:'text',value:sheet.suggest(prefix)+':='+input},true);
    if(message){fail(message);return;}
    book.browse('algebra',sheet.selectedId);
    requestAnimationFrame(()=>document.getElementById('formula-'+sheet.selectedId)?.scrollIntoView({block:'nearest'}));
  }
  return <>
    {v.detail&&<div className="algebra-reason">{v.detail}</div>}
    {v.family==='intrinsic'&&<IntrinsicActions object={object} sheet={sheet} calculate={calculate}/>}
    {actions.map(([id,label,prefix,second])=><button key={id} onClick={()=>calculate(id+'('+name+(second?','+second:'')+')',prefix)}>
      <AlgebraGlyph kind={v.kind} tool={id} size={17}/>{label}
    </button>)}
    {['symbol','expression','parameterMatrix'].includes(v.kind)&&<button onClick={()=>choose('calculus')}><AlgebraGlyph kind="expression" tool="calculus" size={17}/>符号计算</button>}
    {source?.frameId!==undefined&&v.kind==='matrix'&&<button onClick={()=>calculate(v.display,'M')}><Icon name="copy" size={16}/>复制固定矩阵</button>}
    {dynamic&&<button aria-label="构造动态轨道" disabled={disabled||sheet.drawing?.pending||linked}
      onClick={()=>{if(execute(tool+'('+dynamic.frame.name+','+dynamic.point.name+')'))book.browse('geometry');}}>
      <Icon name="plus" size={16}/>{linked?'已构造动态轨道':'构造动态轨道'}
    </button>}
    {dynamic&&<OrbitPreview orbit={v}/>}
    {!!frame&&v.kind==='orbit'&&points.map((point,i)=>{
      const command=pointCommand(frame.name,point);
      if(!command)return null;
      const coordinates=(point.entries as AlgebraValue[][]).map(([z])=>z.display).join(':');
      return <button key={i} title="按当前重心权重创建点" aria-label={'构造轨道点 '+(i+1)}
        disabled={disabled||sheet.drawing?.pending} onClick={()=>{if(execute(command))book.browse('geometry');}}>
        <Icon name="plus" size={16}/><Formula>{'('+coordinates+')'}</Formula>
      </button>;
    })}
    {error&&<span role="alert">{error}</span>}
  </>;
}
