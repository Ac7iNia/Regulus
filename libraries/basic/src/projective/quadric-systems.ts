import type {GeometryValue as V,KernelPort,LibraryImport,ObjectKind,ToolSpecification} from '@projective3d/contracts';
import {complexLiteral,guarded,output,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {field,requireThat,zero,type Matrix,type Row} from './quartics-field.ts';
import {netThrough} from './quadric-net.ts';
import {pencil} from './quartics-pencil.ts';

function system(kernel:KernelPort,basis:Matrix):V{
  requireThat(basis.length>=2&&basis.length<=10&&basis.every(row=>row.length===10),'需要 2 至 10 个二次型');
  // Matrix requests support at most eight columns. Eliminate on a copy so
  // that the homogeneous parameters retain the user's order and scaling.
  const k=field(kernel),pivots:{row:Row;column:number}[]=[];
  basis=basis.map(row=>k.call('QuadricForm',[],row).coefficients!);
  for(let row of basis){
    for(const pivot of pivots){
      const x=row[pivot.column];
      if(!zero(x))row=k.lin(pivot.row[pivot.column],row,k.mul('-1',x),pivot.row);
    }
    const column=row.findIndex(x=>!zero(x));
    requireThat(column>=0,'生成二次曲面须线性独立');
    pivots.push({row,column});
  }
  return {kind:'quadricSystem',points:[],quadricSystem:{basis,projectiveDimension:basis.length-1}};
}

export function fixedSystem(library:LibraryImport):ToolSpecification{
  return {reference:{package:library.package,version:library.version,name:'FixedQuadricSystem'},
    output:'quadricSystem',inputs:[],guarantee:'exact-supported-field',
    domain:'有序世界二次型基',degeneracy:'线性相关的生成元',
    literalFrom:v=>v.quadricSystem?{literal:v.quadricSystem.basis.flat()}:undefined,
    evaluate:guarded((d,_,kernel)=>{
      const data=d.parameters.literal??[];
      requireThat(data.length%10===0,'二次型系数不完整');
      const rows=Array.from({length:data.length/10},(_,i)=>data.slice(i*10,i*10+10));
      return output(kernel,system(kernel,rows));
    })};
}

export function systemTools(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  function add(command:string,label:string,inputs:ObjectKind[],n=0){
    const fields=Array.from({length:n},(_,i)=>'λ'+(i+1));
    const id=command+inputs.map(x=>x[0].toUpperCase()+x.slice(1)).join('')+(n||'');
    tools.push({library,id,command,label,inputs,kind:n?'quadric':'quadricSystem',group:'command',
      fields,scalars:n,defaults:fields.map((_,i)=>i?'0':'1'),
      description:n?'按有序生成元和非零齐次参数取成员.':'选取线性独立的生成元, 保留输入顺序.',
      evaluate:metadataOnly?undefined:guarded((d,values,kernel)=>{
        try{
          if(n){
            const rows=values[0].quadricSystem?.basis,args=(d.parameters.scalars??[]).map(complexLiteral);
            requireThat(rows?.length===n&&args.length===n,'齐次参数个数与生成元数目不符');
            const k=field(kernel);
            const c=rows.reduce<Row>((a,r,i)=>k.lin('1',a,args[i],r),Array(10).fill('0'));
            requireThat(!c.every(zero),'齐次参数不能全为零');
            return output(kernel,k.call('QuadricForm',[],c));
          }
          if(values[0].kind==='point')return output(kernel,system(kernel,netThrough(field(kernel),values)));
          if(values[0].kind==='curve'||values[0].kind==='quadricSystem'){
            const {f,g}=pencil(kernel,values[0]);
            return output(kernel,system(kernel,[f,g,...values.slice(1).map(v=>v.coefficients!)]));
          }
          return output(kernel,system(kernel,values.map(v=>v.coefficients!)));
        }catch(e){if(e instanceof RangeError)return {status:'invalid',reason:e.message};throw e;}
      })});
  }
  for(const source of ['line','quadric','curve'] as const)for(const kind of ['point','line','plane'] as const){
    if(source==='line'?kind!=='plane':source==='curve'?kind==='plane':kind==='point')continue;
    const command='Locus'+kind[0].toUpperCase()+kind.slice(1);
    tools.push({library,id:command+'From'+source,command,label:'提取退化'+({point:'点',line:'直线',plane:'平面'})[kind],
      inputs:[source],kind,group:'command',description:'从降维的极空间中提取实际载体.',
      evaluate:metadataOnly?undefined:guarded((_,[v],kernel)=>{
        if(!v.reducedQuarticLocus||v.kind!==kind)return {status:'invalid',reason:'极空间当前类型不符'};
        return output(kernel,{...v,reducedQuarticLocus:undefined});
      })});
  }
  add('QuadricPencil','二次曲面束',['curve']);
  for(const a of ['quadric','sphere'] as const)for(const b of ['quadric','sphere'] as const)
    add('QuadricPencil','二次曲面束',[a,b]);
  add('QuadricNet','二次曲面网',Array(7).fill('point'));
  add('QuadricNet','二次曲面网',['curve','quadric']);
  add('QuadricNet','二次曲面网',['quadricSystem','quadric']);
  add('QuadricNet','二次曲面网',['quadric','quadric','quadric']);
  add('QuadricWeb','四元二次曲面系',Array(4).fill('quadric'));
  for(let n=2;n<=10;n++){
    add('QuadricSystem','二次曲面系',Array(n).fill('quadric'));
    add('QuadricMember','二次曲面系成员',['quadricSystem'],n);
  }
  return tools;
}
