import {displayRayLimits,type Equation,type KernelPort,type SampledMap} from '@projective3d/contracts';
import {contour,extractGrid} from './contour.ts';
import {previewSupport,worldEquation} from './common-surface.ts';
import {denseSurfaceGrid} from './dense-surface-grid.ts';
import {windowCorners} from './window-corners.ts';
import {hasAlgebraicFrame,isAlgebraicEquation,previewEquation,selectedField} from './equations.ts';
import {algebraicChart,checkChartVertices} from './algebraic-preview.ts';
import {conditionedGridSign,confluentShear,inverse,previewWorldEquation,sparseWorldChart,stagedDisplayBasis,stagedPowerInput} from './preview-pullback.ts';
import {powerPreview} from './power-preview.ts';
import {localPowerPreview} from './local-power-chart.ts';
import {highLayerPreview} from './high-layer-preview.ts';
import {checkOrderedFrame,compressShear,distinctRows} from './frame-conditioned.ts';
import {checkPowerFallback,localPowerForm,mixedPowerBasis,monomialCorners,scaledWeightBasis} from './local-power-form.ts';
import {liftTerms,moreTermsThan,packWeightLift,restoredPreviewLift,termCount} from './homogenize.ts';
import {oversizedCoefficient} from './ideal.ts';
import {coefficient,numeric} from './polynomial.ts';
import {encode} from './roots.ts';
import {powerPlane,powerPlanePreview,sparseSupport} from './sparse-support.ts';
import type {GridPoint} from './adaptive-grid.ts';

type V=[number,number,number];

// Exact sparse input and display have different limits. Apply the same
// check before plane restriction, chart construction and worker dispatch.
export const previewBudget='高次曲面或截线超出当前显示预算';
export const exceedsPreviewBudget=(e:Equation)=>!Number.isSafeInteger(e.degree)||e.degree>65536||moreTermsThan(e,8192);
export const algebraicPreview=isAlgebraicEquation;

// Barycentric homogenization can turn the constant term into thousands of
// cancelling monomials. An exact basis change can preserve term count
// while cancelling large shears in the individual coefficients.
export function compactChart(e:Equation){
  checkOrderedFrame(e);
  if(e.frame&&e.degree<=1024&&(moreTermsThan(e,2*e.degree)||e.degree>64&&termCount(e)>=16)){
    const source=restoredPreviewLift(e)??e;
    if(powerPlane(source))return e;
    try{
      // A translated high power can fill thousands of world slots,
      // only to be discarded in favour of the much smaller local chart.
      // Use this shortcut only after exact local shear cancellation.
      if(e.degree>64&&source===e&&!liftTerms(e)&&!e.sourceChart&&e.terms.length<=2*e.degree&&
          !isAlgebraicEquation(e)){
        const packed=sparseWorldChart(e);
        if(packed)return packed.terms.length<=e.terms.length?packed:e;
        if(scaledWeightBasis(e))return e;
      }
      if(packWeightLift(source)?.denseWorld&&localPowerForm(source))return e;
      const world=previewWorldEquation(source);
      if(moreTermsThan(e,world.terms.length)||
        world.terms.length<=2*e.degree&&!liftTerms(source)&&world.terms.length===termCount(e))return world;
    }catch{/* Keep the sparse chart if exact conversion exceeds its budget. */}
  }else if(e.frame&&e.degree<=1024&&!powerPlane(e)){
    const world=sparseWorldChart(e);
    if(world&&world.terms.length<=termCount(e))return world;
  }
  return e;
}

// Evaluate in the original chart. Expanding four linear forms to order d
// before sampling turns even a diagonal surface into O(d^3) terms.
function compile(e:Equation,kernel?:KernelPort,shear?:ReturnType<typeof compressShear>,
  exactSign?:(x:number,y:number,z:number)=>number){
  // A source coefficient such as 1+B^(-d) can round to 1 although
  // substitution of the weight B*Y restores an entire Y^d term.
  // After both exact charts failed, do not silently lose that term
  // in a cancellation-prone sparse homogeneous expansion.
  const source=liftTerms(e)??e.terms;
  const mixed=e.frame&&!isAlgebraicEquation(e)&&source.some(t=>!t.powers.includes(e.degree));
  const scaled=mixed?stagedDisplayBasis(e)??scaledWeightBasis(e):undefined;
  if(mixed&&!scaled&&source.some(t=>t.coefficient.length>1200&&oversizedCoefficient(coefficient(t.coefficient))))
    throw new Error('稀疏齐次式换基超出显示精度');
  const basis=shear?{terms:shear.equation.terms,rows:shear.rows.map(r=>r.map(q=>numeric(encode(q))))}:
    scaled??mixedPowerBasis(e);
  const rows=basis?.rows??(e.frame?inverse(e.frame,kernel):undefined);
  const input=(basis??previewEquation({...e,frame:undefined})).terms;
  const terms=input.map(({powers,coefficient})=>{
    const c=numeric(coefficient);
    if(!c)throw new Error('系数低于显示精度');
    return {c,powers};
  });
  const u=[0,0,0,0],g=[0,0,0,0],values=new Float64Array(terms.length);
  // Each normalized factor has magnitude <= 1. A subnormal power
  // rounded BEFORE multiplication by c can lose up to 2^-1022*|c|,
  // even when the eventual weighted sum is normal. Allow for the four
  // powers and products, the coefficient and the coordinate divisions.
  const tiny=terms.reduce((s,t)=>s+2**-1022*Math.max(1,Math.abs(t.c)),0)*(8+e.degree);
  // Interpolate in relative magnitudes when the same loss could affect
  // edge positions. A subnormal coefficient is already rounded in c.
  // Recover its logarithm from the leading bits of the exact quotient.
  const guarded=!!(shear||scaled);
  const logInteger=(x:bigint)=>{
    const a=x<0n?-x:x,shift=Math.max(0,a.toString(2).length-53);
    return Math.log(Number(a>>BigInt(shift)))+shift*Math.LN2;
  };
  let logCoefficients:number[]|undefined;
  function evaluate(x:number,y:number,z:number,normal?:number[],checkSign=false){
    if(rows)for(let i=0;i<4;i++){
      const r=rows[i];
      u[i]=r[0]*x+r[1]*y+r[2]*z+r[3];
    }else{u[0]=x;u[1]=y;u[2]=z;u[3]=1;}
    // Positive, common rescaling leaves signs and zero-set normals unchanged.
    // Keep the scale fixed while differentiating in local coordinates.
    const scale=Math.max(Math.abs(u[0]),Math.abs(u[1]),Math.abs(u[2]),Math.abs(u[3]));
    if(!scale||!Number.isFinite(scale))throw new Error('标架超出显示精度');
    for(let i=0;i<4;i++)u[i]/=scale;
    let sum=0,weight=0,underflow=false;
    for(let k=0;k<terms.length;k++){
      const {c,powers:p}=terms[k];
      const v=c*u[0]**p[0]*u[1]**p[1]*u[2]**p[2]*u[3]**p[3];
      sum+=v;weight+=Math.abs(v);
      if(normal)values[k]=v;
      if(!v&&e.degree>128&&p.every((m,i)=>!m||u[i]!==0))underflow=true;
    }
    // A zero here always goes to the exact lattice-sign pass below,
    // before a cell can be classified. Do this before log rescaling.
    if(checkSign&&Math.abs(sum)<=tiny)return 0;
    // In a chart with no pure power of the largest coordinate all terms
    // can be subnormal. Recover their relative magnitudes on that sample.
    let logScale:number|undefined;
    if(underflow&&weight<1e-280||guarded&&weight<=tiny*2**40){
      logCoefficients??=terms.map(({c},k)=>{
        if(Math.abs(c)>=2**-1022)return Math.log(Math.abs(c));
        const [a,b]=coefficient(input[k].coefficient);
        return logInteger(a)-logInteger(b);
      });
      let largest=-Infinity;
      for(let k=0;k<terms.length;k++){
        const {powers}=terms[k];
        let log=logCoefficients[k];
        for(let i=0;i<4;i++)if(powers[i])log+=powers[i]*Math.log(Math.abs(u[i]));
        values[k]=log;
        largest=Math.max(largest,log);
      }
      if(guarded&&largest===-Infinity){
        normal?.push(0,0,0);
        return 0;
      }
      if(!Number.isFinite(largest))throw new Error('高次曲面超出显示精度');
      logScale=largest;
      sum=weight=0;
      for(let k=0;k<terms.length;k++){
        const {c,powers}=terms[k];
        let v=Math.sign(c)*Math.exp(values[k]-largest);
        for(let i=0;i<4;i++)if(u[i]<0&&powers[i]%2)v=-v;
        values[k]=v;
        sum+=v;weight+=Math.abs(v);
      }
    }
    if(!Number.isFinite(weight))throw new Error('稀疏项超出显示范围');
    if(normal){
      g.fill(0);
      for(let k=0;k<terms.length;k++){
        const {c,powers:p}=terms[k];
        for(let i=0;i<4;i++)if(p[i]){
          if(u[i])g[i]+=values[k]*p[i]/u[i];
          else if(p[i]===1){
            if(logScale!==undefined&&logCoefficients){
              let log=logCoefficients[k]-logScale,sign=Math.sign(c);
              for(let j=0;j<4;j++)if(j!==i&&p[j]){
                log+=p[j]*Math.log(Math.abs(u[j]));
                if(u[j]<0&&p[j]%2)sign=-sign;
              }
              g[i]+=sign*Math.exp(log);
              continue;
            }
            let a=c;
            for(let j=0;j<4;j++)if(j!==i)a*=u[j]**p[j];
            g[i]+=a;
          }
        }
      }
      const partial=(j:number)=>rows?rows.reduce((s,row,i)=>s+row[j]*g[i],0):g[j];
      const a=partial(0),b=partial(1),c=partial(2),length=Math.hypot(a,b,c);
      if(!Number.isFinite(length))throw new Error('法向超出显示精度');
      normal.push(a/(length||1),b/(length||1),c/(length||1));
    }
    return weight?sum/weight:0;
  }
  function onEdge(a:V,b:V,lo:number,hi:number,normals:number[]):V{
    let left=0,right=1;
    // Endpoints replayed after underflow retain their signs only. A
    // secant ratio of those placeholders could stick to either endpoint
    // and a tiny residual there cannot locate the adjacent sheets.
    const uncertain=64*Number.EPSILON*(terms.length+e.degree+1);
    const bracket=exactSign&&(lo===-Number.MIN_VALUE&&Math.abs(evaluate(...a))<=uncertain||
      hi===Number.MIN_VALUE&&Math.abs(evaluate(...b))<=uncertain);
    const p:V=[...b];
    for(let k=bracket?5:0;hi!==0&&k<46;k++){
      const t=k<5?left+(right-left)*lo/(lo-hi):(left+right)/2;
      // Interpolate from the nearer endpoint. Face coordinates are
      // fixed data, even when the cut is within one ulp of a corner.
      for(let i=0;i<3;i++)p[i]=a[i]===b[i]?a[i]:
        t<=.5?a[i]+t*(b[i]-a[i]):b[i]+(1-t)*(a[i]-b[i]);
      let f=evaluate(...p);
      if(bracket&&Math.abs(f)<=uncertain){
        f=exactSign(...p);
        if(!f)break;
      }else if(Math.abs(f)<1e-13)break;
      if(f<0){left=t;lo=f;}else{right=t;hi=f;}
    }
    const residual=evaluate(...p,normals);
    if(scaled&&!(Math.abs(residual)<=1e-8))throw new Error('稀疏齐次式回代误差过大');
    return p;
  }
  return {evaluate,onEdge,terms,rows,changedBasis:!!basis};
}

// Exact division can leave different nonzero multiples and term orders
// in two charts. Reduce a double quadric to the same world representative
// before rounding, so both select the same contour and boundary contacts.
function reducedChart(support:Equation,degree:number){
  if(degree===4&&support.degree===2)try{
    const world=worldEquation(support);
    if(!isAlgebraicEquation(world))return world;
    const terms=world.terms.slice().sort(({powers:a},{powers:b})=>
      b[0]-a[0]||b[1]-a[1]||b[2]-a[2]||b[3]-a[3]);
    const field=selectedField(terms.map(t=>t.coefficient));
    const lead=field.read(terms[0].coefficient);
    if(!field.zero(lead))return previewEquation({degree:2,terms:terms.map(t=>{
      const value=field.div(field.read(t.coefficient),lead);
      if(value.some(oversizedCoefficient))throw new Error(previewBudget);
      return {powers:t.powers,coefficient:field.encode(value)};
    })});
  }catch{/* The exact unscaled support may still fit. */}
  return previewEquation(support);
}

export function sparsePreview(e:Equation,radius:number,n:number,kernel?:KernelPort):SampledMap{
  if(exceedsPreviewBudget(e)||!Number.isSafeInteger(n)||n<2||n>160||!(radius>0&&Number.isFinite(radius)))
    throw new Error(previewBudget);
  const coverage={status:'unverified' as const,unresolved:0};
  if(e.degree>=3&&e.degree<=displayRayLimits.degree&&isAlgebraicEquation(e)){
    const chart=algebraicChart(e);
    const {world}=chart;
    // Preserve the radial chart for algebraic power shells. The
    // sub-grid extent and normal checks are intrinsic to this chart.
    if(e.degree%2===0&&world.terms.every(t=>t.powers.slice(0,3).filter(Boolean).length<=1)&&
       (e.degree>12||world.terms.every(t=>t.powers.includes(e.degree)))){
      const mesh=powerPreview(world,radius,e.degree>12?2*Math.round(n*3/4):n,undefined,true);
      if(mesh?.indices.length)return {...mesh,coverage,preserveVertexPrecision:true};
    }
    // An invertible frame preserves multiplicities. The local rational
    // support can fit even when expansion of one algebraic vertex would
    // exhaust the selected-field atom budget for the world derivative.
    if(chart.exactWorld&&hasAlgebraicFrame(e)&&!liftTerms(e)&&e.terms.length<=128)try{
      const support=previewSupport(e);
      if(support.degree<e.degree){
        const mesh=contour([reducedChart(support,e.degree)],radius,n);
        checkChartVertices(chart,undefined,mesh.vertices);
        if(mesh.indices.length)return {...mesh,coverage,preserveVertexPrecision:true};
      }
    }catch{/* The original world chart remains available. */}
    // Repeated coordinates in a translated power cancel before a single
    // binary64 evaluation. A failed compression still permits direct
    // evaluation, subject to replay at every returned vertex.
    let shear;
    try{shear=confluentShear(chart.world)??compressShear(chart.world,{left:8192,maxTerms:8192});}
    catch{/* The uncompressed field has its own work and residual guards. */}
    if(chart.exactWorld&&(!shear||e.degree===4))try{
      // Remove exact repeated factors BEFORE rounding. Otherwise one
      // sphere or plane can become two nearly coincident layers.
      const source=chart.exactWorld(),support=previewSupport(source);
      const radial=!shear&&e.degree%2===0&&world.terms.every(t=>t.powers.slice(0,3).filter(Boolean).length<=1)&&
        powerPreview(world,radius,n,undefined,true);
      if(support.degree<source.degree||radial&&radial.indices.length){
        const mesh=contour([support.degree<source.degree?reducedChart(support,e.degree):world],radius,n);
        checkChartVertices(chart,undefined,mesh.vertices);
        if(mesh.indices.length)return {...mesh,coverage,preserveVertexPrecision:true};
      }
    }catch{/* The general grid still replays the original embedding. */}
    return gridPreview(chart.world,radius,n,kernel,{chart,shear});
  }
  e=compactChart(e);
  const planar=powerPlanePreview(e,radius,n);
  if(planar)return planar;
  const corners=monomialCorners(e,radius)??windowCorners(e,radius);
  if(corners)return corners;
  if(e.degree>12&&e.degree%2===0){
    const form=previewEquation(e);
    const mesh=localPowerPreview(stagedPowerInput(form),radius,2*Math.round(n*3/4),undefined,form!==e);
    if(mesh)return mesh;
    const layers=highLayerPreview(e,radius,n);
    if(layers)return layers;
  }
  const support=sparseSupport(e,radius,n,kernel);
  if(support){
    if(!('terms' in support))return support;
    if(support.degree>=e.degree)throw new Error('高次支撑没有降次');
    return sparsePreview(support,radius,n,kernel);
  }
  if(e.terms.length===1){
    const powers=e.terms[0].powers.map(x=>Number(x>0));
    const support={frame:e.frame,degree:powers.reduce<number>((s,x)=>s+x,0),terms:[{powers,coefficient:'1'}]};
    return {...contour([support],radius,n),coverage};
  }
  // A translated axis power has many terms but still separates. Recover
  // the centre over Q before evaluating a cancellation-prone expansion.
  if(!e.frame&&e.degree%2===0&&e.terms.every(t=>t.powers.slice(0,3).filter(Boolean).length<=1)){
    const form=previewEquation(e);
    const mesh=powerPreview(form,radius,2*Math.round(n*3/4),undefined,form!==e);
    if(mesh?.indices.length)return {...mesh,coverage:{status:'verified',unresolved:0}};
  }
  return gridPreview(e,radius,n,kernel);
}

// Even at degree six a dense translated power can lose its complete
// low-order remainder. Only take the sparse grid path for a successful
// exact compression of a large-range mixed world layer.
export function translatedGrid(e:Equation,radius:number,n:number,kernel?:KernelPort){
  if(e.degree<5||e.degree>12||e.sourceChart||liftTerms(e)||e.terms.length<e.degree||
    !Number.isSafeInteger(n)||n<2||n>160||!(radius>0&&Number.isFinite(radius)))return;
  if(e.frame&&e.terms.length>4*e.degree)return;
  let world,shear;
  try{
    world=e.frame?previewWorldEquation(e):e;
    if(world.frame||world.terms.length<2*e.degree||!world.terms.some(t=>t.powers[3])||
      !world.terms.some(t=>!t.powers[3]&&!t.powers.includes(e.degree))||!distinctRows(world))return;
    const values=world.terms.map(t=>Math.abs(numeric(t.coefficient)));
    if(Math.max(...values)<=2**20*Math.min(...values))return;
    shear=compressShear(world,{left:8192,maxTerms:8192});
    if(!shear||!shear.rows.slice(0,3).some(r=>r[3][0]))return;
  }catch{return;}
  return gridPreview(world,radius,n,kernel,{chart:{world,errorBits:0},shear});
}

function gridPreview(e:Equation,radius:number,n:number,kernel?:KernelPort,
  selected?:{chart:ReturnType<typeof algebraicChart>;shear?:ReturnType<typeof compressShear>}):SampledMap{
  const coverage={status:'unverified' as const,unresolved:0};
  const count=selected?.shear?.equation.terms.length??e.terms.length;
  if(count*(n+1)**3>16_000_000)
    throw new Error('高次曲面超出当前分辨率的采样预算');
  const shear=selected?selected.shear:confluentShear(e);
  const sign=selected?selected.chart.gridSign:conditionedGridSign(e,shear);
  let signBudget=displayRayLimits.work;
  const gridSign=sign&&((x:number,y:number,z:number)=>{
    if((signBudget-=e.terms.length)<0)throw new Error(previewBudget);
    return sign(x,y,z);
  });
  const field=compile(e,kernel,shear,gridSign),step=2*radius/n,s=n+1,area=s*s;
  const coords=Float64Array.from({length:s},(_,i)=>i===n?radius:i*step-radius);
  const dense=field.rows?undefined:denseSurfaceGrid(field.terms,e.degree,coords,field);
  const threshold=64*Number.EPSILON*(field.terms.length+e.degree+1);
  const offsets=[0,1,s,s+1,area,area+1,area+s,area+s+1];
  const mesh=extractGrid(radius,false,emit=>{
    const planes=[new Float64Array(area),new Float64Array(area)];
    let cells=0;
    for(let z=0;z<=n;z++){
      const row=planes[z%2],prev=planes[1-z%2];
      if(dense)dense.sample(row,z);
      else for(let y=0;y<s;y++)for(let x=0;x<s;x++)
        row[y*s+x]=field.evaluate(coords[x],coords[y],coords[z],undefined,!!gridSign);
      if(gridSign)for(let i=0;i<row.length;i++)if(Math.abs(row[i])<=threshold){
        const sign=gridSign(coords[i%s],coords[Math.floor(i/s)],coords[z]);
        row[i]=sign*Math.max(Math.abs(row[i]),Number.MIN_VALUE);
      }
      if(!z)continue;
      for(let y=0;y<n;y++)for(let x=0;x<n;x++){
        const i=y*s+x,sign=prev[i]<0;
        if((prev[i+1]<0)===sign&&(prev[i+s]<0)===sign&&(prev[i+s+1]<0)===sign&&
          (row[i]<0)===sign&&(row[i+1]<0)===sign&&(row[i+s]<0)===sign&&(row[i+s+1]<0)===sign)continue;
        if(++cells*Math.max(8,count)>800000)throw new Error('高次曲面网格超出预算');
        emit(offsets.map((offset,k):GridPoint=>({id:(z-1)*area+i+offset,f:k<4?prev[i+offset]:row[i+offset-area],g:0,
          p:[coords[x+(k&1)],coords[y+((k>>1)&1)],coords[z-1+(k>>2)]]})));
      }
    }
  },dense??field,false,true);
  if(selected){
    checkChartVertices(selected.chart,selected.shear,mesh.vertices);
    return {...mesh,coverage,preserveVertexPrecision:true};
  }
  if(shear)checkChartVertices({world:e,errorBits:0},shear,mesh.vertices);
  // A Float32 transfer can undo the residual check on a high power of
  // a changed axis, or move every boundary vertex outside the box.
  let keep=field.changedBasis||Math.fround(radius)!==radius&&mesh.vertices.some(x=>Math.abs(x)===radius);
  // A complete cancellation can also leave a short world polynomial
  // with no frame metadata. Test the actual proposed outgoing rounding.
  const v=mesh.vertices;
  for(let i=0;!keep&&i<v.length;i+=3){
    const x=Math.fround(v[i]),y=Math.fround(v[i+1]),z=Math.fround(v[i+2]);
    if(x===v[i]&&y===v[i+1]&&z===v[i+2])continue;
    try{keep=!(Math.abs(field.evaluate(x,y,z))<=1e-10);}
    catch{keep=true;}
  }
  return checkPowerFallback(e,{...mesh,coverage,...keep&&{preserveVertexPrecision:true as const}},radius);
}
