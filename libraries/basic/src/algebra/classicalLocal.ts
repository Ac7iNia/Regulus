import {bezout,changeVariables,divide,encode,finiteRationalPoints,intersectIdeals,localAt,localLength,
  singularIdeal,tangentCone,zero,type Polynomial as P,type Ring} from '@projective3d/library';
import {isClassical,ringOf,setValue,showForms,type Classical,type Evidence,type Space} from './classicalTypes.ts';
import {integer,requireArgs,sequence,type Resolve} from './extendedCommon.ts';
import {readMatrix} from './matrices.ts';
import {parseReal} from './scalar.ts';
import type {AlgebraValue} from './types.ts';
import {coneEvidence} from '../singular-cone.ts';

const arity=new Map([['SingularLocus',1],['TangentCone',2],['Multiplicity',2],
  ['IntersectionMultiplicity',3],['Bezout',2]]);
const evidence=(label:string,value:string|number):Evidence=>({label,value:String(value)});
const degree=(f:P)=>new Set([...f.values()].map(t=>t.powers.reduce((s,k)=>s+k,0)));
const pointText=(point:string[],projective=true)=>'('+point.join(projective?':':', ')+')';

function readPoint(source:Classical,raw:string,resolve:Resolve){
  const {space}=source;
  if(raw.startsWith('['))return sequence(raw).map(s=>encode(parseReal(s.trim().replace(/\s*\/\s*/,'/'))));
  const value=resolve(raw);
  if(!value||value.kind!=='matrix'||value.approximate||value.precision&&(value.precision as {tier:string}).tier!=='exact')
    throw new Error('需要有理坐标列表或精确的点坐标列');
  if(source.local&&value.pointId)throw new Error('切锥需要局部方向坐标');
  if(space.frameId!==value.frameId||JSON.stringify(space.frame)!==JSON.stringify(value.vertices))
    throw new Error('点坐标与对象标架不同, 请先换基');
  const values=readMatrix(value).map(row=>{
    if(row.length!==1||row[0][1][0])throw new Error('需要精确的有理坐标列');
    return row[0][0];
  });
  // Coordinates and Barycentric contain homogeneous representatives.
  // In an explicit chart the linear form, not the final axis, is the weight.
  if(source.kind==='affineSet'&&value.pointId){
    const chart=source.chart as {space:Space;linear:P;pivot:number}|undefined;
    if(values.length!==4||space.names.length!==3)throw new Error('点坐标列与仿射图的维数不一致');
    let weight=values[3];
    if(chart){
      const r=ringOf({...source,space:chart.space});
      const [p]=changeVariables(r,[chart.linear],r,values.map(q=>r.scalar(q)));
      weight=p.size?r.leading(p).value:zero;
    }else if(space.frame)throw new Error('重心坐标列需要指定仿射图');
    if(!weight[0])throw new Error('点不在该仿射图上');
    return values.filter((_,i)=>i!==(chart?.pivot??3)).map(q=>encode(divide(q,weight)));
  }
  return values.map(encode);
}

function planeCurves(r:Ring,left:Classical,right:AlgebraValue|undefined){
  if(left.kind!=='projectiveSet'||!isClassical(right)||right.kind!=='projectiveSet')
    throw new Error('需要两条同一射影平面内的曲线');
  const a=left.space,b=right.space;
  if(!a.id||a.id!==b.id||a.order!==b.order||a.names.join()!==b.names.join()||b.quotient)
    throw new Error('曲线母环不同, 请先显式换环');
  if(a.frameId!==b.frameId||JSON.stringify(a.frame)!==JSON.stringify(b.frame))
    throw new Error('曲线的标架不同, 请先换基');
  if(![3,4].includes(a.names.length))throw new Error('需要三元射影平面或四元射影空间中的平面曲线');
  const rows=[left,right].map(source=>{
    if(source.forms.some(f=>degree(f).size>1))throw new Error('曲线需要齐次方程');
    return r.basis(source.forms);
  });
  let plane:P|undefined,drop=-1;
  if(a.names.length===4){
    // A line may be supplied as any two planes. Their row spans, rather
    // than the spelling of either equation, determine common carriers.
    const linear=rows.map(fs=>fs.filter(f=>degree(f).has(1)));
    plane=intersectIdeals(r,linear[0],linear[1]).find(f=>degree(f).has(1));
    if(!plane)throw new Error('两条曲线没有共同载平面');
    drop=r.leading(plane).powers.indexOf(1);
  }
  const ring=plane?r.fork(r.names.filter((_,i)=>i!==drop)):r;
  const images=r.names.map((_,i)=>i===drop?ring.scalar(zero):ring.variable(drop>=0&&i>drop?i-1:i));
  const forms=rows.map(fs=>{
    if(plane){
      const reduced=fs.map(f=>r.divide(f,[plane!]).r);
      fs=ring.basis(changeVariables(r,reduced,ring,images));
    }
    if(fs.length!==1||degree(fs[0]).has(0))throw new Error('载平面内需要单个正次数方程定义的曲线');
    return fs[0];
  });
  function lift(point:string[]){
    if(!plane)return point;
    const full=point.slice();
    full.splice(drop,0,'0');
    const expression=r.divide(r.variable(drop),[plane]).r;
    const [p]=changeVariables(r,[expression],r,full.map(s=>r.scalar(parseReal(s))));
    full[drop]=p.size?encode(r.leading(p).value):'0';
    return full;
  }
  return {ring,forms,plane,drop,lift};
}

function intersection(r:Ring,source:Classical,other:AlgebraValue|undefined,point?:string[]){
  const {ring,forms,plane,drop,lift}=planeCurves(r,source,other);
  const proof=[evidence('载平面',plane?r.print(plane)+' = 0':'ℙ²'),evidence('平面方程',showForms(ring,forms))];
  function length(p:string[]){
    const chart=localAt(ring,forms,p,true);
    return localLength(chart.ring,chart.forms);
  }
  if(point){
    if(plane)localAt(r,[plane],point,true);
    const value=length(point.filter((_,i)=>i!==drop));
    proof.push(evidence('共同点',pointText(point)),evidence('局部长度',value));
    return {...integer(value),classical:true,detail:'原点各阶截断长度已稳定',evidence:proof};
  }
  const total=bezout(ring,forms[0],forms[1]);
  const points=total<=16?finiteRationalPoints(ring,forms,true):[];
  let accounted=0;
  for(const p of points){
    const k=length(p);
    proof.push(evidence(pointText(lift(p)),k));
    accounted+=k;
  }
  if(accounted>total)throw new Error('已核局部和超过 Bézout 总数');
  proof.push(evidence('复射影总交数',total),evidence('已核局部和',accounted),evidence('未分配余量',total-accounted));
  return {...integer(total),classical:true,detail:accounted===total?'无公共分量, 已核验全部交点及重数':
    '无公共分量, 仍有交数未分配',evidence:proof};
}

export function localOperation(id:string,source:Classical,args:string[],resolve:Resolve):AlgebraValue|undefined{
  const count=arity.get(id);
  if(!count)return;
  requireArgs(id,args,count);
  if(!isClassical(source)||!['projectiveSet','affineSet'].includes(source.kind)||source.space.quotient)
    throw new Error('需要仿射或射影零集');
  const {space,forms}=source,r=ringOf(source),projective=source.kind==='projectiveSet';
  if(id==='Bezout'||id==='IntersectionMultiplicity')
    return intersection(r,source,resolve(args[1]),args[2]===undefined?undefined:readPoint(source,args[2],resolve));
  const proof=[evidence('定义理想',showForms(r,forms))];
  if(id==='SingularLocus'){
    const result=singularIdeal(r,forms,projective,space.frame);
    proof.push(evidence('奇异理想',showForms(r,result.forms)),evidence('奇异集维数',result.dimension<0?'空集':result.dimension));
    let detail=result.detail;
    if(result.dimension===0){
      const points=finiteRationalPoints(r,result.forms,projective);
      detail=detail.replace('未枚举坐标','仅列已核有理点');
      proof.push(evidence('已核有理点',points.map(p=>pointText(p,projective)).join(', ')||'暂无'));
    }
    return {...setValue(space,result.forms,projective),detail,evidence:proof,chart:source.chart,local:source.local};
  }
  const point=readPoint(source,args[1],resolve);
  const cone=tangentCone(r,forms,point,projective);
  const normalized=projective?point.map(s=>encode(divide(parseReal(s),parseReal(point[cone.pivot])))):point;
  proof.push(evidence('中心',pointText(normalized,projective)));
  if(projective)proof.push(evidence('仿射片',space.names[cone.pivot]+' = 1'));
  proof.push(evidence('切锥理想',showForms(cone.ring,cone.forms)),evidence('点重数',cone.multiplicity));
  if(id==='Multiplicity')return {...integer(cone.multiplicity),classical:true,detail:'局部重数',evidence:proof};
  proof.push(...coneEvidence(cone.ring,cone.forms,cone.multiplicity));
  const local:Space={id:space.id+'/local/'+cone.pivot+'/'+normalized.join(','),
    names:cone.ring.names,order:space.order};
  return {...setValue(local,cone.forms,false),detail:'以指定点为原点的切锥',evidence:proof,
    local:{space,pivot:cone.pivot,center:normalized}};
}
