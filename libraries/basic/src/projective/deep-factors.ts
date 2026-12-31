import {endomorphism} from './plane-action.ts';
import {Linear,fail,matrix,tr,unit,world,zero,type Mat,type Row,type V,type Z} from './dynamics-linear.ts';
import {eigenvalues,fixedSpaces} from './dynamics-frame.ts';
import {normalize} from './dynamics-action.ts';

export function matrices(items:Mat[]):V{
  return {kind:'list',points:[],list:{element:'matrix',items:items.map(matrix)}};
}

type Chain={lambda:Z;basis:Row[]};

// Descending kernel filtration. Pick a head v only when all of
// v, Nv, ... N^(k-1)v add k new independent columns.
function chains(o:Linear,h:V){
  const a=world(h),all:Chain[]=[],columns:Row[]=[];
  for(const root of eigenvalues(o,h).list!.items){
    const lambda=root.measure!.value,n=o.sub(a,unit(4,lambda));
    const powers=[unit() as Mat];
    for(let k=1;k<=4;k++)powers.push(o.mul(n,powers[k-1]));
    for(let k=4;k>0;k--){
      const ker=o.basis(powers[k]);
      for(const v of tr(ker)){
        if(columns.length+k>4)break;
        const basis=powers.slice(0,k).map(m=>o.mul([v],tr(m))[0]);
        if(o.rank([...columns,...basis])!==columns.length+k)continue;
        all.push({lambda,basis});
        columns.push(...basis);
      }
    }
  }
  if(columns.length!==4)fail('特征链未能张成整个空间','unsupported');
  return all;
}

function isInvolution(o:Linear,a:Mat){return !o.identity(a)&&o.identity(o.mul(a,a));}

// H=U V with U²~V²~I iff V H V^{-1}=c H^{-1}.
// Eigenvalues must pair by λ -> c/λ with equal Jordan block lengths.
// Send a paired chain head to the opposite head, then transport the
// other vectors by c H^{-1} - λI. The substitution is involutive,
// also on a single Jordan block with λ²=c.
export function factor(o:Linear,h:V,prescribed?:V):[Mat,Mat]{
  const a=world(h);
  function checked(v:Mat):[Mat,Mat]|undefined{
    const u=o.mul(a,v);
    if(!isInvolution(o,u)||!isInvolution(o,v))return;
    if(!o.proportional(o.mul(u,v),a))fail('对合分解未通过复合回代','unsupported');
    return [world(o.map(u)),world(o.map(v))];
  }
  if(prescribed)return checked(world(prescribed))??fail('指定的右因子或补因子并非非恒等对合');
  const blocks=chains(o,h),inverse=o.inv(a);
  const source=o.inv(tr(blocks.flatMap(b=>b.basis)));
  for(const candidate of blocks){
    const c=o.dot([blocks[0].lambda],[candidate.lambda]),b=o.scale(inverse,c);
    const pair=blocks.map(()=>-1);
    let valid=true;
    for(const [i,{lambda,basis}] of blocks.entries()){
      if(pair[i]!==-1)continue;
      const j=blocks.findIndex((q,j)=>pair[j]===-1&&q.basis.length===basis.length&&
        zero(o.sub([[o.dot([lambda],[q.lambda])]],[[c]])[0][0]));
      if(j<0){valid=false;break;}
      pair[i]=j;pair[j]=i;
    }
    if(!valid)continue;
    // If either factor is scalar, change one sign simultaneously
    // on both paired chains. This handles the identity and involutions.
    const images=blocks.map(({lambda,basis},i)=>{
      const n=tr(o.sub(b,unit(4,lambda))),out=[blocks[pair[i]].basis[0]];
      while(out.length<basis.length)out.push(o.mul([out.at(-1)!],n)[0]);
      return out;
    });
    for(let sign=-1;sign<blocks.length;sign++){
      const rows=images.flatMap((rows,i)=>i===sign||pair[i]===sign?o.scale(rows,'-1'):rows);
      const result=checked(o.mul(tr(rows),source));
      if(result)return result;
    }
    fail('候选对合未能通过精确回代','unsupported');
  }
  fail('特征值与 Jordan 链长不满足射影倒数配对条件');
}

// Eigenspaces are independent choices on the two sides. Projectively
// commuting matrices need not commute as linear representatives.
export function commonFixed(o:Linear,h:V,g:V,kind:'plane'|'point'|'line'){
  const spaces=(m:V)=>fixedSpaces(o,m,kind).list!.items.map(v=>v.matrix!.entries);
  const right=spaces(g),out:Mat[]=[];
  for(const a of spaces(h))for(const b of right){
    const constraints=o.basis(tr(b));
    const k=constraints[0].length?o.basis(o.mul(tr(constraints),a)):unit(a[0].length);
    if(!k[0].length)continue;
    const basis=o.mul(a,k);
    if(kind==='line'&&k[0].length===1){
      const [p,q,r,s,t,u]=basis.flat();
      if(!zero(o.sub([[o.dot([p,r],[u,s])]],[[o.dot([q],[t])]])[0][0]))continue;
    }
    out.push(basis);
  }
  return matrices(out);
}

export function group(o:Linear,generators:readonly V[],limit:number){
  const actions=generators.map(h=>endomorphism(o,h));
  const first=o.canonical(unit(actions[0].length)),items=[first],seen=new Set([JSON.stringify(first)]),nonRational:Mat[]=[];
  for(const a of items)for(const g of actions){
    const b=normalize(o,o.mul(g,a)),key=JSON.stringify(b);
    if(seen.has(key))continue;
    const rational=b.flat().every(c=>(typeof c==='string'?[c]:c).every(x=>/^-?\d+(?:\/\d+)?$/.test(x)));
    if((rational?nonRational:items).some(x=>o.sub(x,b).flat().every(zero)))continue;
    if(items.length>=limit)fail('达到 '+limit+' 项仍未认证生成群闭合','unsupported');
    if(!rational)nonRational.push(b);
    seen.add(key);
    items.push(b);
  }
  return items;
}
