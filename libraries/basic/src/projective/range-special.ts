import type {GeometryValue as Value,LibraryImport,ObjectKind} from '@projective3d/contracts';
import {guarded,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {correlations,CorrelationInputError} from './correlationsGeometry.ts';
import {Projectivities} from './ranges-geometry.ts';
import {InvalidRange,pack,requireRange,zero,type Family,type V} from './ranges-math.ts';

function polarInvolution(r:Projectivities,[q,l]:readonly Value[]){
  // Validate the original polarity on its own carrier before restricting.
  // A singular quadric can still cut a line in two distinct points.
  const polar=correlations(r.kernel);
  const h=q.kind==='curve'||q.kind==='circle'?polar.planar([q]):polar.quadric([q]);
  const [u,v]=l.points;
  requireRange(u&&v&&r.wedge(u,v).some(x=>!zero(x)),'需要非退化的载线');
  if(h.plane)requireRange(zero(r.dot(h.plane,u))&&zero(r.dot(h.plane,v)),'载线须在二次曲线所在平面内');
  const form=(x:V,y:V)=>r.dot(x,h.matrix!.entries.map(row=>r.dot(row,y)));
  const a=form(u,u),b=form(u,v),c=form(v,v);
  requireRange(!zero(r.sub(r.mul(a,c),r.mul(b,b))),'载线与二次对象相切或包含在其中, 不能确定共轭点对合');
  // On the line, B(x,y)=0 gives y=[-b*s-c*t : a*s+b*t]. The
  // trace is zero and the fixed points are the zeros of B(x,x).
  const src:Family={kind:'point',p:[u,v]};
  return pack(src,r.change(src,[[r.neg(b),a],[r.neg(c),b]]));
}

function swapPair(r:Projectivities,values:readonly Value[]){
  const h=r.family(values.slice(-3),values.length===4?values[0]:undefined);
  // The third element has parameter [1:1]. Swapping s,t fixes it,
  // also for a quadratic or cubic parameterization.
  return pack(h,r.change(h,[['0','1'],['1','0']]));
}

function matrixOnFrame(r:Projectivities,[m,...points]:readonly Value[]){
  const rows=m.matrix?.entries;
  requireRange(rows&&m.matrix?.dimension===0&&rows.length===2&&rows.every(v=>v.length===2),'请输入无量纲二阶矩阵');
  const src=r.family(points.slice(0,3)),dst=points.length===3?src:r.family(points.slice(3));
  return pack(src,r.change(dst,[[rows[0][0],rows[1][0]],[rows[0][1],rows[1][1]]]));
}

function dualCorrespondence(r:Projectivities,values:readonly Value[]){
  const a=r.family(values.slice(0,3)),b=r.family(values.slice(3));
  // A pencil is a line on the Klein quadric, a regulus is a conic.
  // A correlation preserves this distinction even though both are P¹.
  requireRange(a.p.length===b.p.length,'线束须对应线束, 母线族须对应母线族');
  return pack(a,b);
}

export function rangeSpecialTools(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  function add(id:string,command:string,label:string,inputs:ObjectKind[],description:string,
    run:(r:Projectivities,v:readonly Value[])=>Value){
    tools.push({library,id,command,label,inputs,description,kind:'matrix',group:'command',
      evaluate:metadataOnly?undefined:guarded((d,v,kernel)=>{
        if(d.parameters.scalars?.length)return {status:'invalid',reason:'不接受额外参数'};
        try{return {status:'valid',value:run(new Projectivities(kernel),v),display:[]};}
        catch(e){
          if(e instanceof InvalidRange)return {status:'invalid',reason:e.reason};
          if(e instanceof CorrelationInputError)return {status:'invalid',reason:e.message};
          if(e instanceof Error)return {status:'unsupported',reason:e.message};
          throw e;
        }
      })});
  }
  for(const kind of ['curve','circle','quadric','sphere'] as const)
    add('RangePolarInvolution'+kind,'RangeInvolution','直线上的共轭点对合',[kind,'line'],
      '选择非退化二次曲线或二次曲面与一条非切线. 二次曲线要求载线共面.',polarInvolution);
  for(const [kind,key] of [['point','Point'],['line','Line'],['plane','Plane']] as const)
    add('RangeInvolution'+key+'3','RangeInvolution','共轭对和不动元素定对合',[kind,kind,kind],
      '依次给出一对互换的元素和一个不动元素, 三者须互异且属于同一族.',swapPair);
  for(const kind of ['curve','circle'] as const)
    add('RangeInvolution'+kind+'3','RangeInvolution','共轭点对和不动点定曲线对合',[kind,'point','point','point'],
      '选择曲线, 再依次给出曲线上一对互换的点和一个不动点. 三点须互异.',swapPair);
  for(const n of [3,6])
    add('RangeCorrespondenceMatrix'+n,'Correspondence','二阶矩阵与单位点定点列对应',['matrix',...Array(n).fill('point')],
      '给出可逆二阶矩阵, 再依次选择对应 [1:0], [0:1], [1:1] 的三个共线点. 可另给三个像标架点.',matrixOnFrame);
  for(const [a,b] of [['point','plane'],['plane','point'],['line','line']] as const)
    add('RangeDualCorrespondence'+a+b,'RangeDualCorrespondence','一维对射',[a,a,a,b,b,b],
      '依次给出两组三个互异元素. 点列与面束互相对应, 线束对应线束, 母线族对应母线族.',dualCorrespondence);
  return tools;
}
