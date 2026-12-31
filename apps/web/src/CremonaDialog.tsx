import {useState} from 'react';
import type {ConstructionDefinition as Definition,ObjectKind} from '@projective3d/contracts';
import type {SessionState} from '@projective3d/document';
import {automaticName} from '@projective3d/basic';
import {buildDefinition,tools} from './toolkit';
import {exactInput} from './projectiveMethods';
import {MapObjectPicker} from './MapObjectPicker';
import {ToolSelect} from './ToolSelect';
import {inputMatrix} from './projectiveActions';
import {MapMatrixInput,matrixDraft} from './MapMatrixInput';
import {useMapSubmission} from './useMapSubmission';
import {ToolWindow} from './ToolWindow';

type Props={
  state:SessionState;names:ReadonlyMap<string,string>;ids:readonly string[];
  close():void;commit(added:Definition[],signal?:AbortSignal):void|Promise<void>;
};
type Carrier='tetrahedron'|'triangle'|'points'|'existing';
type Method='standard'|'fixed'|'isogonal'|'weights';
type Action='image'|'preimage'|'strict'|'closure';
export function cremonaActions(composed:boolean){
  return [{value:'image',label:'正向求像'},{value:'preimage',label:'反向求原像'},
    ...composed?[]:[{value:'strict',label:'严格变换'},{value:'closure',label:'像闭包'}]];
}
export function cremonaMethods(planar:boolean){
  return [{value:'standard',label:planar?'标准变换 (等积共轭)':'标准变换 (等截共轭)'},{value:'fixed',label:'等度共轭 (指定不动点)'},
    {value:'isogonal',label:'等角共轭'},...planar?[{value:'weights',label:'三项权重'}]:[]];
}
const operations=new Map(tools.filter(t=>['CremonaPreimage','CremonaImage','StrictTransform','ImageClosure'].includes(t.command))
  .map(t=>[[t.command,...t.inputs].join('/'),t.id]));

function mapType(d:Definition){
  if(d.kind==='isoconjugation')return 'space';
  if(d.kind!=='matrix'||d.tool.package!=='projective3d.basic')return;
  if(/^(CremonaTriangle(?:Weights|Fixed|Literal)?|IsogonalCremonaTriangle)$/.test(d.tool.name))return 'plane';
  if(/^Birational(Pair|Compose|Inverse)/.test(d.tool.name))return 'composed';
}

function constructorId(carrier:Carrier,method:Method){
  if(carrier==='points')return 'IsoconjugationPoints';
  if(carrier==='existing')return 'CremonaExisting';
  if(method==='weights')return 'CremonaTriangleWeights';
  if(method==='fixed')return carrier==='triangle'?'CremonaTriangleFixed':'Isoconjugation';
  return (method==='isogonal'?'IsogonalCremona':'Cremona')+(carrier==='triangle'?'Triangle':'Tetrahedron');
}

// A standard or weighted Cremona is self-inverse on its isomorphism
// locus. General user-defined compositions carry an explicit inverse.
function imageId(map:Definition,target:Definition,action:Action){
  const type=mapType(map);
  if(!type)return;
  const kind=target.kind==='segment'?'line':target.kind;
  if(type==='composed'){
    if(kind!=='point'||action==='closure'||action==='strict')return;
    return action==='image'?'BirationalImagePoint':'BirationalPreimagePoint';
  }
  const command=action==='preimage'&&kind==='point'?'CremonaPreimage':
    action==='strict'?'StrictTransform':action==='closure'?'ImageClosure':'CremonaImage';
  return operations.get([command,map.kind,kind].join('/'));
}

export function CremonaDialog({state,names,ids,commit,close}:Props){
  const {results,definitions}=state;
  const available=definitions.filter(d=>exactInput(d,results));
  const byId=new Map(available.map(d=>[d.id,d]));
  const selected=ids.flatMap(id=>byId.get(id)??[]);
  const kind=(type:ObjectKind)=>available.filter(d=>d.kind===type);
  const pick=(items:Definition[])=>selected.find(d=>items.includes(d))?.id??items[0]?.id??'';
  const tetrahedra=kind('tetrahedron'),triangles=kind('triangle'),points=kind('point');
  const maps=available.filter(mapType),old=kind('isoconjugation');
  const weights=kind('matrix').filter(d=>{
    const r=results.get(d.id),m=r?.status==='valid'?r.value.matrix:undefined;
    const shape=m?[m.entries.length,m.entries[0]?.length]:d.parameters.shape;
    return !m?.dimension&&shape&&shape[0]*shape[1]===3;
  });
  const anchors=selected.filter(d=>d.kind==='point');
  const solid=selected.find(d=>d.kind==='tetrahedron'||d.kind==='triangle');
  const preset=selected.find(mapType);
  const [apply,setApply]=useState(!!preset);
  const [carrier,choose]=useState<Carrier>(()=>solid?.kind==='triangle'?'triangle':solid?'tetrahedron':
    anchors.length>=4?'points':tetrahedra.length?'tetrahedron':triangles.length?'triangle':points.length>=5?'points':'tetrahedron');
  const [method,setMethod]=useState<Method>(anchors.length&&solid?'fixed':
    solid?.kind==='triangle'&&selected.some(x=>weights.includes(x))?'weights':'standard');
  const [weight,setWeight]=useState(()=>selected.find(d=>weights.includes(d))?.id??'');
  const [manual,edit]=useState(()=>matrixDraft('weights'));
  const [tetra,setTetra]=useState(()=>solid?.kind==='tetrahedron'?solid.id:
    tetrahedra.find(d=>d.id===state.frameId)?.id??(tetrahedra.length===1?tetrahedra[0].id:''));
  const [triangle,setTriangle]=useState(()=>solid?.kind==='triangle'?solid.id:triangles.length===1?triangles[0].id:'');
  const [iso,setIso]=useState(()=>pick(old));
  const [vertices,setVertices]=useState(()=>Array.from({length:4},(_,i)=>anchors[i]?.id??''));
  const [fixed,setFixed]=useState(()=>anchors[solid?0:4]?.id??'');
  const [mapId,setMap]=useState(()=>pick(maps));
  const map=maps.find(d=>d.id===mapId);
  const composed=map&&mapType(map)==='composed';
  const [action,setAction]=useState<Action>('image');
  const candidates=map?available.filter(d=>imageId(map,d,action)):[];
  const [target,setTarget]=useState(()=>selected.find(d=>candidates.includes(d))?.id??'');
  const subject=candidates.find(d=>d.id===target);
  const [name,rename]=useState(()=>automaticName('isoconjugation',definitions));
  const {error,warn,submitting,cancelCheck,submit}=useMapSubmission();
  const byPoints=carrier==='points',existing=carrier==='existing',planar=carrier==='triangle';
  const needsPoint=byPoints||(!existing&&method==='fixed');
  const source=byPoints?vertices:[existing?iso:planar?triangle:tetra];
  const weighted=!apply&&planar&&method==='weights';
  const inputs=apply?[mapId,target]:[...source,...needsPoint?[fixed]:weighted&&weight?[weight]:[]];
  const ready=!submitting&&(!weighted||weight||manual.cells.every(s=>s.trim()))&&!state.pending&&inputs.every(id=>byId.has(id))&&new Set(inputs).size===inputs.length&&
    (!apply||!!map&&!!subject);
  function picker(label:string,value:string,choices:Definition[],set:(id:string)=>void){
    return <div className="map-field" key={label}>{label}
      <MapObjectPicker label={label} value={value} choices={choices} names={names} fallback={choices===weights?'manual':'clear'}
        change={id=>{set(id);warn('');}}/>
    </div>;
  }
  function create(){
    return submit(signal=>{
      const tool=apply?map&&subject&&imageId(map,subject,action):constructorId(carrier,method);
      if(!ready||!tool)throw new Error('请检查输入对象');
      const label=apply?undefined:name.trim()||undefined;
      if(label&&!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(label))throw new Error('名称需以字母或下划线开头, 可包含数字');
      const extra=weighted&&!weight?[inputMatrix(state,manual,label)]:[];
      const added=buildDefinition(tool,[...inputs.map(id=>byId.get(id)!),...extra],[],[...definitions,...extra],label,state.frameId);
      return commit([...extra,...added],apply?signal:undefined);
    });
  }
  const confirm={image:'创建像',preimage:'创建原像',strict:'创建严格变换',closure:'创建像闭包'}[action];
  return <ToolWindow title="Cremona 变换" tool="Cremona" kind="projective" close={close} closeLabel="关闭 Cremona 变换">
    <nav aria-label="Cremona 操作">
      <button aria-pressed={!apply} onClick={()=>{cancelCheck();setApply(false);warn('');}}>定义变换</button>
      <button aria-pressed={apply} disabled={!maps.length} onClick={()=>{cancelCheck();setApply(true);warn('');}}>变换求像</button>
    </nav>
    <div className="map-body" inert={submitting}>
      {apply?<>{picker('Cremona 变换',mapId,maps,id=>{
        setMap(id);setTarget('');setAction('image');
      })}
        <div className="map-field">操作<ToolSelect label="操作" value={action} options={cremonaActions(!!composed)}
          change={value=>{setAction(value as Action);warn('');}}/></div>
        {picker(action==='preimage'?'像':'原像',target,candidates,setTarget)}
        {action==='preimage'&&(composed||subject&&subject.kind!=='point')&&<div role="status">按逆映射求像, 仅在可逆区域内反查.</div>}
        {(subject?.kind==='segment'||subject?.parameters.extent==='ray')&&<div role="status">对整条载线求像.</div>}
      </>:<>
        <div className="map-field">构造对象<ToolSelect label="构造对象" value={carrier}
          options={[{value:'tetrahedron',label:'四面体'},{value:'triangle',label:'三角形'},
            {value:'points',label:'四个顶点与不动点'},{value:'existing',label:'已有等度共轭',disabled:!old.length}]}
          change={value=>{choose(value as Carrier);if(method==='weights')setMethod('standard');warn('');}}/></div>
        {!byPoints&&!existing&&<div className="map-field">确定方式<ToolSelect label="确定方式" value={method}
          options={cremonaMethods(planar)} change={value=>{setMethod(value as Method);warn('');}}/></div>}
        <div role="status">在所选标架内作有理变换. 基点处没有确定的像, 求逆时也要避开例外集.</div>
        {byPoints?vertices.map((id,i)=>picker('顶点 '+(i+1),id,points.filter(d=>d.id===id||!vertices.includes(d.id)),
          value=>{setVertices(vertices.with(i,value));if(value===fixed)setFixed('');})):
          existing?picker('等度共轭',iso,old,setIso):
          planar?picker('三角形',triangle,triangles,setTriangle):picker('四面体',tetra,tetrahedra,setTetra)}
        {needsPoint&&picker('不动点',fixed,byPoints?points.filter(d=>!vertices.includes(d.id)):points,setFixed)}
        {weighted&&<MapMatrixInput variant="weights" state={state} draft={manual} value={weight}
          selector={picker('权重矩阵',weight,weights,setWeight)} change={next=>{edit(next);warn('');}}/>}
        <label>名称<input aria-label="变换名称" value={name} onFocus={e=>e.currentTarget.select()} onChange={e=>{rename(e.target.value);warn('');}}/></label>
      </>}
      {error&&<div role="alert">{error}</div>}
    </div>
    <footer><button onClick={close}>取消</button>
      <button className="accent" disabled={!ready} onClick={create}>{apply?confirm:'创建变换'}</button></footer>
  </ToolWindow>;
}
