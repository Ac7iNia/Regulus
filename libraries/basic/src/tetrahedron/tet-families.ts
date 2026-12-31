import type {LibraryImport,ObjectKind,ToolSpecification} from '@projective3d/contracts';
import type {ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {tetraQuartics} from './quartic-catalog.ts';
import {diagonal,ellipsoid,fixedInterpolation,fixedQuartic,pencil,previewQuartic,symmetric,throughPoints} from './tet-quartics.ts';
import {specialTetrahedron} from './tet-special.ts';

export function tetFamilies(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  function add(command:string,label:string,kind:ObjectKind,inputs:ObjectKind[],description:string,
    evaluate:ToolSpecification['evaluate']|undefined,fields?:string[],defaults?:string[],suffix=''){
    tools.push({library,id:command+suffix,command,label,kind,inputs,description,group:'command',
      fields,defaults,scalars:fields?.length,evaluate,resample:metadataOnly||kind!=='surface'?undefined:previewQuartic});
  }
  for(const target of ['quadric','matrix','sphere'] as const){
    const suffix=target==='quadric'?'':target==='matrix'?'Matrix':'Sphere';
    const description='选择等度共轭或四面体与不动点, 再选二次曲面, 球或重心坐标下的对称矩阵.';
    add('SymmetricQuartic','对称共轭四次曲面','surface',['isoconjugation',target],description,
      metadataOnly?undefined:symmetric,undefined,undefined,suffix);
    add('SymmetricQuartic','对称共轭四次曲面','surface',['tetrahedron','point',target],description,
      metadataOnly?undefined:symmetric,undefined,undefined,suffix+'Frame');
  }
  for(const {command,label,description,carrier,parameter,count,group} of tetraQuartics){
    const anchors:[string,ObjectKind[]][]=group==='一般型'?[['',['tetrahedron']]]:
      [['',['isoconjugation']],['Frame',['tetrahedron','point']]];
    for(const [suffix,base] of anchors){
      if(count)add(command,label,'surface',[...base,...Array<ObjectKind>(count).fill('point')],description,
        metadataOnly?undefined:throughPoints,undefined,undefined,suffix);
      else if(parameter)add(command,label,'surface',carrier?[...base,carrier]:base,description,
        metadataOnly?undefined:pencil,['t'],['1'],suffix);
      else if(command==='ZeroDiagonalQuartic')for(const kind of ['quadric','sphere'] as const)
        add(command,label,'surface',[...base,kind],description,metadataOnly?undefined:symmetric,
          undefined,undefined,(kind==='sphere'?'Sphere':'')+suffix);
    }
  }
  add('SteinerCircumellipsoid','Steiner 外接椭球','quadric',['tetrahedron'],
    '选择四面体, 作以重心为中心的 Steiner 外接椭球.',metadataOnly?undefined:ellipsoid);
  add('SteinerInellipsoid','Steiner 内接椭球','quadric',['tetrahedron'],
    '选择四面体, 作与四个面相切于面重心的椭球.',metadataOnly?undefined:ellipsoid);
  add('DiagonalQuadricNet','对角二次曲面网','quadric',['isoconjugation'],
    '选择等度共轭, 输入与共轭权重正交的四个对角系数.',metadataOnly?undefined:diagonal,
    ['a1','a2','a3','a4'],['1','1','1','-3']);
  const models:[string,string,string,string[],string[]][]=[
    ['Orthocentric','垂心','选择顶点 A, 输入底边, 第三点的水平偏移与高度, 以及第四点的高度.',
      ['a','b','c','h'],['4','1','3','4']],
    ['Equifacial','等面','选择中心, 输入外接长方体的三个半边长.',['a','b','c'],['1','2','3']],
    ['Isodynamic','等力','选择反演中心, 输入正四面体中心的三个偏移和外接立方体半边长.',
      ['a','b','c','r'],['1','2','3','4']],
    ['Trirectangular','直角','选择直角顶点, 输入三条坐标轴上的有向棱长.',['a','b','c'],['2','3','4']],
    ['Regular','正','选择中心, 输入棱长.',['a'],['4']]
  ];
  for(const [prefix,label,description,fields,defaults] of models)
    add(prefix+'Tetrahedron',label+'四面体','tetrahedron',['point'],description,
      metadataOnly?undefined:specialTetrahedron,fields,defaults);
  return tools;
}

export function fixedTetFamilies(library:LibraryImport):ToolSpecification[]{
  return metadataOnly?[]:[fixedQuartic(library),fixedInterpolation(library)];
}
