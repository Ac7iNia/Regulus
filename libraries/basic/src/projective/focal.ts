import type {GeometryValue,LibraryImport,ObjectKind} from '@projective3d/contracts';
import {output,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {InvalidRange,requireRange} from './ranges-math.ts';
import {LineCharts,type Congruence} from './focal-charts.ts';
import {evaluateFibre} from './focal-fibre.ts';
import {focalPreview} from './focal-preview.ts';
import {flow} from './focal-flow.ts';

export function focalTools(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  function chart(id:string,command:string,label:string,inputs:ObjectKind[],description:string,
    build:(k:LineCharts,v:readonly GeometryValue[],args:readonly string[])=>Congruence,fields:string[]=[]){
    tools.push({library,id,command,label,inputs,kind:'lineFamily',description,group:'command',
      ...fields.length&&{fields,defaults:['1'],scalars:fields.length},
      evaluate:metadataOnly?undefined:(d,v,kernel)=>{
        try{
          const args=d.parameters.scalars??[];
          requireRange(args.length===fields.length,'线汇参数数量不匹配');
          const congruence=build(new LineCharts(kernel),v,args);
          return {status:'valid',display:[],value:{kind:'lineFamily',points:[],congruence}};
        }catch(e){return failure(e);}
      }});
  }
  for(const x of ['curve','circle','line'] as const)for(const y of ['curve','circle','line'] as const){
    if(x==='line'&&y==='line')continue;
    chart(x==='curve'&&y==='curve'?'LineCongruenceCurves':'LineCongruence_'+x+'_'+y,'LineCongruence',
      '准线线汇',[x,y],'分别在两条准线上取独立参数 u 和 v, 连接两点.',(k,v)=>k.joins(v));
  }
  chart('LineCongruenceSurfaces','LineCongruence','参数线汇',['surface','surface'],
    '连接两张参数曲面上相同参数的两点.',(k,v)=>k.joins(v));
  chart('SecantCongruence','SecantCongruence','割线汇',['curve'],
    '取曲线的割线, 相同参数时取切线.',(k,v)=>k.joins(v));
  for(const kind of ['surface','quadric','sphere'] as const)
    chart('NormalCongruence'+(kind==='surface'?'':kind),'NormalCongruence','法线汇',[kind],
      '取曲面上有限正则点的法线.',(k,[s])=>k.normals(s));
  for(const explicit of [false,true])chart('LineCongruenceMap'+(explicit?'Plane':''),'LineCongruence','对应点线汇',
    explicit?['projectiveMap','plane']:['projectiveMap'],'连接平面上的点和对应的像点.',(k,v)=>k.corresponding(v));
  for(const explicit of [false,true])chart('PluckerCongruence'+(explicit?'Chart':''),'PluckerCongruence','Plücker 参数线汇',
    ['surface','surface'],'两个三分量参数面给出 12, 13, 14 和 23, 24, 34 六个分量. 选 1 至 6 作为局部图.',
    (k,v,s)=>k.plucker(v,s[0]),explicit?['图号']:[]);
  for(const [command,label,kind,branched] of [
    ['CongruenceLine','线汇母线','line',false],['FocalPoint','焦点','point',true],
    ['FocalPlane','焦平面','plane',true],['FocalDirection','可展方向','matrix',true],
    ['FocalPolynomial','焦点方程系数','matrix',false],['FocalDiscriminant','焦点判别式','scalar',false]
  ] as const)for(const member of [false,true]){
    if(member&&command==='CongruenceLine')continue;
    const fields=[...member?[]:['u','v'],...branched?['分支']:[]];
    tools.push({library,id:command+(member?'Member':''),command,label,kind,group:'command',
      inputs:member?['lineFamily','line']:['lineFamily'],
      description:(member?'选择线汇和已提取的参数成员.':'选择线汇并输入参数 u, v.')+(branched?' 分支为 1 或 2.':''),
      ...fields.length&&{fields,defaults:fields.map(x=>x==='分支'?'1':'0'),scalars:fields.length},
      evaluate:metadataOnly?undefined:(d,v,kernel)=>{
        try{
          const args=d.parameters.scalars??[];
          requireRange(args.length===fields.length,'参数数量不匹配');
          const value=evaluateFibre(new LineCharts(kernel),command,v,args);
          return kind==='matrix'||kind==='scalar'?{status:'valid',value,display:[]}:output(kernel,value);
        }catch(e){return failure(e);}
      }});
  }
  for(const split of [true,false]){
    const command=split?'FocalSurface':'FocalLocus';
    tools.push({library,id:command,command,label:split?'线汇焦面':'线汇焦集',kind:'surface',group:'command',
      inputs:['lineFamily'],description:split?'选择线汇和局部焦面分支 1 或 2.':'显示线汇两支焦面的并集.',
      ...split&&{fields:['分支'],defaults:['1'],scalars:1},
      resample:metadataOnly?undefined:focalPreview,
      evaluate:metadataOnly?undefined:(d,[v],kernel)=>{
        try{
          const k=new LineCharts(kernel),args=d.parameters.scalars??[];
          requireRange(args.length===(split?1:0),'参数数量不匹配');
          const sheet=split?k.branch(args[0]):0;
          return focalPreview(d,{kind:'surface',points:[],congruence:{...k.chartOf(v),sheet}},kernel);
        }catch(e){return failure(e);}
      }});
  }
  for(const curve of [false,true])for(const member of [false,true])for(const explicit of [true,false]){
    const id=(curve?'FocalCurve':'FocalDevelopable')+(member?'Member':'')+(explicit?'':'Unit');
    const fields=[...member?[]:['u','v'],'分支',...explicit?['积分长度']:[]];
    tools.push({library,id,command:curve?'FocalCurve':'Developable',label:curve?'焦曲线':'线汇可展曲面',
      kind:curve?'curve':'surface',group:'command',inputs:member?['lineFamily','line']:['lineFamily'],
      fields,defaults:fields.map(x=>x==='u'||x==='v'?'0':'1'),scalars:fields.length,
      description:'沿局部可展方向积分. 选择起始参数或已提取母线, 分支 1 或 2 和有向积分长度.',
      evaluate:metadataOnly?undefined:(d,v,kernel)=>{
        try{
          const k=new LineCharts(kernel),args=d.parameters.scalars??[];
          requireRange(args.length===fields.length,'参数数量不匹配');
          const uv=member?v[1].congruence?.member:args.slice(0,2);
          requireRange(uv,'请用 CongruenceLine 提取参数成员');
          const branch=args[member?0:2],length=explicit?args.at(-1)!:'1';
          evaluateFibre(k,'FocalDirection',v,member?[branch]:[...uv,branch]);
          return flow(d,k.chartOf(v[0]),uv,k.branch(branch),length,kernel);
        }catch(e){return failure(e);}
      }});
  }
  return tools;
}

function failure(e:unknown){
  if(e instanceof InvalidRange)return {status:'invalid' as const,reason:e.reason};
  if(e instanceof Error)return {status:'unsupported' as const,reason:e.message};
  throw e;
}
