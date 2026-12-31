import {Linear,col,fail,tr,unit,zero,type Mat,type V} from './dynamics-linear.ts';
import {fixedSpaces} from './dynamics-frame.ts';
import {squareRoots} from './dynamics-central.ts';
import {dual,kleinMatrix,lift,reverses} from './klein-geometry.ts';

// Bases are columns, constraints are rows. An identically zero row is the
// established exact representation of the whole Klein quadric.
function annihilator(o:Linear,basis:Mat):Mat{
  return basis[0].length===6?[Array<string>(6).fill('0')]:tr(o.basis(tr(basis)));
}

function sections(o:Linear,b:Mat):Mat[]{
  const gram=o.mul(tr(b),o.mul(dual,b));
  const rank=o.rank(gram),n=gram.length;
  if(n===1&&rank)return [];
  // Keep a pair of isolated lines in one finite set. For rank one retain
  // the double structure: the kernel also exposes its reduced support.
  if(rank!==2||n===2)return [annihilator(o,b)];
  // A rank-two restriction is the union of two linear spaces over C.
  // Intersect a nondegenerate transversal with Klein, then join each
  // root to the radical. Never split by signs or by a real sample.
  const radical=o.mul(b,o.basis(gram));
  for(let i=0;i<n;i++)for(let j=i+1;j<n;j++){
    if(o.rank([[gram[i][i],gram[i][j]],[gram[j][i],gram[j][j]]])!==2)continue;
    const rows=annihilator(o,b.map(r=>[r[i],r[j]]));
    const points=o.call('Klein:KleinSection',[],rows.flat()).lineFamily!;
    if(points.membersUnsupported||points.members.length!==2)
      fail('分裂不变直线族超出当前精确数域','unsupported');
    return points.members.map(({plucker})=>{
      const lift=radical.map((r,k)=>[...r,plucker[k]]);
      if(!o.mul(tr(lift),o.mul(dual,lift)).flat().every(zero))
        fail('不变直线族的 Klein 回代未通过','unsupported');
      return annihilator(o,lift);
    });
  }
  fail('找不到可认证的二次截线','unsupported');
}

// A correlation squares to a collineation. Split each eigenspace of
// B² under B before intersecting with Klein. A B-fixed line necessarily
// belongs to one of these spaces, even for non-diagonalizable B.
function selfDualFamilies(o:Linear,b:Mat):Mat[]{
  const s=o.mul(b,b),h=o.map(lift(o,s,false));
  return fixedSpaces(o,h,'line').list!.items.flatMap(space=>{
    const e=space.matrix!.entries,image=o.mul(b,e);
    if(o.proportional(image,e))return sections(o,e);
    const v=tr(e)[0],pivot=v.findIndex(x=>!zero(x));
    const lambda=o.div(o.dot(s[pivot],v),v[pivot]);
    return squareRoots(o,lambda).flatMap(root=>{
      const basis=o.basis(o.sub(b,unit(6,root)));
      if(!basis[0].length)fail('相关不变直线未通过特征空间回代','unsupported');
      return sections(o,basis);
    });
  });
}

export function fixedFamilies(o:Linear,h:V,pointwise:boolean):Mat[]{
  if(h.kind==='matrix'){
    const b=kleinMatrix(o,h);
    if(reverses(o,b)){
      if(pointwise)fail('点面相关没有逐点固定直线的含义');
      return selfDualFamilies(o,b);
    }
    h=o.map(lift(o,b,false));
  }
  const spaces=fixedSpaces(o,h,pointwise?'point':'line').list!.items;
  return spaces.flatMap(space=>{
    const b=space.matrix!.entries;
    if(!pointwise)return sections(o,b);
    // Every line of P(E) is fixed pointwise for a point eigenspace E.
    // Its Plücker span is wedge^2 E. Distinct eigenspaces are disjoint.
    if(b[0].length<2)return [];
    const vectors=tr(b);
    const lines=vectors.flatMap((x,i)=>vectors.slice(i+1).map(y=>{
      const u=o.mul(col(x),[y]),p=o.sub(u,tr(u));
      return p.flatMap((r,j)=>r.slice(j+1));
    }));
    return [annihilator(o,tr(lines))];
  });
}
