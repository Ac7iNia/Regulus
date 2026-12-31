import {Ring,coefficient,equationsOf} from '@projective3d/library';
import {Linear,fail,matrix,tr,unit,world,type Mat,type V,type Z} from './dynamics-linear.ts';
import {normalize,orbitLimit} from './dynamics-action.ts';

type Certificate=(power:Mat)=>boolean;
function rational(z:Z){
  const [x,y]=typeof z==='string'?[z,'0']:z;
  if(y!=='0'||!/^[-+]?\d+(?:\/\d+)?$/.test(x))fail('此求像需要有理实系数','unsupported');
  return coefficient(x);
}

// Check H^* I ⊆ I by exact polynomial division. Since H acts invertibly
// in each homogeneous degree this implies equality. A nonzero remainder
// is inconclusive: the chosen generators need not be a Gröbner basis.
function implicitCertificate(x:V):Certificate{
  const ring=new Ring([...'xyzw'],'grevlex');
  const equations=equationsOf(x).map(e=>{
    const f=ring.scalar([0n,1n]);
    for(const t of e.terms)ring.append(f,[...t.powers],rational(t.coefficient));
    return f;
  }).filter(f=>f.size);
  return power=>{
    const linear=power.map(row=>row.reduce<ReturnType<Ring['term']>>((p,z,i)=>
      ring.sum(p,ring.scale(ring.variable(i),rational(z))),ring.scalar([0n,1n])));
    const powers=linear.map(f=>[ring.scalar(),f]);
    return equations.length>0&&equations.every(f=>{
      let result=ring.scalar([0n,1n]);
      for(const term of f.values()){
        let p=ring.scalar(term.value);
        term.powers.forEach((n,i)=>{
          if(!n)return;
          const cache=powers[i];
          while(cache.length<=n)cache.push(ring.mul(cache.at(-1)!,linear[i]));
          p=ring.mul(p,cache[n]);
        });
        result=ring.sum(result,p);
      }
      return ring.divide(result,equations).r.size===0;
    });
  };
}

// One common multiplier for every coefficient preserves the original
// parameter domain and base locus. This does not test reparametrizations.
function parameterCertificate(o:Linear,map:NonNullable<V['parameterMap']>):Certificate{
  const coefficients=new Map<string,Z[]>();
  const fields=map.frame||map.homogeneous?map.polynomials:
    [...map.polynomials,[{powers:[0,0],coefficient:'1'}]];
  for(const [i,terms] of fields.entries())for(const t of terms){
    const key=t.powers.join(),v=coefficients.get(key)??Array<Z>(4).fill('0');
    v[i]=o.add([[v[i]]],[[t.coefficient]])[0][0];
    coefficients.set(key,v);
    if(coefficients.size>32)return ()=>false;
  }
  const rows:Z[][]=[];
  for(const row of coefficients.values()){
    if(o.rank([...rows,row])>rows.length)rows.push(row);
    if(rows.length===4)return ()=>false;
  }
  if(!rows.length)return ()=>false;
  const basis=tr(rows);
  const b=map.frame?o.mul(tr(map.frame.map(p=>o.scale([p],o.div('1',p[3]))[0])),basis):basis;
  return power=>o.proportional(o.mul(power,b),b);
}

// Lists cannot contain curves or surfaces. Keep the ordered normalized
// world actions and evaluate only a requested member, never an orbit of meshes.
export function locusOrbit(o:Linear,h:V,x:V):V{
  if(x.approximate||!x.cubic&&!x.equations?.length&&!x.parameterMap&&x.kind!=='circle')
    fail('此轨道需要精确方程或参数映射','unsupported');
  if(!x.cubic)world(h).flat().forEach(rational);
  let closes:Certificate|undefined;
  try {
    if(!x.cubic)closes=x.parameterMap?parameterCertificate(o,x.parameterMap):implicitCertificate(x);
  }catch{
    // Unavailable coefficient fields still admit a certified matrix cycle.
  }
  let m=o.canonical(unit());
  const items:V[]=[];
  for(let i=0;i<orbitLimit;i++){
    items.push(matrix(m));
    m=normalize(o,o.mul(world(h),m));
    let closed=o.identity(m);
    if(!closed&&closes){
      try{closed=closes(m);}catch{closes=undefined;}
    }
    if(closed)return {kind:'list',points:[],...(h.plane&&{plane:h.plane}),list:{element:'matrix',items}};
  }
  return fail('计算到 '+orbitLimit+' 项仍未确认轨道闭合','unsupported');
}
