import type {
  ConstructionResult,Equation,ExactComplexInput,GeometryValue,HomogeneousInput,
  IntersectionEvaluation,KernelPort,ToolSpecification,
} from '@projective3d/contracts';
import {
  complexSectionPoint,compute,exactConicForm,intersectEquations,output,worldEquation,
} from '@projective3d/library';

const infinity:HomogeneousInput=['0','0','0','1'];
const keys=['2000','0200','0020','0002','1100','1010','1001','0110','0101','0011'];
const coefficients=(e:Equation)=>keys.map(key=>e.terms.find(t=>t.powers.join('')===key)?.coefficient??'0');
const invalid=(reason:string):ConstructionResult=>({status:'invalid',reason});
type Direction={coordinates:HomogeneousInput;multiplicity:number};

// A smooth intersection of two quadrics cuts the ideal plane in a
// scheme of length four. Solve both leading forms in a single chart
// L = x + k y + k² z = 1 so a chart boundary cannot erase multiplicity.
// At most eight k can vanish on any of the (at most) four directions.
// The auxiliary fourth coordinate homogenizes L=1, then returns to 0.
function quarticSection(pair:Equation[]){
  const forms=pair.map(e=>({degree:2,terms:e.terms.filter(t=>!t.powers[3])}));
  for(const k of [0,1,-1,2,-2,3,-3,4,-4]){
    const terms=[1,k,k*k,-1].flatMap((c,i)=>c?[{coefficient:String(c),powers:[0,1,2,3].map(j=>Number(i===j))}]:[]);
    const result=intersectEquations([...forms,{degree:1,terms}]);
    if(result.status!=='valid'||!result.value.system)throw new Error('无法精确分离四次曲线的无穷远点');
    const chart=result.value.system.charts[0];
    if(chart.status==='unresolved'||chart.status==='component')throw new Error('无穷远截面超出精确求交范围');
    if(chart.degree!==4)continue;
    const real=chart.roots;
    const complex=chart.complex?.factors.reduce((n,f)=>n+f.nonReal,0)??0;
    return (index:number):Direction|undefined=>{
      if(index<0||index>=real.length+complex)return;
      const root=index<real.length?real[index]:undefined;
      const other=root?undefined:complexSectionPoint(result.value,index-real.length+1);
      const p=root?.exact??other?.coordinates;
      if(!p)throw new Error('无穷远点的精确坐标超出当前数域');
      return {coordinates:[p[0],p[1],p[2],'0'],multiplicity:root?.multiplicity??other!.multiplicity};
    };
  }
  throw new Error('未能核验四次曲线无穷远截面的总重数');
}
const sections=new WeakMap<GeometryValue,ReturnType<typeof quarticSection>>();

function conicPoint(kernel:KernelPort,{plane,coefficients}:ReturnType<typeof exactConicForm>,index:number):Direction|undefined{
  const data=compute(kernel,{protocolVersion:1,op:'construct',tool:'IntersectConicPlane',
    planes:[plane,infinity],coefficients,scalars:['1'],includeSolutions:true}) as IntersectionEvaluation;
  return data.solutionSet.entries[index];
}

export const asymptote:ToolSpecification['evaluate']=(definition,[curve,point],kernel)=>{
  const ideal=definition.kind==='point';
  const pair=curve.ellipticQuartic&&curve.equations?.length===2?curve.equations:undefined;
  if(!pair&&!curve.conic&&curve.kind!=='circle'&&!(curve.equations?.length===2&&
    curve.equations.some(e=>e.degree===1)&&curve.equations.some(e=>e.degree===2)))
    return invalid('请选择二次曲线, 扭三次曲线或椭圆四次曲线');
  if(curve.conic&&curve.conic.rank!==3)return invalid('退化二次曲线没有唯一的渐近线构造');
  try{
    const world=pair?.map(worldEquation);
    const args=definition.parameters.scalars??[];
    const index=Number(args[0])-1;
    if(point?args.length:args.length!==1||!Number.isInteger(index)||index<0)return invalid('请输入正整数序号');
    const conic=world?undefined:exactConicForm(curve);
    if(conic&&[0,1,2].every(i=>compute(kernel,{protocolVersion:1,op:'incident',plane:conic.plane,
      point:[i===0?'1':'0',i===1?'1':'0',i===2?'1':'0','0']})))
      return invalid('二次曲线位于无穷远平面内, 没有仿射渐近线');
    let selected:Direction|undefined;
    if(!point){
      if(conic)selected=conicPoint(kernel,conic,index);
      else{
        let at=sections.get(curve);
        if(!at)sections.set(curve,at=quarticSection(world!));
        selected=at(index);
      }
    }
    const raw=point?.coordinates??selected?.coordinates;
    if(!raw)return invalid('没有这个序号的无穷远点');
    const {coordinates,location}=compute(kernel,{protocolVersion:1,op:'point',point:raw}) as
      {coordinates:HomogeneousInput;location:string};
    if(location!=='at-infinity')return invalid('请选择曲线上的无穷远点');
    // TangentPlane checks incidence in the original quadric, including
    // singular carriers. For conics, polarity also verifies plane
    // membership and rank three of the restricted form.
    const tangent=(form:readonly ExactComplexInput[])=>compute(kernel,{protocolVersion:1,op:'construct',
      tool:'TangentPlane',coefficients:form,points:[coordinates]}) as GeometryValue;
    let line:GeometryValue;
    if(world){
      const planes=world.map(e=>tangent(coefficients(e)).coordinates!);
      line=compute(kernel,{protocolVersion:1,op:'construct',tool:'IntersectPlanes',planes}) as GeometryValue;
    }else{
      const {plane,coefficients}=conic!;
      tangent(coefficients);
      line=compute(kernel,{protocolVersion:1,op:'construct',tool:'ConicPolarity',
        points:[coordinates],planes:[plane],coefficients}) as GeometryValue;
    }
    if(ideal)return output(kernel,{kind:'point',coordinates,points:[coordinates],multiplicity:selected!.multiplicity});
    if(line.points.every(p=>compute(kernel,{protocolVersion:1,op:'incident',point:p,plane:infinity})))
      return invalid('重无穷远点处的切线在无穷远平面内, 没有仿射渐近线');
    return output(kernel,{...line,extent:definition.parameters.extent??'line'});
  }catch(error){
    if(error instanceof Error)return {status:'unsupported',reason:error.message};
    throw error;
  }
};
