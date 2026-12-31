import {one,trim,type Interval,type Poly} from './roots.ts';
import {interpolationQuotient,residueProduct} from './selected-quotient.ts';
import {residueField} from './form-factors-residue.ts';
import {denseImageProposal,incompatibleImage} from './selected-dense-image.ts';

// Reject near misses before building a rational inverse. A zero
// modular remainder is only a candidate, never an acceptance test.
function modularTest(f:Poly,g:Poly){
  const work={left:2_000_000};
  for(const prime of [65537,65521]){
    const {residue,div,mul,inverseMod}=residueField(prime,work);
    const a=f.map(residue),b=g.map(residue);
    if(a.includes(undefined)||b.includes(undefined))continue;
    const modulus=a as number[],source=b as number[];
    return (p:Poly,q:Poly)=>{
      const inv=inverseMod(q.map(residue) as number[],modulus);
      const u=div(mul(p.map(residue) as number[],inv),modulus).r;
      let v:number[]=[];
      for(let i=source.length-1;i>=0;i--){
        v=div(mul(v,u),modulus).r;
        v[0]=((v[0]??0)+source[i])%prime;
      }
      return !v.some(Boolean);
    };
  }
}

// Propose y=(c+u*x+v*x²+w*x³)/(a+b*x+d*x²). Fractional parts remove the
// unknown integer c. Two short tables replace a six-dimensional loop.
// No accuracy of the 48-bit samples is assumed during certification.
function shortImage(f:Poly,g:Poly,main:Interval,child:Interval,verify:(p:Poly)=>boolean){
  const unit=1n<<48n;
  const sample=([[x,d]]:Interval)=>x*unit/d;
  const x=sample(main),y=sample(child);
  if([x,y].some(v=>v< -8n*unit||v>8n*unit))return;
  const test=modularTest(f,g);
  if(!test)return;
  const x2=x*x/unit,x3=x*x2/unit,xy=x*y/unit,x2y=x2*y/unit;
  // 33³ < 65536. An offset of one reserves zero as end-of-list.
  const head=new Uint16Array(65536),next=new Uint16Array(33**3+1),values:bigint[]=[];
  const bucket=(v:bigint)=>Number((v>>32n)&65535n);
  let id=0;
  for(let i=-16n;i<=16n;i++)for(let j=-16n;j<=16n;j++)for(let k=-16n;k<=16n;k++){
    const t=i*x+j*x2+k*x3,h=bucket(t);
    values[++id]=t;
    next[id]=head[h];
    head[h]=id;
  }
  let attempts=0;
  for(let a=0n;a<=16n;a++)for(let b=-16n;b<=16n;b++)for(let d=-16n;d<=16n;d++){
    if(!a&&(b<0n||!b&&d<=0n))continue;
    const t=a*y+b*xy+d*x2y,h=bucket(t);
    for(let k=-1;k<=1;k++)for(let m=head[(h+k)&65535];m;m=next[m]){
      const delta=t-values[m],c=(delta+unit/2n)>>48n,error=delta-c*unit;
      if(error< -(1n<<18n)||error>1n<<18n)continue;
      if(++attempts>8)return;
      const digit=(v:number)=>BigInt(Math.floor((m-1)/v)%33-16);
      const p=trim([[c,1n],[digit(1089),1n],[digit(33),1n],[digit(1),1n]]);
      const q=trim([[a,1n],[b,1n],[d,1n]]);
      if(!p.length)continue;
      let image:Poly;
      try{
        if(!test(p,q))continue;
        image=interpolationQuotient(f,p,q);
      }catch{continue;}
      if(verify(image))return image;
    }
  }
}

export function rationalImage(f:Poly,g:Poly,main:Interval,child:Interval,verify:(p:Poly)=>boolean){
  // The equal-degree search in selected-join requires the full remainder
  // g(image) mod f to vanish. Never apply this test to a local component.
  const equal=f.length===g.length;
  if(equal&&incompatibleImage(f,g))return;
  const short=shortImage(f,g,main,child,verify);
  if(short)return short;
  if(!equal&&incompatibleImage(f,g))return;
  const proposal=denseImageProposal(f,g,main,child);
  if(!proposal)return;
  const {p,q}=proposal;
  // A bad reduction does not rule out an invertible denominator over Q.
  try{if(modularTest(f,g)?.(p,q)===false)return;}catch{/* Check directly below. */}
  try{
    const inverse=interpolationQuotient(f,[one],q);
    const identity=residueProduct(f,q,inverse);
    if(identity.length!==1||identity[0][0]!==identity[0][1])return;
    const image=residueProduct(f,p,inverse);
    if(verify(image))return image;
  }catch{/* Keep the ordinary compositum fallback on exhaustion. */}
}
