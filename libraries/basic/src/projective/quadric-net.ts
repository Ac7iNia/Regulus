import type {GeometryValue as V,KernelPort,LibraryImport,ObjectKind} from '@projective3d/contracts';
import {complexSectionPoint,equationOf,guarded,implicitPreview,intersectEquations,output,surfaceResolution,type ExtensionTool} from '@projective3d/library';
import {enumeratedLineFamily} from '../classic-lines.ts';
import {metadataOnly} from '../descriptor-mode.ts';
import {equation,FormArithmetic,type Form} from '../singular-polynomial.ts';
import {canonicalIndices,ordinal} from './deep-indices.ts';
import {field,indices,point,real,requireThat,transpose,zero,type Field,type Matrix,type Row} from './quartics-field.ts';
import {pencil} from './quartics-pencil.ts';

export function netThrough(k:Field,points:readonly V[]){
  const pivots:{row:Row;column:number}[]=[];
  for(const {coordinates:x} of points){
    const v=x!;
    let row:Row=[...v.map(t=>k.mul(t,t)),...indices.flatMap(i=>v.slice(i+1).map(t=>k.mul(v[i],t)))];
    for(const q of pivots)if(!zero(row[q.column]))row=k.lin('1',row,k.mul('-1',row[q.column]),q.row);
    const column=row.findIndex(t=>!zero(t));
    requireThat(column>=0,'七点未给出七个独立条件');
    const normalized=row.map(z=>k.div(z,row[column]));
    for(const q of pivots)if(!zero(q.row[column]))q.row=k.lin('1',q.row,k.mul('-1',q.row[column]),normalized);
    pivots.push({row:normalized,column});
  }
  const slots=Array.from({length:10},(_,i)=>i);
  return slots.filter(i=>!pivots.some(q=>q.column===i)).map(i=>slots.map(j=>{
    const pivot=pivots.find(q=>q.column===j);
    return pivot?k.mul('-1',pivot.row[i]):i===j?'1':'0';
  }));
}

function basis(v:V){
  const rows=v.quadricSystem?.basis??v.discriminantNet;
  requireThat(rows?.length===3,'需要射影二维的二次曲面网');
  return rows;
}
function discriminant(kernel:KernelPort,forms:Matrix[]){
  const ops=new FormArithmetic(kernel);
  // Embed the parameter plane [u:v:t] as [u:v:0:t], never interpret
  // these variables as coordinates of a base point in the source space.
  const entries=indices.map(i=>indices.map(j=>{
    const f:Form=new Map();
    forms.forEach((m,l)=>{
      const z=real(m[i][j]);
      if(z===undefined)throw new Error('判别式曲线需要实系数基');
      ops.accumulate(f,indices.map(n=>Number(n===[0,1,3][l])),z);
    });
    return f;
  }));
  function determinant(columns:number[]):Form{
    const i=4-columns.length;
    if(i===3)return entries[i][columns[0]];
    const out:Form=new Map();
    columns.forEach((j,s)=>ops.combine(out,ops.multiply(entries[i][j],determinant(columns.filter(c=>c!==j))).values(),s%2?'-1':'1'));
    return out;
  }
  const f=determinant(indices);
  requireThat(f.size,'网内所有成员均奇异');
  return [{degree:1,terms:[{coefficient:'1',powers:[0,0,1,0]}]},equation(f,4)];
}

function solve(kernel:KernelPort,rows:Matrix){
  const k=field(kernel),forms=rows.map(row=>k.form(row));
  const result=intersectEquations(rows.map(coefficients=>equationOf({kind:'quadric',points:[],coefficients},true)),
    {deep:true,complex:'extended'});
  if(result.status!=='valid')throw new Error(result.reason);
  const s=result.value.system!;
  requireThat(!s.common&&!s.commonCurve&&!s.commonCurveGenerators&&!s.commonCurves?.length&&
    !s.charts.some(c=>c.status==='component'),'公共零点不孤立');
  if(s.charts.some(c=>c.status==='unresolved'||c.nonRealReason))throw new Error('八点组精确分离未完成');
  const points=s.points.map(p=>p.coordinates);
  for(let i=1;points.length<8;i++){
    const root=complexSectionPoint(result.value,i,true);
    if(!root)break;
    points.push(root.coordinates);
  }
  requireThat(points.length===8,'八点组含重合点或未完全分离');
  const items=points.map(x=>{
    if(!x)throw new Error('八点组坐标超出精确数域');
    requireThat(forms.every(q=>zero(k.pair(x,q,x))),'八点组回代失败');
    requireThat(k.mat('MatrixKernel',forms.map(q=>k.apply(q,x)))[0].length===1,'基点不是横截交点');
    return k.call('HomogeneousPoint',[],x);
  });
  return {items,forms,k};
}
export function cayley(kernel:KernelPort,rows:Matrix):V{
  return {kind:'list',points:[],list:{element:'point',items:solve(kernel,rows).items}};
}

function bitangents(kernel:KernelPort,v:V){
  const {items,forms,k}=solve(kernel,basis(v));
  const points=items.map(x=>x.coordinates!);
  // At a rank-three member, singularity of det would make the vertex a
  // non-transverse base point. A rank-two member forces four coplanar
  // base points. Both cases must be excluded before using the 28 pairs.
  for(let i=0;i<5;i++)for(let j=i+1;j<6;j++)for(let l=j+1;l<7;l++)for(let m=l+1;m<8;m++)
    requireThat(!zero(k.det([points[i],points[j],points[l],points[m]])),'八点中有四点共面, 判别式曲线奇异');
  return (i:number,j:number)=>{
    requireThat(i!==j,'请选择两个不同的基点');
    // In a basis starting with these two points the upper 2x2 block
    // is zero along this parameter line. Hence det restricts to a square.
    const row=forms.map(q=>k.pair(points[i],q,points[j]));
    const [u,w]=transpose(k.mat('MatrixKernel',[row]));
    const lift=(x:Row)=>point([x[0],x[1],'0',x[2]]);
    return {u:lift(u),v:lift(w)};
  };
}

export function netTools(library:LibraryImport){
  const tools:ExtensionTool[]=[];
  function add(id:string,command:string,label:string,kind:ObjectKind,inputs:ObjectKind[],fields:string[]=[]){
    tools.push({id,command,label,kind,inputs,fields,scalars:fields.length,defaults:fields.map((_,i)=>String(i+1)),
      description:label,library,group:'command',evaluate:metadataOnly?undefined:guarded((d,values,kernel)=>{
        const [v]=values;
        try{
          if(id==='OctadPoint'){
            const list=v.list,raw=canonicalIndices(kernel,d.parameters.scalars??[]);
            requireThat(list?.element==='point'&&list.items.length===8,'需要八个点');
            return output(kernel,list.items[ordinal(raw[0],8)-1]);
          }
          if(id==='NetDiscriminant'){
            const rows=basis(v),k=field(kernel);
            return implicitPreview({kind:'curve',points:[],equations:discriminant(kernel,rows.map(r=>k.form(r))),
              discriminantNet:rows,split:{status:'coprime'}},surfaceResolution(d,36),d.appearance?.bounds,kernel);
          }
          if(id==='OctadBitangent'){
            const a=canonicalIndices(kernel,d.parameters.scalars??[]);
            const {u,v:w}=bitangents(kernel,v)(ordinal(a[0],8,'基点')-1,ordinal(a[1],8,'基点')-1);
            return output(kernel,{kind:'line',points:[u,w],extent:'line'});
          }
          if(command==='Bitangents'){
            const line=bitangents(kernel,v);
            return enumeratedLineFamily(kernel,Array.from({length:7},(_,i)=>Array.from({length:7-i},(_,j)=>line(i,j+i+1))).flat());
          }
          if(id==='CayleyOctadPoints'){
            const x=field(kernel).call('CayleyPoint',[...values]);
            return output(kernel,{kind:'list',points:[],list:{element:'point',items:[...values,x]}});
          }
          if(values.length===1)return output(kernel,cayley(kernel,basis(v)));
          const p=pencil(kernel,v);
          p.smooth();
          const h=values[1].coefficients!;
          return output(kernel,cayley(kernel,[p.f,p.g,h]));
        }catch(e){
          if(!(e instanceof Error))throw e;
          return {status:e instanceof RangeError?'invalid':'unsupported',reason:e.message};
        }
      })});
  }
  add('OctadPoint','OctadPoint','八点组成员','point',['list'],['序号']);
  add('NetDiscriminant','NetDiscriminant','曲面网判别曲线','curve',['quadricSystem']);
  add('OctadBitangent','OctadBitangent','八点组对应双切线','line',['quadricSystem'],['第一点','第二点']);
  add('NetBitangents','Bitangents','判别曲线双切线','lineFamily',['curve']);
  add('NetCayleyOctad','CayleyOctad','Cayley 八点组','list',['quadricSystem']);
  add('CayleyOctadPoints','CayleyOctad','Cayley 八点组','list',Array(7).fill('point'));
  for(const kind of ['curve','quadricSystem'] as const)
    add('QuarticCayleyOctad'+kind,'CayleyOctad','Cayley 八点组','list',[kind,'quadric']);
  return tools;
}
