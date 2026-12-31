import type {AlgebraValue} from '@projective3d/basic/algebra';
import type {Equation} from '@projective3d/contracts';
import {changeVariables,coefficient,reframeIdeal,Ring,type Polynomial} from '@projective3d/library';

type Forms=readonly Equation[];
const unsupported='暂只能投射单方程, 两个方程的交集或已核验的扭三次曲线';
const verified=new WeakMap<AlgebraValue,Forms|null>();

// A saturated basis can contain redundant higher degree relations. For the
// rational normal cubic the quadratic part has dimension three. Test the
// actual generators on its parameterization, including the extra relations.
// This is bounded substitution and linear elimination, never a basis request.
function cubic(r:Ring,forms:Polynomial[],equations:Forms,frame:Equation['frame']){
  const pivots:Polynomial[]=[],selected:Equation[]=[];
  for(const [i,p] of forms.entries()){
    if(equations[i].degree!==2)continue;
    const reduced=r.divide(p,pivots).r;
    if(!reduced.size)continue;
    pivots.push(r.monic(reduced));
    selected.push(equations[i]);
    if(selected.length===3)break;
  }
  if(selected.length!==3)return;
  const target=r.fork(['s','t']);
  const standard=['s^3','s^2*t','s*t^2','t^3'].map(text=>target.parse(text));
  const contains=(input:Polynomial[],map:Polynomial[])=>changeVariables(r,input,target,map).every(p=>!p.size);
  if(contains(forms,standard))return selected;
  if(frame){
    const local=[...standard.slice(0,3),target.parse('t^3-s^3-s^2*t-s*t^2')];
    if(contains(forms,local)||contains(reframeIdeal(r,forms,frame),standard))return selected;
  }
}

export function varietyEquations(value:AlgebraValue):Forms{
  const cached=verified.get(value);
  if(cached===null)throw new Error(unsupported);
  if(cached)return cached;
  const equations=(value.generators??value.equations) as Forms|undefined;
  const names=(value.space as {names?:string[]}|undefined)?.names;
  if(!equations||names&&names.length!==4)throw new Error('投射到 3D 需要四元齐次方程组');
  if(!equations.length)throw new Error('零理想的整个射影空间无法投射');
  if(equations.length>80)throw new Error('投射方程数超出预算');
  const frame=(value.frame as Equation['frame'])??equations[0].frame;
  if(value.frameId&&!frame)throw new Error('缺少原四面体标架');
  const source=equations.map(e=>{
    if(!e.terms.length||!Number.isSafeInteger(e.degree)||e.degree<1||e.degree>12)
      throw new Error('投射需要 1 至 12 次的非零齐次方程');
    if(e.frame&&JSON.stringify(e.frame)!==JSON.stringify(frame))throw new Error('请先将方程换到同一标架');
    return frame&&!e.frame?{...e,frame}:e;
  });
  let picked:Forms|undefined=source;
  if(source.length>2&&!(value.verifiedCubic&&source.length===3&&source.every(e=>e.degree===2))){
    const r=new Ring([...'xyzw']);
    const forms=source.map(e=>{
      const p:Polynomial=new Map();
      for(const {powers,coefficient:c} of e.terms){
        if(powers.length!==4||powers.some(n=>!Number.isSafeInteger(n)||n<0)||
          powers.reduce((a,b)=>a+b,0)!==e.degree||c.length>2470||!/^-?\d+(?:\/[1-9]\d*)?$/.test(c))
          throw new Error('投射需要四元有理齐次式');
        r.append(p,[...powers],coefficient(c));
      }
      if(!p.size)throw new Error('齐次方程不能恒为零');
      return p;
    });
    picked=cubic(r,forms,source,frame);
  }
  verified.set(value,picked??null);
  if(!picked)throw new Error(unsupported);
  return picked;
}
