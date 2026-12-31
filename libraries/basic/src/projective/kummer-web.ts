import type {HomogeneousInput as H,LibraryImport,ObjectKind,ToolSpecification} from '@projective3d/contracts';
import {guarded,implicitPreview,output,surfaceResolution,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {determinant4} from '../hessian-surface.ts';
import {axes,basis,equation,FormArithmetic,type Form} from '../singular-polynomial.ts';
import {col,Linear,matrix,tr,unit,zero,type Mat,type Row,type V} from './dynamics-linear.ts';
import {point,real,requireThat} from './quartics-field.ts';

const pairs=axes.flatMap(i=>axes.slice(i+1).map(j=>[i,j]));
const product=(o:Linear,a:Row,b:Row)=>o.mul(col(a),[b]);
const action=(o:Linear,a:Mat,b:Row)=>o.mul(a,col(b)).flat();
const indices=[0,1,2,3,4,5];

function web(o:Linear,points:readonly H[]){
  requireThat(points.length===6,'请选择六点 Weddle 四次曲面');
  const t=tr(points.slice(0,4));
  const invalid='六点须互异且任意四点不共面';
  requireThat(o.rank(t)===4,invalid);
  const b=o.inv(t);
  const [u,v]=points.slice(4).map(p=>action(o,b,p));
  requireThat(!u.some(zero)&&!v.some(zero),invalid);
  const m=product(o,u,v);
  requireThat(pairs.every(([i,j])=>!zero(o.sub([[m[i][j]]],[[m[j][i]]])[0][0])),invalid);
  // Coordinates in the four-dimensional vector space of quadrics are
  // determined by the kernel in xy,xz,xw,yz,yw,zw order. Do not normalize
  // each world quadric separately: relative scales define lambda coordinates.
  const constraints=[u,v].map(p=>{
    const r=product(o,p,p);
    return pairs.map(([i,j])=>r[i][j]);
  });
  const kernel=tr(o.basis(constraints));
  requireThat(kernel.length===4,'二次曲面系不足四维');
  return kernel.map(row=>{
    const local=unit(4,'0');
    pairs.forEach(([i,j],k)=>local[i][j]=local[j][i]=row[k]);
    return o.mul(tr(b),o.mul(local,b));
  });
}

function parameter(o:Linear,forms:Mat[],x:Row){
  const kernel=o.basis(tr(forms.map(a=>action(o,a,x))));
  requireThat(kernel[0].length===1,kernel[0].length?'过该点的奇异成员不唯一':'该点不在原空间的 Weddle 曲面上');
  return point(kernel.flat());
}
function member(o:Linear,forms:Mat[],u:Row){
  return forms.map((a,i)=>o.scale(a,u[i])).reduce((a,b)=>o.add(a,b));
}

function webNodes(o:Linear,forms:Mat[],points:readonly H[]){
  // Odd subsets of the six indices modulo complement label the nodes.
  // Singletons give six cones with a base point as vertex. A partition
  // into triples gives the union of their planes (ten rank-two quadrics).
  // Fix index six to agree with the sign-mask order in complexTropes.
  const nodes:H[]=[];
  for(let mask=0;mask<32;mask++){
    const a=indices.filter(i=>i===5||mask>>i&1);
    if(a.length%2===0)continue;
    const b=indices.filter(i=>!a.includes(i));
    if(a.length!==3){
      const u=parameter(o,forms,points[(a.length===1?a:b)[0]]);
      requireThat(o.rank(member(o,forms,u))===3,'六点锥顶的秩核验失败');
      nodes.push(u);
    }else{
      const constraints=[a,b].flatMap(s=>s.flatMap((i,k)=>s.slice(k+1).map(j=>
        forms.map(f=>o.dot(points[i],action(o,f,points[j]))))));
      const ker=o.basis(constraints);
      requireThat(ker[0].length===1&&o.rank(member(o,forms,ker.flat()))===2,'三点组平面对的秩核验失败');
      nodes.push(point(ker.flat()));
    }
  }
  return nodes;
}

function symmetroid(o:Linear,forms:Mat[],points:readonly H[]):V{
  const f=new FormArithmetic(o.kernel);
  const pencil=axes.map(i=>axes.map(j=>{
    const p:Form=new Map();
    forms.forEach((a,k)=>{
      const c=real(a[i][j]);
      if(c===undefined)throw Error('此二次曲面系缺少可用的实参数基');
      f.accumulate(p,basis[k].map(Number),c);
    });
    return p;
  }));
  const e=equation(determinant4(pencil,f),4);
  requireThat(e.terms.length,'二次曲面系判别式恒零');
  return {kind:'surface',points:[],equations:[e],classicSurface:'kummer',singularCandidates:webNodes(o,forms,points)};
}

const resample:NonNullable<ToolSpecification['resample']>=(d,v,kernel)=>
  implicitPreview(v,surfaceResolution(d,36),d.appearance?.bounds,kernel);

export function webTools(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  function add(id:string,command:string,label:string,kind:ObjectKind,inputs:ObjectKind[],description:string){
    const indexed=id==='KummerWebMember';
    tools.push({id,command,label,kind,inputs,description,library,group:'command',
      ...(indexed?{fields:['序号'],defaults:['1'],scalars:1}:{}),
      resample:!metadataOnly&&kind==='surface'?resample:undefined,
      evaluate:metadataOnly?undefined:guarded((d,v,kernel)=>{
        try{
          const o=new Linear(kernel);
          // Keep the same real-base-first order used by WeddleQuartic.
          const nonreal=(p:H)=>Number(p.some(x=>real(x)===undefined));
          const points=inputs.length===6?v.map(x=>o.point(x.coordinates!).coordinates!)
            .sort((a,b)=>nonreal(a)-nonreal(b)):v[0].singularCandidates??[];
          const forms=web(o,points);
          if(kind==='surface')return resample(d,symmetroid(o,forms,points),kernel);
          if(indexed){
            const index=d.parameters.scalars?.[0]??'';
            requireThat(/^[1-4]$/.test(index),'请输入 1 至 4 的整数序号');
            return {status:'valid',display:[],value:matrix(forms[Number(index)-1])};
          }
          const x=v[1].coordinates!;
          if(id==='KummerParameter')return output(kernel,o.point(parameter(o,forms,x)));
          const a=member(o,forms,id==='WeddleCone'?parameter(o,forms,x):x);
          if(id==='WeddleVertex'){
            const ker=o.basis(a);
            requireThat(ker[0].length===1,ker[0].length?'此成员的顶点不唯一':'此成员非奇异, 没有顶点');
            return output(kernel,o.point(ker.flat()));
          }
          return output(kernel,o.call('QuadricFromMatrix',[matrix(a)]));
        }catch(e){
          if(!(e instanceof Error))throw e;
          return {status:e instanceof RangeError?'invalid':'unsupported',reason:e.message};
        }
      })});
  }
  const help='在六点二次曲面系的参数空间中取判别曲面. 参数按 KummerWebMember 的四个矩阵基排列.';
  add('WeddleKummer','KummerQuartic','Weddle 对应的 Kummer 曲面','surface',['surface'],help);
  add('SixPointKummer','KummerQuartic','六点确定的 Kummer 曲面','surface',Array(6).fill('point'),help);
  add('KummerWebMember','KummerWebMember','二次曲面系的矩阵基','matrix',['surface'],'选择 Weddle 曲面及序号 1 至 4. 按世界标架给出未单独归一的基矩阵.');
  add('KummerParameter','KummerParameter','锥顶对应的参数点','point',['surface','point'],'选择 Weddle 曲面与原空间中的锥顶, 取唯一成员在参数空间中的点.');
  add('WeddleVertex','WeddleVertex','奇异成员的顶点','point',['surface','point'],'选择 Weddle 曲面与参数空间中的点, 在原空间取唯一锥顶.');
  add('WeddleCone','WeddleCone','六点二次锥面','quadric',['surface','point'],'选择 Weddle 曲面与其上一点, 取以该点为顶点的二次曲面系成员.');
  add('KummerQuadric','KummerQuadric','参数指定的六点二次曲面','quadric',['surface','point'],'选择 Weddle 曲面与参数空间中的一点, 给出原空间中的二次曲面.');
  return tools;
}
