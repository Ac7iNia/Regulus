import {useState} from 'react';
import type {ConstructionDefinition as Definition} from '@projective3d/contracts';
import type {SessionState} from '@projective3d/document';
import {compatibleKind} from '@projective3d/library';
import {kindNames} from '@projective3d/basic';
import {buildDefinition,tools} from './toolkit';
import {constructionEntries,type ConstructionEntry} from './toolMenus';
import {exactInput,locusMethod} from './projectiveMethods';
import {MapObjectPicker} from './MapObjectPicker';
import {ToolSelect} from './ToolSelect';
import {ToolWindow} from './ToolWindow';
import {ToolRoutes,useRouteState,type ToolNavigation} from './ToolRoutes';
import {ObjectBatchPicker} from './ObjectBatchPicker';

type Menu=Exclude<ConstructionEntry,'Cremona'|'TetrahedronQuartics'>;
const modes:Record<Menu,readonly [string,...string[]][]>={
  JoinLocus:[
    ['对应点连线','JoinLocusRange','JoinLocusSpatial'],['对应平面交线','MeetLocusRange'],
    ['平面对应生成线汇','LineCongruenceMap','LineCongruenceMapPlane'],
    ['两条参数曲线的对应连线','JoinLocusCurves'],['两平面族的交线','MeetLocusCurves']
  ],
  RuledSurface:[
    ['两条准线','RuledSurface','RuledSurfaceCircleCurve','RuledSurfaceCircles'],
    ['锥面或柱面','RuledSurfaceVertex','RuledSurfaceCircleVertex'],['曲线切线展面','TangentDevelopable'],
    ['由直线列生成','RuledSurfaceRing','RuledSurfacePlucker'],['定义 Plücker 直线列','RuledSeriesFormula'],
    ['提取母线','RuledGenerator'],['按齐次参数取母线','RuledGeneratorPair'],
    ['过点母线','RuledGeneratorPoint'],['回归曲线','RuledRegression'],['收缩线','RuledStriction']
  ],
  QuadraticComplex:[
    ['六阶矩阵','QuadraticComplex'],['19 条直线','QuadraticComplexThrough'],['对应点连线','QuadraticComplexSpatial'],
    ['奇异曲面','SingularSurface'],['Kummer 四次曲面','ComplexKummer','WeddleKummer'],
    ['奇异直线','ComplexSingularLinepoint','ComplexSingularLineplane'],['奇点','ComplexSingularPointline'],['奇异平面','ComplexSingularPlaneline']
  ],
  ComplexCone:[['过点锥面','ComplexCone'],['平面包络','ComplexConic'],['退化锥面的平面','ComplexPlane'],
    ['退化线族的束心','ComplexCenter'],['直线束中的成员','ComplexPencil','ComplexPencilAt']],
  FocalSurface:[
    ['线汇焦面','FocalSurface'],['整个焦集','FocalLocus'],['双准线线汇','LineCongruenceCurves',
      ...tools.filter(t=>t.id.startsWith('LineCongruence_')).map(t=>t.id),'LineCongruence'],
    ['割线汇','SecantCongruence'],['法线汇',...tools.filter(t=>t.command==='NormalCongruence').map(t=>t.id)],
    ['参数曲面线汇','LineCongruenceSurfaces'],['Plücker 参数线汇','PluckerCongruence'],
    ['Plücker 指定局部图','PluckerCongruenceChart'],['两线丛相交','CongruenceComplexes'],
    ['过点或平面内的成员','CongruenceMembersPoint','CongruenceMembersPlane'],['按参数取线','CongruenceLine'],
    ['母线上的焦点','FocalPointMember'],['母线的焦平面','FocalPlaneMember'],
    ['参数处的焦点','FocalPoint'],['参数处的焦平面','FocalPlane'],
    ['可展方向','FocalDirection','FocalDirectionMember'],['可展曲面','FocalDevelopable','FocalDevelopableMember'],
    ['焦曲线','FocalCurve','FocalCurveMember']
  ]
};
export function spatialOptions(tool:Menu){
  const rows=modes[tool].flatMap(([title,...keys])=>{
    const variants=keys.map(key=>{
      const spec=tools.find(t=>t.id===key);
      if(!spec)throw Error('未注册构造 '+key);
      return spec;
    });
    const merge=keys[0]==='LineCongruenceCurves'||keys[0]==='NormalCongruence';
    return (merge?variants.slice(0,1):variants).map(spec=>{
      const suffix=!merge&&keys.length>1?' ('+spec.inputs.map(k=>kindNames[k]).join(', ')+')':'';
      const category=tool==='QuadraticComplex'?(spec.id.startsWith('QuadraticComplex')?'构造线丛':'奇异对象'):
        tool!=='FocalSurface'?undefined:
        /^Congruence(Members|Line)/.test(spec.id)?'取成员':
        /^Focal(Direction|Developable|Curve)/.test(spec.id)?'可展对象':
        spec.id.startsWith('Focal')?'焦点与焦面':'建线汇';
      return {value:spec.id,label:title+suffix,spec,group:category,variants:merge?variants:[spec]};
    });
  });
  if(tool!=='FocalSurface')return rows;
  const groups=['建线汇','取成员','焦点与焦面','可展对象'];
  return rows.sort((a,b)=>groups.indexOf(a.group!)-groups.indexOf(b.group!));
}
const focalTargets:Record<string,string>={
  FocalPoint:'焦点',FocalPlane:'焦平面',FocalDirection:'可展方向',FocalDevelopable:'可展曲面',FocalCurve:'焦曲线'
};
type Method=ReturnType<typeof spatialOptions>[number];
// Resolve by position. Sorting by object kind would exchange the u and v
// parameters used by all downstream member and focal constructions.
export function spatialOperation(option:Method,inputs:readonly Definition[]){
  return option.variants.find(s=>s.inputs.length===inputs.length&&s.inputs.every((k,i)=>compatibleKind(inputs[i].kind,k)));
}
type Props=ToolNavigation&{state:SessionState;names:ReadonlyMap<string,string>;ids:readonly string[];
  tool:Menu;close():void;commit(added:Definition[]):void};
export function SpatialDialog({state,names,ids,tool,close,commit,navigate}:Props){
  const entry=constructionEntries.find(e=>e.id===tool)!;
  const all=state.definitions.filter(d=>exactInput(d,state.results));
  const options=spatialOptions(tool);
  const [batchSeed]=useState(()=>{
    if(tool!=='QuadraticComplex')return;
    const lines=all.filter(d=>compatibleKind(d.kind,'line'));
    const available=new Set(lines.map(d=>d.id));
    const selected=[...new Set(ids.filter(id=>available.has(id)))];
    // A quadratic complex and a line specify a singular object, not a one-line batch.
    if(!selected.length||ids.some(id=>!available.has(id)))return;
    const limit=options.find(o=>o.value==='QuadraticComplexThrough')!.spec.inputs.length;
    return selected.length>limit?{ids:[],error:'超过 '+limit+' 条直线, 本次未添加.'}:{ids:selected,error:''};
  });
  const [chosen,select]=useRouteState<readonly string[]>('objects',batchSeed?.ids??ids);
  function fits(spec:typeof options[number]['spec'],d:Definition,i:number){
    const result=state.results.get(d.id);
    const v=result?.status==='valid'?result.value:undefined;
    if(!compatibleKind(d.kind,spec.inputs[i]))return false;
    const f=v?.lineFamily,m=v?.matrix;
    if(d.kind==='lineFamily'){
      if(spec.id==='RuledSurfaceRing')return !f?.degenerate&&(f?.type==='pencil'||f?.type==='regulus');
      if(spec.id==='ComplexPencil'&&i===1)return f?.type==='pencil'&&f.basis.length===2;
      if(spec.id==='CongruenceComplexes')return !!f?.quadratic||f?.type==='complex'||f?.type==='special';
      if(spec.id.startsWith('CongruenceMembers'))return !!v?.algebraicCongruence||f?.type==='congruence';
      if(tool==='ComplexCone'||tool==='QuadraticComplex')return !!f?.quadratic;
      if(tool==='FocalSurface')return !!v?.congruence||f?.type==='congruence'&&!f.degenerate&&f.axes.length===2;
    }
    if(spec.id.endsWith('Member')&&i===1){
      const parent=state.results.get(chosen[0]);
      const f=parent?.status==='valid'?parent.value.lineFamily:undefined;
      // Only the local fibre evaluators can recenter on an arbitrary linear member.
      if(f?.type==='congruence'&&f.axes.length===2&&!f.degenerate&&
          /^Focal(Point|Plane|Direction)Member$/.test(spec.id))return true;
      return !!v?.congruence?.member&&(!chosen[0]||d.inputs[0]===chosen[0]);
    }
    if(spec.id==='QuadraticComplex')return !m?.dimension&&m?.entries.length===6&&m.entries.every(r=>r.length===6);
    if(spec.id==='RuledSurfacePlucker')return !m?.dimension&&!!m?.entries.length&&m.entries.length<=13&&m.entries.every(r=>r.length===6);
    if(tool==='RuledSurface'&&d.kind==='surface')return !!v?.ruled;
    if(spec.id==='WeddleKummer')return v?.singularCandidates?.length===6;
    if(spec.id==='MeetLocusCurves')return v?.parameterMap?.homogeneous==='world';
    if(spec.id==='LineCongruenceSurfaces')return !!v?.parameterMap;
    if(spec.id.startsWith('PluckerCongruence'))return !!v?.parameterMap&&!v.parameterMap.homogeneous;
    if(spec.id==='NormalCongruence')return !!(v?.parameterMap||v?.coefficients);
    if(spec.id.endsWith('Range')||spec.id==='LineCongruenceMap')return locusMethod(d,state)===spec.id;
    if(spec.id.endsWith('Spatial'))return locusMethod(d,state)==='JoinLocusSpatial';
    if(spec.id==='LineCongruenceMapPlane'&&!i)return !!v?.projectiveMap&&!v.projectiveMap.conjugate;
    return true;
  }
  const preset=chosen.map(id=>all.find(d=>d.id===id));
  const [active,setActive]=useRouteState('method',()=>{
    // A lone parametric congruence historically opens the sheet picker.
    if(tool==='FocalSurface'&&preset.length===1&&preset[0]&&
        fits(options.find(t=>t.value==='FocalSurface')!.spec,preset[0],0))return 'FocalSurface';
    const complete=options.find(t=>preset.length&&t.variants.some(s=>s.inputs.length===preset.length&&
      preset.every((d,i)=>d&&fits(s,d,i))));
    if(complete)return complete.value;
    if(batchSeed)return 'QuadraticComplexThrough';
    if(tool==='FocalSurface'&&preset.length===1&&preset[0]&&compatibleKind(preset[0].kind,'line'))return 'LineCongruenceCurves';
    const partial=options.find(t=>preset.length&&t.variants.some(s=>s.inputs.length>preset.length&&
      preset.every((d,i)=>d&&fits(s,d,i))));
    return partial?.value??(tool==='FocalSurface'?'FocalSurface':options[0].value);
  });
  const method=options.find(t=>t.value===active)!,spec=method.spec;
  const target=active.replace(/Member$/,'');
  const tasks=tool!=='FocalSurface'?options:options.filter(o=>!o.value.endsWith('Member')).map(o=>
    focalTargets[o.value]?{...o,label:focalTargets[o.value]}:o);
  const accepts=(option:Method,d:Definition,i:number)=>option.variants.some(s=>fits(s,d,i));
  const batch=active==='QuadraticComplexThrough',limit=spec.inputs.length;
  const [values,setValues]=useRouteState<string[]>('values',[]);
  const [saved]=useRouteState('methods',()=>new Map<string,{chosen:readonly string[];values:string[]}>());
  const [name,rename]=useRouteState('name',''),[error,warn]=useState(batchSeed?.error??'');
  const inputs=spec.inputs.map((_,i)=>all.find(d=>d.id===chosen[i]&&accepts(method,d,i)));
  const valid=inputs.every(Boolean)&&(!batch||chosen.length===limit&&new Set(chosen).size===limit);
  const missed=chosen.filter(id=>id&&!inputs.some(d=>d?.id===id));
  const fields=spec.fields??[],args=fields.map((label,i)=>values[i]??(label==='积分长度'?'1/8':
    spec.defaults?.[i]??(/序号|分支/.test(label)?'1':'0')));
  function changeMethod(value:string){
    const next=options.find(t=>t.value===value)!;
    saved.set(active,{chosen,values});
    const cached=saved.get(value);
    const keep=next.spec.inputs.map((_,i)=>{
      const d=inputs[i];
      return d&&accepts(next,d,i)?d.id:'';
    });
    select(cached?.chosen??(value==='QuadraticComplexThrough'?keep.filter(Boolean):keep));
    setActive(value);setValues(cached?.values??[]);warn('');
  }
  const submit=()=>{
    if(!valid||!inputs.every((x):x is Definition=>!!x))return;
    try{
      const operation=spatialOperation(method,inputs);
      if(!operation||!inputs.every((d,i)=>fits(operation,d,i)))throw Error('请检查输入的类型与次序.');
      const id=active==='QuadraticComplex'&&state.frameId?'BaryQuadraticComplex':operation.id;
      const frame=id==='BaryQuadraticComplex'?all.find(d=>d.id===state.frameId):undefined;
      commit(buildDefinition(id,frame?[frame,...inputs]:inputs,args,state.definitions,name.trim()||undefined,state.frameId));
    }catch(e){warn(e instanceof Error?e.message:'无法构造');}
  };
  return <ToolWindow title={entry.label} tool={tool} kind={entry.group} close={close} closeLabel="关闭">
    <div className="map-body">
      <ToolRoutes tool={tool} navigate={navigate}/>
      <div className="map-field">作法<ToolSelect label="构造方式" value={target} options={tasks}
        change={value=>changeMethod(active.endsWith('Member')&&focalTargets[value]?value+'Member':value)}/></div>
      {focalTargets[target]&&<div className="map-field">定位方式
        <ToolSelect label="定位方式" value={active} change={changeMethod}
          options={[{value:target,label:'按参数 u, v'},{value:target+'Member',label:'已有母线'}]}/>
      </div>}
      <div role="status">{batch?'选择 19 条独立直线确定二次线丛. 创建时检查独立性.':
        active.endsWith('Spatial')?'连接空间中的每个点与它的像, 得到二次线丛.':
        active==='LineCongruenceCurves'?'分别在第一和第二准线上取参数 u 和 v 对应的点, 连接两点.':spec.description}</div>
      {!batch&&!!missed.length&&<div role="status">未带入 {missed.map(id=>names.get(id)??id).join(', ')}. 请检查所选作法和输入次序.</div>}
      {batch?<ObjectBatchPicker state={state} names={names} items={all.filter(d=>fits(spec,d,0))} side="直线"
        ids={chosen} limit={limit} change={select} warn={warn}/>:spec.inputs.map((kind,i)=>{
        const label=active==='LineCongruenceCurves'?(i?'第二准线':'第一准线'):
          active==='NormalCongruence'?'曲面或球':kindNames[kind]+(spec.inputs.filter(k=>kind===k).length>1?' '+(i+1):'');
        return <div className="map-field" key={active+i}>{label}<MapObjectPicker label={label} names={names} fallback="clear"
          choices={all.filter(d=>accepts(method,d,i))}
          value={inputs[i]?.id??''} change={id=>{select(spec.inputs.map((_,j)=>i===j?id:chosen[j]??''));warn('');}}/></div>;
      })}
      {fields.map((field,i)=>field==='分支'||field==='序号'?<div className="map-field" key={field+i}>{field}
        <ToolSelect label={field} value={args[i]} options={[{value:'1',label:'1'},{value:'2',label:'2'}]}
          change={value=>setValues(args.with(i,value))}/></div>:<label key={field+i}>{field}
        <input aria-label={field} value={args[i]} onChange={e=>setValues(args.with(i,e.target.value))}/></label>)}
      <label>名称<input value={name} onChange={e=>rename(e.target.value)}/></label>
      {error&&<div role="alert">{error}</div>}
    </div>
    <footer><button onClick={close}>取消</button><button className="accent" onClick={submit}
      disabled={state.pending||!valid||args.some(s=>!s.trim())}>创建</button></footer>
  </ToolWindow>;
}
