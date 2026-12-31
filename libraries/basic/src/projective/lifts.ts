import type {GeometryValue as Value,LibraryImport,ObjectKind} from '@projective3d/contracts';
import type {ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {Linear,tr,unit} from './dynamics-linear.ts';
import {Projectivities} from './ranges-geometry.ts';
import {InvalidRange,requireRange,samples,zero,type Family} from './ranges-math.ts';

function conicLift(r:Projectivities,v:readonly Value[]):Value{
  const o=new Linear(r.kernel);
  function frame(h:Family){
    requireRange(h.kind==='point'&&h.p.length===3,'需要两个非退化圆锥曲线上的点对应');
    // The three independent columns are the images of s², st, t². Keep
    // their relative scales. Only the transverse column is arbitrary.
    const plane=o.plane(o.basis(h.p).flat()).coordinates!;
    const transverse=unit()[plane.findIndex(x=>!zero(x))];
    return {basis:tr([...h.p,transverse]),plane};
  }
  const [a,b]=v.length===1?r.read(v[0]):[r.family(v.slice(2,5),v[0]),r.family(v.slice(5),v[1])];
  const source=frame(a),target=frame(b);
  return {...o.map(o.mul(target.basis,o.inv(source.basis))),plane:source.plane};
}

function quadricLift(r:Projectivities,[first,second]:readonly Value[]):Value{
  const o=new Linear(r.kernel);
  function frame(a:Family,b:Family,side:string){
    const ruling=(h:Family)=>h.kind==='line'&&h.p.length===3&&!zero(r.klein(h.p[0],h.p[2]));
    requireRange(ruling(a)&&ruling(b),side+'需要两组异面母线的对应');
    // Orthogonality of the two coefficient planes in Klein space proves
    // incidence for all parameter pairs, not just the marked generators.
    requireRange(a.p.every(x=>b.p.every(y=>zero(r.klein(x,y)))),
      side+'的两族母线必须分属同一光滑二次曲面的两个不同族');
    const lines=(h:Family)=>samples.slice(0,3).map(u=>r.value('line',r.at(h,u)));
    const x=lines(a),y=lines(b);
    // In Segre coordinates the four corners are the coordinate points.
    // (1:1) × (1:1) fixes the relative scales of the four tensor products.
    return [r.meet(x[0],y[0]),r.meet(x[0],y[1]),r.meet(x[1],y[0]),r.meet(x[1],y[1]),r.meet(x[2],y[2])];
  }
  const [a,c]=r.read(first),[b,d]=r.read(second);
  const m=o.call('Projectivity',[...frame(a,b,'原像'),...frame(c,d,'像')]);
  return o.call('TransformMap',[m]);
}

export function liftTools(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  function add(command:string,suffix:string,inputs:ObjectKind[],label:string,description:string,run:typeof conicLift){
    tools.push({library,id:command+suffix,command,label,description,kind:'projectiveMap',inputs,group:'command',
      evaluate:metadataOnly?undefined:(d,v,kernel)=>{
        if(d.parameters.scalars?.length)return {status:'invalid',reason:'此构造不接受额外数值参数'};
        try{return {status:'valid',value:run(new Projectivities(kernel),v),display:[]};}
        catch(e){
          if(e instanceof InvalidRange)return {status:'invalid',reason:e.reason};
          if(e instanceof Error)return {status:'unsupported',reason:e.message};
          throw e;
        }
      }});
  }
  add('ConicLift','',['matrix'],'圆锥对应提升','将两个非退化圆锥曲线间的一维对应提升为载面间的直射变换.',conicLift);
  for(const a of ['curve','circle'] as const)for(const b of ['curve','circle'] as const)
    add('ConicLift',a+b,[a,b,...Array<ObjectKind>(6).fill('point')],'三对点定圆锥提升',
      '依次给出两个非退化圆锥曲线, 原像三点和对应像三点. 每组须为曲线上三个不同点.',conicLift);
  add('QuadricLift','',['matrix','matrix'],'两族母线对应提升',
    '分别给出光滑二次曲面两族母线的一维对应, 唯一确定空间直射变换. 目标两族可以交换.',quadricLift);
  return tools;
}
