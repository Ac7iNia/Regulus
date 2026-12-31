import {projectiveInvariants} from '@projective3d/library';
import {closureOperation} from './classicalClosure.ts';
import {isClassical,ringOf,showForms,type Classical,type Evidence,type Space} from './classicalTypes.ts';
import {integer,requireArgs} from './extendedCommon.ts';
import type {AlgebraValue} from './types.ts';

// Restore the embedding saved by AffineChart. In particular the omitted
// coordinate need not have been the last one or the finite-chart weight.
function compactify(source:Classical,name:string){
  if(source.kind==='projectiveSet')return source;
  const chart=source.chart as {space:Space}|undefined;
  const {names,frame}=source.space;
  let extra='w';
  while(names.includes(extra))extra='_'+extra;
  const target=chart?.space.names??(frame&&names.length===4?names:[...names,extra]);
  const result=closureOperation('ProjectiveClosure',source,[name,'['+target.join(',')+']'],()=>undefined);
  if(!isClassical(result))throw new Error('未能取得射影闭包');
  return result;
}

export function invariantOperation(id:string,source:Classical,args:string[]):AlgebraValue|undefined{
  if(!['Dimension','Degree','ArithmeticGenus'].includes(id))return;
  if(!['affineSet','projectiveSet','ideal'].includes(source.kind))return;
  requireArgs(id,args,1);
  const closed=compactify(source,args[0]),r=ringOf(closed);
  const {dimension,degree,genus,detail}=projectiveInvariants(r,closed.forms,closed.space.frame);
  const evidence:Evidence[]=[
    ...(closed.evidence??[]),
    {label:source===closed?'射影方程':'射影闭包',value:showForms(r,closed.forms)},
    {label:'维数',value:String(dimension)},
    {label:'次数',value:String(degree)},
    {label:'计数依据',value:detail}
  ];
  if(genus!==undefined)evidence.push({label:'算术亏格',value:String(genus)});
  const value=id==='Dimension'?dimension:id==='Degree'?degree:genus;
  if(value===undefined)throw new Error(dimension===1?'未能认证纯维, 无法确定算术亏格':'算术亏格需要一维射影曲线');
  return {...integer(value),classical:true,detail,evidence};
}
