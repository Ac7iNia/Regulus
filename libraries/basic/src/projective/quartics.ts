import type {GeometryValue as V,LibraryImport,ObjectKind} from '@projective3d/contracts';
import {complexLiteral,equationOf,guarded,implicitPreview,output,surfaceResolution,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {matrix,requireThat,type Row} from './quartics-field.ts';
import {pencil,type Pencil} from './quartics-pencil.ts';
import {principal,rulingContact,rulingImage} from './quartics-geometry.ts';
import {canonicalIndices,ordinal} from './deep-indices.ts';

type Action=(p:Pencil,items:readonly V[],args:Row)=>V;
const index=(args:Row,n=4,j=0)=>ordinal(args[j],n,j?'端点':'序号')-1;
export function quarticTools(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  // Two spheres always share the absolute conic and cannot define a
  // smooth elliptic quartic. Their singular members are still available.
  const sources=[['curve'],['quadric','quadric'],['sphere','quadric'],['quadric','sphere'],['sphere','sphere']] as const;
  for(const source of sources){
    const suffix=source.map(x=>x[0].toUpperCase()+x.slice(1)).join('');
    const spheres=source.every(x=>x==='sphere');
    function add(command:string,label:string,kind:ObjectKind,inputs:ObjectKind[],fields:string[],description:string,action:Action){
      tools.push({library,id:'Quartic'+command+suffix,command,label,kind,inputs:[...source,...inputs],group:'command',
        description,fields,scalars:fields.length,defaults:fields.map(()=>'1'),
        evaluate:metadataOnly?undefined:guarded((d,v,kernel)=>{
          try{
            const p=pencil(kernel,v[0],source.length===2?v[1]:undefined);
            const raw=d.parameters.scalars??[];
            requireThat(raw.length===fields.length,'参数数目不符');
            const args=command==='QuadricPencil'?raw.map(complexLiteral):canonicalIndices(kernel,raw);
            const result=action(p,v.slice(source.length),args);
            return kind==='curve'?implicitPreview(result,surfaceResolution(d,36),d.appearance?.bounds,kernel):output(kernel,result);
          }catch(e){
            if(!(e instanceof Error))throw e;
            return {status:e instanceof RangeError?'invalid':'unsupported',reason:e.message};
          }
        })});
    }
    if(source.length===2&&!spheres)add('EllipticQuartic','光滑二次曲面交线','curve',[],[],'选择两个二次曲面, 要求齐次判别式有四个相异根.',p=>{
      p.smooth();
      const equations=[p.member(['1','0']),p.member(['0','1'])].map(v=>equationOf(v,true));
      return {kind:'curve',points:[],equations,ellipticQuartic:true,split:{status:'coprime'}};
    });
    add('QuadricPencil','二次曲面束成员','quadric',[],['u','v'],'取齐次参数 [u:v] 对应的二次曲面.',(p,_,a)=>p.member(a));
    add('SurfacePencil','过点二次曲面束成员','quadric',['point'],[],'取经过给定点的唯一束成员.',(p,[x])=>p.through(x.coordinates!));
    add('Discriminant','二次曲面束判别式','matrix',[],[],'按 u⁴ 到 v⁴ 的顺序给出 det(uA+vB) 的五个系数.',p=>matrix([p.d]));
    if(!spheres)add('JInvariant','椭圆四次曲线的 j 不变量','scalar',[],[],'由束的二元四次判别式求 j 不变量.',p=>{
      p.smooth();
      const {cube,delta}=p.invariants;
      return p.k.call('MatrixDet',[matrix([[p.k.div(p.k.mul('1728',cube),delta)]])]);
    });
    add('SingularMember','束中奇异二次曲面','quadric',[],['序号'],'按不同参数取成员, 有限实根后接非实根, 无穷参数在末位.',(p,_,a)=>p.singular(index(a)));
    add('PencilMultiplicity','奇异成员重数','scalar',[],['序号'],'取对应参数在齐次判别式中的重数.',(p,_,a)=>
      p.k.call('MatrixDet',[matrix([[String(p.root(index(a)).m)]])]));
    add('PencilVertex','奇异成员锥顶','point',[],['序号'],'仅在所选奇异成员秩三时有唯一锥顶.',(p,_,a)=>
      p.k.call('HomogeneousPoint',[],p.vertex(index(a))));
    if(spheres)continue;
    add('SelfPolarTetrahedron','公共自极四面体','tetrahedron',[],[],'用四个相异奇异锥的锥顶确定公共自极四面体.',
      p=>({kind:'tetrahedron',points:p.frame().vertices}));
    add('SignInvolution','椭圆四次曲线的变号对合','projectiveMap',[],['序号'],'1 至 4 单独变号, 5 至 7 分别同时变号第一项与第 2 至 4 项.',(p,_,a)=>p.sign(index(a,7)));
    // A nonreal complete intersection need not have a real pair of
    // implicit equations. Allow its defining pair as a direct input.
    if(source.some(x=>x==='sphere'))continue;
    add('RulingInvolution','母线对合像','point',['quadric','point'],['分支'],'选束成员和曲线上点, 沿过该点的第 1 或 2 条母线取另一交点.',(p,[q,x],a)=>rulingImage(p,q,x,index(a,2)));
    add('RulingFixedPoint','母线对合不动点','point',['quadric'],['序号'],'第 1 至 4 和第 5 至 8 分属两族, 锥面仅有前四点.',(p,[q],a)=>rulingContact(p,q,index(a,8),false));
    add('TangentGenerator','椭圆四次曲线的切母线','line',['quadric'],['序号'],'取对应母线对合不动点处的切母线.',(p,[q],a)=>rulingContact(p,q,index(a,8),true));
    add('PrincipalChord','椭圆四次曲线的主弦','line',[],['序号'],'取 24 条主弦之一, 每连续四条围成一个空间四边形.',(p,_,a)=>principal(p,index(a,24)).chord);
    add('PrincipalVertex','主弦四边形顶点','point',[],['序号'],'取所选边和同组前一边的交点.',(p,_,a)=>p.k.call('HomogeneousPoint',[],principal(p,index(a,24)).vertex));
    add('PrincipalPoint','主弦与曲线的交点','point',[],['序号','端点'],'取指定主弦的第 1 或第 2 个曲线交点.',(p,_,a)=>principal(p,index(a,24)).endpoint(index(a,2,1),false));
    add('PrincipalPlane','主弦交点的密切面','plane',[],['序号','端点'],'取指定主弦与曲线交点处的密切面.',(p,_,a)=>principal(p,index(a,24)).endpoint(index(a,2,1),true));
  }
  return tools;
}
