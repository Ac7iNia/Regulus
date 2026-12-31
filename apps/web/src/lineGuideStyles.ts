import type {LineStyle} from '@projective3d/contracts';
import {pointGuide} from '@projective3d/render/point-guide';
export type GuideStyle={color:string;lineStyle:LineStyle;size:number};
const style=(color:string,size:number,lineStyle:LineStyle='solid'):GuideStyle=>({color,lineStyle,size});
export const guideDefaults={
  candidate:style('#d1374d',pointGuide.segmentSize,'dashed'),
  axis1:style('#177caa',2.2,'dashed'),axis2:style('#29a88b',2.2,'dashed'),
  member1:style('#ed893d',2.1),member2:style('#a469de',2.1),
  samples:style('#54afc2',.9)
};
export type Guides=typeof guideDefaults;
export type Role=keyof Guides;
export const axisRole=(index:number)=>index%2?'axis2':'axis1';
export const memberRole=(index:number)=>index%2?'member2':'member1';
export function guideRoles(axes:number,members:number,canSample:boolean,special:boolean){
  const roles:Partial<Record<Role,string>>={};
  if(!members)roles.candidate='当前预览线';
  if(axes)roles.axis1=special?'轴线':'准线 1';
  if(axes>1)roles.axis2='准线 2';
  if(members)roles.member1='成员 1';
  if(members>1)roles.member2='成员 2';
  if(canSample)roles.samples='3D 采样线';
  return roles;
}
export const guideKey='projective3d.linePreview.v1';
export function readGuides(raw:string|null):Guides{
  try{
    const prefs=JSON.parse(raw??'null'),result={...guideDefaults};
    for(const key of Object.keys(result) as Role[]){
      const entry=prefs?.[key];
      if(key==='candidate'&&entry?.color==='#e68b34'&&entry.size===1.7&&entry.lineStyle==='dashed')continue;
      if(!entry||typeof entry.color!=='string'||!/^#[0-9a-f]{6}$/i.test(entry.color)||
        !Number.isFinite(entry.size)||entry.size<.3||entry.size>6||
        !['solid','dotted','dashed','dash-dot'].includes(entry.lineStyle))continue;
      result[key]={color:entry.color,size:entry.size,lineStyle:entry.lineStyle};
    }
    return result;
  }catch{return guideDefaults;}
}
