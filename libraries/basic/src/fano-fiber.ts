import type {Equation,ExactComplexInput as Z,GeometryValue,KernelPort} from '@projective3d/contracts';
import {coefficient,compute,geometryRequest,univariate as poly,withRingBudget,type Ring,type Rational as Q} from '@projective3d/library';
import {chartLines} from './fano-lines.ts';
import {certifiedLineFamily} from './classic-lines.ts';
import {familyFiber} from './fano-family-fiber.ts';
import {axes,localCoordinates,pair,rational} from './singular-polynomial.ts';

// A pencil of transversals in a plane gives an algebraic correspondence
// from P¹ to the Fano scheme. Its fibres need not be singletons, or even
// finite. Two pencils also cut plane components. Solving one such fibre
// does not certify a rational parametrization or a global enumeration.
function incidence(kernel:KernelPort,e:Equation,line:GeometryValue){
  if(line?.kind!=='line'||line.points.length!==2||line.approximate||line.precision&&line.precision.tier!=='exact')
    throw new Error('截取直线族需要精确参数直线');
  const [u,v]=line.points.map(p=>localCoordinates(kernel,p,e.frame));
  const {plucker}=compute(kernel,{protocolVersion:1,op:'line',line:[u,v],normalize:true}) as {plucker:Z[]};
  const q=axes.map(()=>Array<Q>(4).fill(poly.zero));
  let h=0;
  for(const i of axes)for(const j of axes)if(i<j){
    const [a,b]=pair(plucker[h++]);
    if(b!=='0'||!rational.test(a))throw new Error('参数直线在曲面标架中需要有理 Plücker 坐标');
    q[i][j]=coefficient(a);
    q[j][i]=poly.negate(q[i][j]);
  }
  // The chart line is spanned by (1,0,a,c) and (0,1,b,d) in the
  // order i,j,k,l. Expand its wedge with the given line, retaining
  // the quadratic minor. In particular, coincident lines are incident.
  function equation(r:Ring,i:number,j:number,k:number,l:number){
    const row=r.scalar(q[k][l]);
    r.append(row,[1,0,0,0],poly.negate(q[i][l]));
    r.append(row,[0,1,0,0],poly.negate(q[j][l]));
    r.append(row,[0,0,1,0],q[i][k]);
    r.append(row,[0,0,0,1],q[j][k]);
    r.append(row,[1,0,0,1],q[i][j]);
    r.append(row,[0,1,1,0],poly.negate(q[i][j]));
    return row;
  }
  return {equation,q};
}

export function fanoFiber(kernel:KernelPort,e:Equation,lines:readonly GeometryValue[]){
  return withRingBudget(()=>{
    if(lines.length<1||lines.length>2)throw new RangeError('请选择一条或两条参数直线');
    if(!Number.isSafeInteger(e.degree)||e.degree<1||!e.terms.length||
      e.terms.some(t=>!rational.test(t.coefficient)||t.powers.length!==4||
        t.powers.some(n=>!Number.isSafeInteger(n)||n<0)||t.powers.reduce((a,b)=>a+b,0)!==e.degree))
      throw new Error('直线族纤维需要非零的有理齐次曲面');
    if(e.degree>63)throw new Error('直线族纤维的坐标片次数超出预算');
    const conditions=lines.map(l=>incidence(kernel,e,l));
    const members=familyFiber(kernel,e,conditions.map(c=>c.q))??
      chartLines(kernel,e,(r,i,j,k,l)=>conditions.map(c=>c.equation(r,i,j,k,l)));
    const result=certifiedLineFamily(kernel,e,members,'local');
    if(result.status!=='valid')return result;
    // Check incidence independently after the change to world coordinates,
    // using the very same normalized Plücker vector that will be published.
    for(const {plucker} of result.value.lineFamily!.members){
      const member=compute(kernel,geometryRequest('PluckerLine',[],plucker)) as GeometryValue;
      for(const carrier of lines){
        const test=compute(kernel,geometryRequest('Klein:KleinPair',[member,carrier])) as {meet:boolean};
        if(!test.meet)throw new Error('纤维直线与给定参数直线的关联未通过核验');
      }
    }
    return result;
  });
}
