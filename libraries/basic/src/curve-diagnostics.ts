import type {GeometryValue as V,KernelPort} from '@projective3d/contracts';
import {compute,curveImage,splitEquations,conicEquationLabel,conicProfile,exactConicForm,intersectEquations,worldEquation} from '@projective3d/library';
import {inspectSingularities} from './singular-points.ts';
import {directions} from './twisted-cubic/infinity.ts';
import {conicPoint,quarticSection} from './twisted-cubic/asymptote.ts';
import {realTopology} from './projective/quartic-topology.ts';
import {affineQuartic} from './projective/quartic-section.ts';
import {requireThat} from './projective/quartics-field.ts';
import type {Report,Step} from './algebraic-diagnostics.ts';

export type Direction={real:boolean;multiplicity:number;index?:number};
export type Extraction={row:string;tool:string;indices?:number[]};
const unknown='未认证';
function section(v:V,kernel:KernelPort,degree:number):Direction[]{
  if(v.cubic)return directions(v.cubic).map((d,i)=>({...d,index:i+1}));
  if(v.kind==='circle'||v.conic||v.equations?.length===2&&v.equations.some(e=>e.degree===1)&&v.equations.some(e=>e.degree===2)){
    const form=exactConicForm(v);
    return [0,1].flatMap(i=>{
      const p=conicPoint(kernel,form,i);
      return p?[{real:p.reality==='real',multiplicity:p.multiplicity,index:i+1}]:[];
    });
  }
  requireThat(v.equations?.length===2,'无可用的齐次方程');
  const forms=v.equations.map(worldEquation);
  // Keep the original CubicIdealPoint ordering when the old chart
  // provides a complete certified list. Never mix indices across charts.
  if(v.ellipticQuartic)try{
    const at=quarticSection(forms),out:Direction[]=[];
    for(let i=0;i<4;i++){
      const point=at(i);
      if(!point)break;
      const info=compute(kernel,{protocolVersion:1,op:'point',point:point.coordinates}) as {reality:string};
      out.push({real:info.reality==='real',multiplicity:point.multiplicity,index:i+1});
    }
    if(out.reduce((n,p)=>n+p.multiplicity,0)===4)return out;
  }catch{/* A non-split extension may still admit a length certificate. */}
  const result=intersectEquations([...forms,{degree:1,terms:[{powers:[0,0,0,1],coefficient:'1'}]}],{deep:true,complex:'extended'});
  const s=result.status==='valid'&&result.value.system;
  requireThat(s&&!s.common&&!s.commonCurve&&!s.commonCurveGenerators&&!s.commonCurves?.length,'非孤立或未认证的无穷远截面');
  const out:Direction[]=[];
  for(const chart of s.charts){
    if(chart.status==='empty')continue;
    requireThat(chart.status==='finite'&&(!chart.nonRealReason||chart.nonRealLengthLayers?.length),'截面分离未完成');
    for(const r of chart.roots){
      requireThat(r.localMultiplicity,'局部长度未认证');
      out.push({real:true,multiplicity:r.localMultiplicity});
    }
    if(chart.nonRealLengthLayers?.length){
      for(const layer of chart.nonRealLengthLayers)for(let i=0;i<layer.count;i++)
        out.push({real:false,multiplicity:layer.localMultiplicity});
    }else for(const r of chart.complexRoots??[]){
      requireThat(r.localMultiplicity,'共轭方向局部长度未认证');
      out.push({real:false,multiplicity:r.localMultiplicity});
    }
  }
  requireThat(out.reduce((n,p)=>n+p.multiplicity,0)===degree,'截面总重数未认证');
  return out;
}

export function inspectCurve(v:V,kernel:KernelPort,extended:boolean,progress:((report:Report)=>void)|undefined,finished:readonly Step[]):Report{
  const rows=new Map<string,string>(),actions:Extraction[]=[],done=new Set(finished);
  const eq=v.equations??v.triangleCubic?.polynomial;
  const image=v.curveImage??(v.parameterMap?.variables.length===1?curveImage(v.parameterMap.polynomials,undefined,1)?.curveImage:undefined);
  let split=v.split;
  if(!split&&eq?.length===2)try{split=splitEquations(eq[0],eq[1]);}catch{/* retain unknown */}
  const complete=eq?.length===2&&split?.status==='coprime';
  if(eq&&(!v.equations||split!==v.split))v={...v,equations:eq,split};
  const pair=complete?eq.map(e=>e.degree):undefined;
  const conic=v.kind==='circle'||!!v.conic||pair?.includes(1)&&pair.includes(2);
  const smoothConic=conic&&(v.conic?.rank===3||conicProfile(v)?.inertia[2]===0);
  const knownSmooth=!!(v.cubic||v.ellipticQuartic||smoothConic);
  const degree=complete&&v.planeSection?.weights?eq[0].degree*eq[1].degree:v.cubic||v.triangleCubic?3:v.ellipticQuartic?4:conic?2:image?.degree??
    v.isogonalCurve?.degree??(v.septic?7:pair?pair[0]*pair[1]:undefined);
  const plane=conic||v.triangleCubic||image?.planar||pair?.includes(1);
  const title=degree===1?'直线':v.cubic?(v.cubic.affineType?{hyperbola:'三曲线',ellipse:'椭圆型扭三次曲线','hyperbolic-parabola':'双曲抛物型扭三次曲线',
    parabola:'抛物型扭三次曲线'}[v.cubic.affineType]:'扭三次曲线'):v.ellipticQuartic?'椭圆四次曲线':
    v.kind==='circle'?'圆':conic?conicEquationLabel(v)??'圆锥曲线':(plane?'平面':degree?'空间':'')+(degree?(['','一','二','三','四','五','六','七','八','九','十'][degree]??degree)+'次':'')+'曲线';
  const report:Report={title,rows:[],actions};
  const snapshot=():Report=>({...report,rows:[...rows],actions:actions.slice(),completed:[...done]});
  const emit=()=>progress?.(snapshot());
  rows.set('次数',degree?String(degree):unknown);
  if(knownSmooth)rows.set('几何亏格',v.ellipticQuartic?'1':'0').set('孤立奇点','0');
  else if(pair&&degree)rows.set('算术亏格',String(1+degree*(pair[0]+pair[1]-4)/2));
  else if(image?.degree)rows.set('几何亏格','0');
  if(v.ellipticQuartic){
    for(const [row,n,tool] of [['奇异锥面',4,'SingularMember'],['锥顶',4,'PencilVertex'],
      ['超密切点',16,'HyperosculatingPoint'],['超密切平面',16,'HyperosculatingPlane'],['主弦',24,'PrincipalChord']] as const){
      rows.set(row,String(n));
      actions.push({row,tool:'Quartic'+tool+'Curve',indices:Array.from({length:n},(_,i)=>i+1)});
    }
    rows.set('双切平面','4 个一参数族');
  }
  emit();
  if(!done.has('section')){
    if(degree&&(extended||degree<=6))try{
      const list=section(v,kernel,degree);
      requireThat(list.reduce((n,d)=>n+d.multiplicity,0)===degree,'截面总重数未认证');
      report.directions=conic&&!smoothConic?list.map(({real,multiplicity})=>({real,multiplicity})):list;
      if(knownSmooth){
        const simple=list.filter(d=>d.multiplicity===1);
        rows.set('渐近线',String(simple.length));
        if(simple.length&&simple.every(d=>d.index))actions.push({row:'渐近线',tool:v.kind==='circle'?'AsymptoteCircle':'Asymptote',indices:simple.map(d=>d.index!)});
      }
    }catch{rows.set('无穷远截面',unknown);}
    if(v.ellipticQuartic)try{
      const a=report.affine=affineQuartic(v,kernel,report.directions);
      report.title=a.label;
      rows.set('无穷远交型',a.partition+(a.realType?' ('+a.realType+')':''));
      rows.set('j 不变量',typeof a.j==='string'?a.j:a.j[1]==='0'?a.j[0]:'('+a.j[0]+') + ('+a.j[1]+')i');
    }catch{rows.set('无穷远交型',unknown);}
    if(v.ellipticQuartic&&v.equations?.length===2){
      if(report.directions&&report.affine?.realType){
        const simple=report.directions.filter(d=>d.multiplicity===1);
        rows.set('实渐近线',String(simple.filter(d=>d.real).length));
        rows.set('非实渐近线',String(simple.filter(d=>!d.real).length));
        rows.set('共轭方向对',String(report.directions.filter(d=>!d.real).length/2));
      }
      emit();
      try{
        const t=report.topology=realTopology(v,kernel,report.directions);
        rows.set('实奇异锥面',String(t.realCones));
        rows.set('实射影分支',t.projective?String(t.projective):'0 (空实集)');
        if(t.distribution?.length)rows.set('各分支无穷远交型',t.distribution.map(p=>p.join('+')||'无').join(' / '));
        if(t.bounded!==undefined)rows.set('有界实分支',String(t.bounded));
        if(t.unbounded!==undefined)rows.set('无界实分支',String(t.unbounded));
      }catch{rows.set('实射影分支',unknown);}
    }
    done.add('section');
    emit();
  }
  if(!knownSmooth&&!done.has('singular')&&eq?.length===2&&(extended||degree&&degree<=6)){
    try{
      const s=inspectSingularities(v,kernel);
      rows.set('孤立奇点',s.incomplete?(s.points.length?'已认证 '+s.points.length:unknown):String(s.points.length));
      if(s.positiveDimensional)rows.set('奇异分量','有');
      if(s.points.length&&(!v.triangleCubic||!v.triangleCubic.vertices))actions.push({row:'孤立奇点',tool:'SingularPointsCurve'});
      if(!s.incomplete&&!s.positiveDimensional&&!s.points.length&&pair){
        rows.set('几何亏格',rows.get('算术亏格')!);
        if(plane&&degree===4){
          rows.set('双切线','28 (含超切, 复域)');
          if(v.discriminantNet)actions.push({row:'双切线',tool:'NetBitangents'});
        }
      }
    }catch{rows.set('孤立奇点',unknown);}
    done.add('singular');
  }
  return snapshot();
}
