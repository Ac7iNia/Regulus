import {usePrecision} from './Precision';
import {Formula} from './Formula';
import {formulaLatex} from './formulaMath';
import {exactCosineLatex,exactSqrtLatex} from './exactRadical';
import {MathBlock,PropDrawer} from './PropertyPrimitives';
import {coefficient,difference,divide,encode,fraction,numeric,plus,times,type Rational} from '@projective3d/library';

const tex=(s:string)=>formulaLatex(s)??s;
const rationalPattern=/^-?\d+(?:\/\d+)?$/;
const validVertex=/^[A-Za-z][A-Za-z0-9_'′₀-₉]*$/;

function bigGcd(a:bigint,b:bigint):bigint{
  a=a<0n?-a:a;
  b=b<0n?-b:b;
  while(b)[a,b]=[b,a%b];
  return a;
}
function parseRational(s:string):Rational|null{
  if(!rationalPattern.test(s))return null;
  try{
    const [n,d]=coefficient(s);
    return d===0n?null:fraction(n,d);
  }catch{
    return null;
  }
}
function safeNumber(q:Rational):number|null{
  try{
    const v=numeric(encode(q));
    return Number.isFinite(v)?v:null;
  }catch{
    return null;
  }
}
function safeSqrt(q:Rational):number|null{
  if(q[0]<0n)return null;
  if(q[0]===0n)return 0;
  const v=safeNumber(q);
  return v!==null&&v>=0?Math.sqrt(v):null;
}

export function TriangleMetrics({sideSquares,vertices}:{sideSquares:readonly string[];vertices:readonly string[]}){
  const precision=usePrecision();
  if(sideSquares.length!==3)return null;
  const approx=(n:number|null,suffix='')=>n===null?undefined:<Formula>{'\\approx '+Number(n.toPrecision(precision))+suffix}</Formula>;
  const rawVertices=vertices.length===3&&vertices.every(v=>validVertex.test(v))?vertices:['A','B','C'];
  const vertexTex=rawVertices.map(v=>tex(v));
  const edgeLabel=(i:number)=>{
    const j=(i+1)%3,k=(i+2)%3;
    return /^[A-Za-z]$/.test(rawVertices[j])&&/^[A-Za-z]$/.test(rawVertices[k])
      ?rawVertices[j]+rawVertices[k]
      :vertexTex[j]+vertexTex[k];
  };
  const angleLabel=(i:number)=>'\\alpha_{'+vertexTex[i]+'}';

  const parsed=sideSquares.map(parseRational);
  const rationals=parsed.every((q):q is Rational=>q!==null)?parsed:null;

  let areaSq:Rational|null=null;
  let angles:{label:string;num:string;denSq:string;degrees:number|null}[]|null=null;
  if(rationals){
    const [s0,s1,s2]=rationals;
    const cross=plus(plus(times(s0,s1),times(s1,s2)),times(s2,s0));
    const sqSum=plus(plus(times(s0,s0),times(s1,s1)),times(s2,s2));
    areaSq=divide(difference(times([2n,1n],cross),sqSum),[16n,1n]);
    if(areaSq[0]>0n&&rationals.every(([n])=>n>0n)){
      const lcmDen=rationals.reduce((acc,[,d])=>(acc/bigGcd(acc,d))*d,1n);
      const scaled=rationals.map(([n,d])=>n*(lcmDen/d));
      const common=scaled.reduce((acc,v)=>bigGcd(acc,v),0n);
      const u=common>0n?scaled.map(v=>v/common):scaled;
      angles=[0,1,2].map(i=>{
        const j=(i+1)%3,k=(i+2)%3;
        let num=u[j]+u[k]-u[i];
        let denSq=4n*u[j]*u[k];
        if(num===0n){
          denSq=u[j]*u[k];
        }else{
          while(num%2n===0n&&denSq%4n===0n){
            num/=2n;
            denSq/=4n;
          }
        }
        const det=denSq-num*num;
        let degrees:number|null=null;
        if(det>0n){
          const sinVal=safeSqrt(fraction(det,denSq));
          const cosMag=safeSqrt(fraction(num*num,denSq));
          if(sinVal!==null&&cosMag!==null)degrees=Math.atan2(sinVal,num<0n?-cosMag:cosMag)*180/Math.PI;
        }
        return {label:angleLabel(i),num:String(num),denSq:String(denSq),degrees};
      });
    }
  }

  return <>
    {areaSq&&<PropDrawer name="detail:tri-area" title="面积"
      meta={areaSq[0]>0n?approx(safeSqrt(areaSq)):areaSq[0]===0n?<Formula>0</Formula>:undefined}>
      {areaSq[0]>0n?<MathBlock compact><Formula>{'S = '+exactSqrtLatex(encode(areaSq))}</Formula></MathBlock>
        :areaSq[0]===0n?<MathBlock compact><Formula>S = 0</Formula></MathBlock>
        :<div className="prop-note">退化三角形</div>}
    </PropDrawer>}
    <PropDrawer name="detail:tri-edges" title="边长">
      {sideSquares.map((sq,i)=>{
        const label=edgeLabel(i);
        return <MathBlock key={i} compact label={<Formula>{label}</Formula>} meta={approx(parsed[i]?safeSqrt(parsed[i]):null)}>
          <Formula>{exactSqrtLatex(sq)}</Formula>
        </MathBlock>;
      })}
    </PropDrawer>
    {angles&&<PropDrawer name="detail:tri-angles" title="内角">
      {angles.map((a,i)=><MathBlock key={i} compact label={<Formula>{a.label}</Formula>} meta={approx(a.degrees,'°')}>
        <Formula>{'\\cos('+tex(a.label)+') = '+exactCosineLatex(a.num,a.denSq)}</Formula>
      </MathBlock>)}
    </PropDrawer>}
  </>;
}
