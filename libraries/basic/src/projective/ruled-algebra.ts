import type {ExactComplexInput as Z,GeometryValue as Value} from '@projective3d/contracts';
import {coefficient,compute,geometryRequest} from '@projective3d/library';
import {pair} from '../singular-polynomial.ts';
import {Ranges,requireRange,zero,type V} from './ranges-math.ts';
import {Projectivities} from './ranges-geometry.ts';
import {rootColumns} from './biforms-roots.ts';

export type Data=NonNullable<Value['ruled']>;
export type Rows=readonly V[];
export const axes=[0,1,2,3];
const pairs=[[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]];
export const dual=(k:Ranges,p:V)=>[p[5],k.neg(p[4]),p[3],p[2],k.neg(p[1]),p[0]];
const trim=(p:Z[])=>{while(p.length&&zero(p.at(-1)!))p.pop();return p;};
export const transpose=(rows:Rows)=>Array.from({length:Math.max(0,...rows.map(r=>r.length))},(_,i)=>rows.map(r=>r[i]??'0'));
export const isRational=(s:string)=>/^-?\d+(?:\/[1-9]\d*)?$/.test(s);
export const matrix=(entries:Rows):Value=>({kind:'matrix',points:[],matrix:{dimension:0,entries}});
export const derivative=(k:Ranges,p:V)=>p.slice(1).map((x,i)=>k.mul(String(i+1),x));

// Single-variable exact arithmetic over the kernel's current number field.
// Keep the declared homogeneous degree outside the trimmed coefficient arrays.
export class Rulings extends Ranges {
  minus(a:V,b:V){
    return trim(Array.from({length:Math.max(a.length,b.length)},(_,i)=>this.sub(a[i]??'0',b[i]??'0')));
  }
  product(a:V,b:V){
    if(!a.length||!b.length)return [];
    const out=Array<Z>(a.length+b.length-1).fill('0');
    for(const [i,x] of a.entries())for(const [j,y] of b.entries())
      out[i+j]=this.add(out[i+j],this.mul(x,y));
    return trim(out);
  }
  scalarProduct(a:Rows,b:Rows){
    return a.reduce<Z[]>((s,v,i)=>this.minus(s,this.scale('-1',this.product(v,b[i]))),[]);
  }
  divide(a:V,b:V){
    const r=trim([...a]),d=trim([...b]);
    requireRange(d.length,'多项式除数为零');
    const q=Array<Z>(Math.max(0,r.length-d.length+1)).fill('0'),inv=this.inverse(d.at(-1)!);
    while(r.length>=d.length){
      const i=r.length-d.length;
      q[i]=this.mul(r.at(-1)!,inv);
      for(const [j,c] of d.entries())r[i+j]=this.sub(r[i+j],this.mul(c,q[i]));
      requireRange(zero(r.at(-1)!),'无法验证多项式余项');
      trim(r);
    }
    return {q,r};
  }
  common(polys:Rows){
    let a:Z[]=[];
    for(const p of polys){
      let b=trim([...p]);
      while(b.length)[a,b]=[b,this.divide(a,b).r];
      if(a.length===1)return ['1'];
    }
    return a.length?this.scale(this.inverse(a.at(-1)!),a):a;
  }
  primitive(p:Rows){
    const d=this.common(p);
    requireRange(d.length,'轨迹处处退化');
    return p.map(v=>{
      const {q,r}=this.divide(v,d);
      requireRange(!r.length,'不能核验公因子');
      return q;
    });
  }
  // The exact coefficients are in ascending powers of u=s/t.
  eval(rows:Rows,[s,t='1']:V){
    requireRange(!zero(s)||!zero(t),'齐次参数不能同时为零');
    return this.at({kind:'line',p:rows},[t,s]);
  }
  lineAt(rows:Rows,args:V){
    const p=this.eval(rows,args);
    requireRange(p.some(x=>!zero(x)),'此参数未定义唯一母线');
    return {...this.value('line',p),extent:'line' as const};
  }
  roots(p:V){
    const rational=p.map(z=>pair(z).map(s=>{
      if(!isRational(s))throw Error('母线根分离需要有理复系数');
      return coefficient(s);
    }) as [ReturnType<typeof coefficient>,ReturnType<typeof coefficient>]);
    return rootColumns(rational,this.kernel,true).map(m=>m.matrix!.entries.flat());
  }
  // Return a primitive homogeneous common condition. Leading zero terms
  // represent the common root at infinity, not a lower input degree.
  commonRoots(p:Rows){
    const trimmed=p.map(q=>trim([...q]));
    const degree=Math.max(...trimmed.map(q=>q.length));
    requireRange(degree,'全部母线均满足所选条件, 无法列举为有限集');
    const order=Math.max(...p.map(q=>q.length))-degree;
    return this.roots([...this.common(trimmed),...Array(order).fill('0')]);
  }
  input(v:Value,dual=false):Rows{
    if(v.kind==='point')return [this.vector(v)];
    if(v.cubic&&!dual)return axes.map(i=>axes.map(j=>v.cubic!.entries[4*j+3-i]));
    const map=v.parameterMap;
    if(!map&&!dual&&(v.kind==='circle'||v.conic)){
      const k=new Projectivities(this.kernel);
      return k.chart(v,k.seed(v)).p;
    }
    requireRange(map&&map.variables.length===1,'需要单参数多项式曲线');
    if(dual&&map.homogeneous!=='world')throw Error('平面族应以世界齐次平面系数给出');
    const degree=Math.max(0,...map.polynomials.flatMap(p=>p.map(t=>t.powers[0])));
    if(degree>12)throw Error('参数次数超过 12');
    const p=Array.from({length:degree+1},()=>Array<Z>(4).fill('0'));
    for(const [j,terms] of map.polynomials.entries())
      for(const t of terms)p[t.powers[0]][j]=t.coefficient;
    if(!map.homogeneous)p[0][3]='1';
    if(!map.frame)return p;
    const basis=map.frame.map(c=>this.scale(this.inverse(c[3]),c));
    return p.map(v=>axes.map(i=>this.dot(v,basis.map(c=>c[i]))));
  }
  fromRing(value:Value){
    const family=value.lineFamily;
    requireRange(family&&(family.type==='pencil'||family.type==='regulus')&&!family.degenerate,
      '请选择非退化 Regulus 或直线束');
    // The ring chart is linear or quadratic. Three distinct projective
    // samples determine the map on the pencil or the smooth Klein conic.
    const sample=(s:string,t:string)=>compute(this.kernel,{
      ...geometryRequest('Klein:RingMember',[],[s,t]),coefficients:family.constraints.flat()
    }) as Value;
    const p=this.family([sample('0','1'),sample('1','0'),sample('1','1')]).p;
    requireRange(p.every(row=>family.constraints.every(h=>zero(this.dot(row,h)))),'线列未通过原约束验证');
    return this.fromPlucker(p);
  }
  join(a:Rows,b:Rows,planes=false):Data{
    const n=a.length+b.length-2;
    if(n>12)throw Error('对应外积的参数次数超过 12');
    const w=Array.from({length:n+1},()=>Array<Z>(6).fill('0'));
    for(const [i,x] of a.entries())for(const [j,y] of b.entries())
      w[i+j]=this.plus(w[i+j],this.wedge(x,y));
    requireRange(w.some(row=>row.some(z=>!zero(z))),'两族对应元素处处重合');
    if(planes)return this.fromPlucker(w.map(p=>dual(this,p)));
    return {columns:[a,b],plucker:w};
  }
  tangent(curve:Value):Data{
    const a=this.input(curve);
    requireRange(a.length>1,'常值曲线没有唯一切线');
    // Euler's identity puts A on the line spanned by both homogeneous
    // partials. Unlike the pair A,A', they also work at [1:0].
    const ds=a.slice(1).map((v,i)=>this.scale(String(i+1),v));
    const dt=a.slice(0,-1).map((v,i)=>this.scale(String(a.length-i-1),v));
    return this.join(dt,ds);
  }
  checkPlucker(rows:Rows){
    requireRange(rows.length&&rows.every(r=>r.length===6),'直线列需要六列 Plücker 系数矩阵');
    if(rows.length>13)throw Error('直线列参数次数超过 12');
    requireRange(rows.some(r=>r.some(x=>!zero(x))),'Plücker 坐标不能恒为零');
    const [a,b,c,d,e,f]=transpose(rows);
    const relation=this.minus(this.minus(this.product(a,f),this.product(b,e)),this.scale('-1',this.product(c,d)));
    requireRange(!relation.length,'直线列未满足 Klein 方程');
    return rows;
  }
  fromPlucker(rows:Rows):Data{
    const [a,b,c,d,e,f]=transpose(this.checkPlucker(rows));
    // Each nonzero p_ij gives two independent rows of X wedge p = 0.
    // Their moving kernel is unchanged where that particular minor drops.
    const forms:Rows[]=[
      [d,this.scale('-1',b),a,[]],[e,this.scale('-1',c),[],a],
      [f,[],this.scale('-1',c),b],[[],f,this.scale('-1',e),d],
    ];
    const index=pairs.findIndex((_,i)=>rows.some(r=>!zero(r[i])));
    const [i,j]=axes.filter(v=>!pairs[index].includes(v));
    const [x,y]=this.kernelBasis(forms[3-i],forms[3-j]);
    const base=this.common(transpose(rows));
    const restore=(p:Rows)=>transpose(p.map(q=>this.product(q,base)));
    const columns=[restore(x),restore(y)] as const;
    // The original base at s:t=1:0 must stay excluded, even if removing
    // denominators introduced a regular basis of the limiting line.
    if(rows.at(-1)!.every(zero))for(const column of columns)column.push(['0','0','0','0']);
    return {columns,plucker:rows};
  }
  private kernelBasis(a:Rows,b:Rows){
    const columns=axes.map(i=>[trim([...a[i]]),trim([...b[i]]),...axes.map(j=>i===j?['1']:[])]);
    const subtract=(v:Rows,w:Rows,q:V)=>v.map((p,i)=>this.minus(p,this.product(w[i],q)));
    // Unimodular elimination over K[u], with the transformation tracked
    // in the bottom four rows. No division by a moving Plücker pivot.
    for(const r of [0,1]){
      for(let j=r+1;j<4;j++)while(columns[j][r].length){
        const {q}=this.divide(columns[r][r],columns[j][r]);
        const next=subtract(columns[r],columns[j],q);
        columns[r]=columns[j];
        columns[j]=next;
      }
      requireRange(columns[r][r].length,'母线维数异常');
    }
    const basis=columns.slice(2).map(v=>v.slice(2));
    const length=(v:Rows)=>Math.max(...v.map(p=>p.length));
    for(;;){
      const [x,y]=length(basis[0])>=length(basis[1])?[0,1]:[1,0];
      const n=length(basis[x]),m=length(basis[y]),j=basis[y].findIndex(v=>v.length===m);
      const factor=this.mul(basis[x][j][n-1]??'0',this.inverse(basis[y][j][m-1]));
      if(zero(factor))break;
      const less=subtract(basis[x],basis[y],[...Array(n-m).fill('0'),factor]);
      if(length(less)===n)break;
      basis[x]=less;
    }
    return basis;
  }
}
