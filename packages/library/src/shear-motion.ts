import type {Equation} from '@projective3d/contracts';
import {frameRevision} from './equation-revision.ts';
import {coefficient,plus,times,type Rational as Q} from './polynomial.ts';
import {difference,divide,encode} from './roots.ts';

type Rows=Equation['terms'];
type Image={degree:number;frame:string;input:Rows;world:Rows};

function samePowers(a:Rows,b:Rows){
  if(a.length!==b.length)return false;
  for(let i=0;i<a.length;i++){
    const p=a[i].powers,q=b[i].powers;
    if(p[0]!==q[0]||p[1]!==q[1]||p[2]!==q[2]||p[3]!==q[3])return false;
  }
  return true;
}

// A slider that is affine in coefficient space need not be linear in
// time. Determine its parameter from one nonconstant row, then verify
// every coefficient by exact cross multiplication, including constants.
function parameter(a:Rows,b:Rows,c:Rows){
  let ratio:Q|undefined;
  for(let i=0;i<c.length;i++){
    const x=a[i].coefficient,y=b[i].coefficient,z=c[i].coefficient;
    if(x===y){if(x!==z)return;continue;}
    const p=coefficient(x),q=coefficient(y),r=coefficient(z);
    if(!ratio){
      const delta=difference(q,p);
      if(!delta[0])return;
      ratio=divide(difference(r,p),delta);
    }else if((r[0]*p[1]-p[0]*r[1])*q[1]*ratio[1]!==(
              q[0]*p[1]-p[0]*q[1])*r[1]*ratio[0])return;
  }
  return ratio;
}

// A fixed change of variables is Q-linear. Keep at most two short
// verified images. The caller has already checked the full cost and bit
// bounds for this input, independently of any earlier computation.
export function shearHistory(){
  let base:Image|undefined,next:Image|undefined;
  return function(e:Equation,affine:Rows,convert:()=>Equation){
    if(!e.frame||affine.length>256||affine.some(t=>t.coefficient.length>64))return convert();
    const frame=frameRevision(e.frame),degree=e.degree;
    if(frame.length>1024)return convert();
    if(next&&(next.frame!==frame||next.degree!==degree||!samePowers(next.input,affine)))base=next=undefined;
    if(base&&next){
      const t=parameter(base.input,next.input,affine);
      if(t){
        const terms:Rows[number][]=[];
        for(let i=0;i<base.world.length;i++){
          const {coefficient:x,powers}=base.world[i],y=next.world[i].coefficient;
          if(x===y){terms.push({powers:powers.slice(),coefficient:x});continue;}
          const p=coefficient(x),v=plus(p,times(t,difference(coefficient(y),p)));
          if(v[0])terms.push({powers:powers.slice(),coefficient:encode(v)});
        }
        return {degree,terms};
      }
    }
    const world=convert();
    if(world.terms.length<=128&&world.terms.every(t=>t.coefficient.length<=128)){
      // affine is the deep-frozen private source of the checked lift.
      // Never store the editable rows returned to the display caller.
      base=next&&samePowers(next.world,world.terms)?next:undefined;
      next={degree,frame,input:affine,world:world.terms.map(t=>({powers:t.powers.slice(),coefficient:t.coefficient}))};
    }
    return world;
  };
}
