import {mathLimits} from '@projective3d/contracts';
import type {ConstructionDefinition as Definition,GeometryValue} from '@projective3d/contracts';
import {BASIC_IMPORT} from '@projective3d/basic';
import type {ConstructionNotes,ResearchInput} from './studyEntries.ts';
import {snapshot} from './studySnapshot.ts';

type Index=ReadonlyMap<string,Definition>;
const axes=['x','y','z'];
const variables=(n:number)=>axes.map(a=>a+'_'+n);
const tuple=(v:string[])=>'('+v.join(', ')+')';
const square=(a:string[])=>a.map(v=>v+'^2').join('+');
const sum=(a:string[],b:string[])=>a.map((v,i)=>'('+v+'+'+b[i]+')');
const sub=(a:string[],b:string[])=>a.map((v,i)=>'('+v+'-'+b[i]+')');

function basic(d:Definition){
  return d.tool?.package===BASIC_IMPORT.package&&d.tool.version===BASIC_IMPORT.version;
}
export function canModel(d:Definition){
  return basic(d)&&['Midpoint','Translate','PerpendicularLineLine','PerpendicularLinePlane','IntersectLinePlane'].includes(d.tool.name);
}

function inputs(d:Definition,index:Index,count:number,allowFixed=false){
  if(!basic(d)||d.inputs.length!==count)throw new Error(d.name+' 的输入暂不能展开为几何变量');
  return d.inputs.map(id=>{
    const value=index.get(id);
    if(!value||!allowFixed&&!basic(value))throw new Error(d.name+' 的上游需要受支持的基础构造');
    return value;
  });
}

// Expand by stable ID. Do not use a current value to fill in any unknown
// upstream operation. The same routine also supports moving-point loci.
function affineChain(root:Definition,index:Index,leaf:(d:Definition)=>string[]|undefined,steps:string[]){
  const memo=new Map<string,string[]>(),active=new Set<string>();
  let count=0;
  function visit(d:Definition):string[]{
    const hit=memo.get(d.id);
    if(hit)return hit;
    if(++count>20||active.has(d.id))throw new Error('请缩短构造链并检查循环依赖');
    active.add(d.id);
    let v=leaf(d);
    if(!v){
      const op=d.tool.name;
      if(!['Midpoint','Translate','Vector','Add','Subtract'].includes(op))
        throw new Error('暂不能按变量展开 '+d.name+' 的构造 '+op);
      const [p,q]=inputs(d,index,2,true),a=visit(p),b=visit(q);
      v=op==='Midpoint'?sum(a,b).map(s=>'('+s+'/2)'):op==='Vector'?sub(b,a):op==='Subtract'?sub(a,b):sum(a,b);
      steps.push(d.name+' = '+op+'('+p.name+', '+q.name+')');
    }
    if(v.some(s=>s.length>400))throw new Error('坐标展开过长, 请先研究中间点');
    memo.set(d.id,v);active.delete(d.id);
    return v;
  }
  const result=visit(root);
  return {result,operands:root.inputs.map(id=>memo.get(id)!)};
}

function freePoint(d:Definition){
  return basic(d)&&d.kind==='point'&&!d.inputs.length&&['Point','HomogeneousPoint'].includes(d.tool.name);
}

function freePoints(d:Definition,index:Index,tool:'Line'|'Plane'){
  if(d.tool.name!==tool)throw new Error('请使用由独立点确定的'+(tool==='Line'?'完整直线':'三点平面'));
  const values=inputs(d,index,tool==='Line'?2:3);
  if(!values.every(freePoint)||new Set(values).size!==values.length)throw new Error(d.name+' 需要不同的独立点');
  return values;
}
function lineFoot(d:Definition,index:Index):ResearchInput{
  const [point,line]=inputs(d,index,2),[a,b]=freePoints(line,index,'Line');
  if(!freePoint(point)||point===a||point===b)throw new Error('请使用独立于两端点的线外点');
  const p=['p_1','p_2','p_3'],v=['d_1','d_2','d_3'];
  const diff=(u:string)=>sub(p,v.map(x=>u+'*'+x));
  const source=[square(v)+'>0',square(diff('t'))+'>0',diff('t').map((x,i)=>x+'*'+v[i]).join('+')+'=0'];
  const geometry:ConstructionNotes={title:d.name+' | 点到直线的距离',
    assumptions:['有限实点, 平移原点到 '+a.name+'. 两端点不同, '+point.name+' 不在直线上.',
      't 指定垂足, s 取任意实数.'],
    steps:[a.name+' = (0, 0, 0)',b.name+' = '+tuple(v),point.name+' = '+tuple(p),
      line.name+'(s) = s*'+tuple(v),'H = '+line.name+'(t)']};
  return {mode:'verify',domain:'real',variables:[...p,...v,'t','s'].join(','),source:source.join('\n'),
    target:square(diff('s'))+'>='+square(diff('t')),geometry};
}

// Rigidly move the plane to z=0. Positive b and d record the two
// nondegeneracy tests. No special relation between the other points
// is imposed, and repeated input IDs use the very same coordinates.
function planeClaim(d:Definition,index:Index):ResearchInput{
  const [object,plane]=inputs(d,index,2),[a,b,c]=freePoints(plane,index,'Plane');
  const coords=new Map([[a,['0','0','0']],[b,['b','0','0']],[c,['c','d','0']]]);
  const names=['b','c','d'],source=['b>0','d>0'];
  const geometry:ConstructionNotes={title:d.name+' | '+(object.kind==='point'?'点到平面的距离':'线面交点'),
    assumptions:['有限实点. '+[a.name,b.name,c.name].join(', ')+' 不共线, 刚性换坐标使 '+plane.name+' 为 z=0.'],
    steps:[...coords].map(([p,v])=>p.name+' = '+tuple(v))};
  function position(p:Definition,n:number){
    if(!freePoint(p))throw new Error('请使用独立点构造直线与平面');
    if(!coords.has(p)){
      const v=variables(n);names.push(...v);coords.set(p,v);
      geometry.steps.push(p.name+' = '+tuple(v));
    }
    return coords.get(p)!;
  }
  let target:string;
  if(d.tool.name==='PerpendicularLinePlane'){
    const [x,y,z]=position(object,1);
    names.push('u','v');
    geometry.assumptions.push('u, v 为平面上任意点的坐标.');
    geometry.steps.push('H = '+tuple([x,y,'0']),'X = (u, v, 0)');
    target='('+x+'-u)^2+('+y+'-v)^2+'+z+'^2>='+z+'^2';
  }else{
    const [p,q]=freePoints(object,index,'Line'),u=position(p,1),v=position(q,2);
    const h=u[2],k=v[2];
    if(h===k)throw new Error('两端点都在平面上, 交点不唯一');
    names.push('t');source.push(k+'-'+h+'!=0','('+k+'-'+h+')*t+'+h+'=0');
    geometry.assumptions.push('仅研究有限交点, 两端点到平面的有向高度不同.');
    geometry.steps.push(d.name+' = '+p.name+'+t*('+q.name+'-'+p.name+')',
      '|'+p.name+q.name+'|^2 = '+square(sub(v,u)));
    const length='('+square(sub(v,u))+')';
    target='t^2*'+length+'*'+k+'^2=(1-t)^2*'+length+'*'+h+'^2';
  }
  return {mode:'verify',domain:'real',variables:names.join(','),source:source.join('\n'),target,geometry};
}
export function constructionClaim(d:Definition,index:Index):ResearchInput{
  if(!canModel(d))throw new Error('该构造暂不能生成研究命题');
  if(d.tool.name==='PerpendicularLineLine')return lineFoot(d,index);
  if(d.tool.name==='PerpendicularLinePlane'||d.tool.name==='IntersectLinePlane')return planeClaim(d,index);
  const names=variables(0),vars=names.slice(),steps:string[]=[];
  const leaves:Definition[]=[];
  affineChain(d,index,p=>{
    if(!freePoint(p))return;
    leaves.push(p);return ['0','0','0'];
  },[]);
  if(leaves.length>3)throw new Error('此命题最多支持三个独立输入点');
  const origin=leaves.length===3?leaves[0]:undefined;
  const geometry:ConstructionNotes={title:d.name+' | '+(d.tool.name==='Midpoint'?'中点':'平移'),
    assumptions:['各输入点取任意有限实点, '+(origin?'平移原点到 '+origin.name+'.':'使用世界直角坐标.')],steps};
  const {result,operands:[a,b]}=affineChain(d,index,p=>{
    if(!freePoint(p))return;
    const v=origin===p?['0','0','0']:variables(vars.length/3);
    if(p!==origin)vars.push(...v);
    steps.push(p.name+' = '+tuple(v));
    return v;
  },steps);
  steps.push(d.name+' = '+tuple(names));
  const source=names.map((x,i)=>x+'='+result[i]).join('\n');
  const target=square(sub(names,a))+'='+square(d.tool.name==='Midpoint'?sub(names,b):b);
  if(target.length>mathLimits.researchTarget)throw new Error('命题过长, 请先研究中间点');
  return {mode:'verify',domain:'real',variables:vars.join(','),source,target,geometry};
}

const mobile=(d:Definition)=>basic(d)&&['PointOnLine','PointOnPlane','PointOnSphere','PointOnSphereChart','PointOnCircle'].includes(d.tool.name);
export function movingConstructions(definitions:readonly Definition[]){
  const next=new Map<string,string[]>(),queue=definitions.filter(mobile).map(d=>d.id);
  const marked=new Set(queue);
  for(const d of definitions)if(basic(d)&&['Midpoint','Translate','Vector','Add','Subtract'].includes(d.tool.name))
    for(const id of d.inputs){
      if(!next.has(id))next.set(id,[]);
      next.get(id)!.push(d.id);
    }
  for(const id of queue)for(const other of next.get(id)??[])if(!marked.has(other)){
    queue.push(other);marked.add(other);
  }
  return definitions.filter(d=>d.kind==='point'&&marked.has(d.id));
}

// Move one point over the *whole* exact real carrier in this separate
// query. In particular, do not use a projected preview point on a sphere
// or a display mesh to reconstruct a mathematical condition.
export function constructionLocus(root:Definition,index:Index,read:(id:string)=>GeometryValue):ResearchInput{
  const moving=new Map<string,boolean>(),seen=new Set<string>(),drivers:Definition[]=[];
  function trace(d:Definition):boolean{
    if(moving.has(d.id))return moving.get(d.id)!;
    if(seen.size>=100||seen.has(d.id))throw new Error('上游构造过多或重复成环');
    seen.add(d.id);
    if(mobile(d))drivers.push(d);
    let hit=mobile(d);
    for(const id of d.inputs){
      const input=index.get(id);
      if(!input)throw new Error('缺少上游输入');
      if(trace(input))hit=true;
    }
    moving.set(d.id,hit);return hit;
  }
  trace(root);
  if(drivers.length!==1)throw new Error('请选择只含一个路径点的构造');
  const [driver]=drivers;
  if(driver.inputs.length!==1)throw new Error('路径点有额外的驱动条件, 暂不能展开');
  const carrier=index.get(driver.inputs[0])!,path=read(carrier.id);
  if(!['line','segment','circle','sphere','plane'].includes(path.kind))throw new Error('暂不支持此载体');
  const item=snapshot(path,new Map());
  const linear=path.kind==='line'||path.kind==='segment';
  const params=linear?['t']:['u','v','w'];
  const coordinates=linear?item.lines.slice(0,3).map((s,i)=>{
    if(!s.startsWith(axes[i]+'='))throw new Error('需要仿射直线参数式');
    return '('+s.slice(2)+')';
  }):params;
  const conditions=linear?item.lines.slice(3):
    item.lines.map(s=>s.replace(/\b[xyz]\b/g,k=>params[axes.indexOf(k)]));
  const steps=[driver.name+' = '+tuple(coordinates)];
  const geometry:ConstructionNotes={title:root.name+' | 构造轨迹',assumptions:[
    '固定 '+carrier.name+' 的当前精确方程及其余参照点. '+driver.name+' 遍历载体上的有限实点, 使用世界坐标.'
  ],steps};
  if(linear){
    // Explicit extent may differ from the creating tool. In particular an
    // older tetrahedron edge can have kind=segment and no extent. State
    // that the research domain is the segment itself in that case.
    const extent=path.extent??(path.kind==='segment'?'segment':'line');
    if(extent==='segment')geometry.assumptions.push(
      (path.extent?'':'载体未声明范围, 本研究按线段处理. ')+'仅取 0 <= t <= 1, 包括两个端点, 不含延长线.');
    if(extent==='ray')geometry.assumptions.push('仅取 t >= 0, 从射线起点沿给定方向, 包括起点.');
  }
  const {result}=affineChain(root,index,d=>{
    if(d.id===driver.id)return coordinates;
    if(moving.get(d.id)||d.kind!=='point')return;
    const values=snapshot(read(d.id),new Map()).point;
    if(!values)throw new Error('需要精确的固定参照点');
    steps.push(d.name+' = '+tuple(values));
    return values.map(s=>'('+s+')');
  },steps);
  if(conditions.some(s=>s.length>mathLimits.researchTarget))throw new Error('载体条件过长');
  steps.push(root.name+' = '+tuple(axes));
  const lines=[...conditions,...axes.map((x,i)=>x+'='+result[i])];
  return {mode:'locus',variables:[...params,...axes].join(','),count:params.length,source:lines.join('\n'),geometry};
}
