import type {GgbRecipe,GgbRef} from './ggbTypes.ts';
import {pointRecipes} from './ggbPoints.ts';

type Helper=(recipe:GgbRecipe)=>GgbRef;

// XML rejects NUL, so these local output references cannot be supplied by a
// source label. Resolve after alias allocation, never parse original names.
const slot=(index:number)=>'\0'+index+'\0';
export function resolvePolySlots(part:GgbRecipe,labels:string[]):GgbRecipe{
  const resolve=(s:string)=>s.replace(/\0(\d+)\0/g,(_,i:string)=>{
    const label=labels[Number(i)];
    if(!label)throw new Error('多面体输出槽无效');
    return label;
  });
  if(part.part?.startsWith('f'))return {...part,region:labels[0]+'.'+part.part+'.polygon',vertices:part.vertices?.map(resolve)};
  return part.body.includes('\0')||part.vertices?.some(v=>v.includes('\0'))?
    {...part,body:resolve(part.body),...part.vertices&&{vertices:part.vertices.map(resolve)}}:part;
}

const segment=(a:string,b:string):GgbRecipe=>({kind:'线段',body:'Segment('+a+','+b+')',vertices:[a,b]});
const polygon=(vertices:string[]):GgbRecipe=>({kind:'多边形',body:'Polygon('+vertices.join(',')+')',vertices});

function solidParts(name:string,base:string[],tip:string,helper:Helper){
  const n=base.length;
  // No general polyhedron host exists in the native library. Report the
  // unsupported whole separately while preserving all usable named outputs.
  const whole={kind:'多面体',body:''};
  const bottom=base.map((a,i)=>segment(a,base[(i+1)%n]));
  if(name==='Pyramid')return [
    whole,polygon(base),...base.map((a,i)=>polygon([a,base[(i+1)%n],tip])),
    ...bottom,...base.map((a,i)=>i?segment(a,tip):segment(tip,a))
  ];
  const v=helper({kind:'向量',body:'Vector('+base[0]+','+tip+')'}).label;
  const top=base.map((_,i)=>i?slot(i):tip);
  return [
    whole,...base.slice(1).map(a=>({kind:'点',body:'Translate('+a+','+v+')'})),
    polygon(base),...base.map((a,i)=>polygon([a,base[(i+1)%n],top[(i+1)%n],top[i]])),polygon(top),
    ...bottom,...base.map((a,i)=>i?segment(a,top[i]):segment(tip,a)),
    ...top.map((a,i)=>segment(top[(i+1)%n],a))
  ];
}

function polygonRecipes(name:string,inputs:readonly GgbRef[],outputs:readonly GgbRef[],helper:Helper){
  const [a,b]=inputs;
  const isFace=(r:GgbRef)=>r.kind==='多边形'||r.kind==='三角形'||r.kind==='平面'&&!!r.region;
  function ring(face:GgbRef){
    if(face.kind==='多边形')return face.label;
    // Reference the owner itself so deleting a triangle or a tetrahedron
    // also removes its constrained points even when the vertices survive.
    return helper(face.region?{kind:'多边形',body:face.region}:
      polygon(['A','B','C'].map(key=>face.label+'.'+key))).label;
  }
  if(name==='PointIn'&&inputs.length===1&&outputs.length===1&&isFace(a)){
    const region=ring(a);
    const carrier=helper({kind:'平面',body:'PolygonPlane('+region+')'}).label;
    return [{kind:'点',body:'PointInPolygon('+region+',0,0)',hint:outputs[0].coords,carrier,region}];
  }
  if(name==='IntersectPath'&&inputs.length===2){
    const solid=inputs.find(r=>r.kind==='四面体'),plane=inputs.find(r=>r.kind==='平面'&&r.sourceType!=='polygon3d');
    if(!solid||!plane)return;
    const n=(outputs.length-1)/2;
    if(n!==0&&n!==3&&n!==4)return;
    const vertices=Array.from({length:n},(_,i)=>slot(i+1));
    return [
      {kind:'多边形',body:'Intersect('+solid.label+','+plane.label+')',vertices},
      ...vertices.map((_,i)=>({kind:'点',body:slot(0)+'.v'+(i+1),hint:outputs[i+1].coords})),
      ...vertices.map((a,i)=>segment(a,vertices[(i+1)%n]))
    ];
  }
  if(name!=='Intersect'||!a||!b)return;
  const extended=inputs.map(r=>{
    if(!r.allowOutlyingIntersections||!['线段','射线'].includes(r.kind))return r;
    const p=helper({kind:'点',body:'Point('+r.label+',0)'}).label;
    return helper({kind:'直线',body:'ParallelLine('+p+','+r.label+')'});
  });
  if(inputs.length===2&&outputs.length===1){
    const face=extended.find(isFace);
    const line=extended.find(r=>['线段','射线','直线'].includes(r.kind));
    if(face&&line){
      const region=ring(face);
      const support=face.kind==='三角形'?face.label+'.plane':face.kind==='平面'?face.label:
        helper({kind:'平面',body:'PolygonPlane('+region+')'}).label;
      const hit=helper({kind:'点',body:'Intersect('+line.label+','+support+')'}).label;
      return [{kind:'点',body:'CheckedPolygonPoint('+region+','+hit+')'}];
    }
  }
  if(extended.some((r,i)=>r!==inputs[i]))return pointRecipes(name,extended,outputs,helper);
}

/** Preserve every source output slot, including unnamed ones. A label can survive a vertex rename. */
export function partRecipes(name:string,inputs:readonly GgbRef[],outputs:readonly string[],helper?:Helper,
    hints:readonly GgbRef[]=[]):GgbRecipe[]|undefined{
  if(helper&&hints.length===outputs.length&&['Intersect','IntersectPath','PointIn'].includes(name))
    return polygonRecipes(name,inputs,hints,helper);
  if(!inputs.every(p=>p.kind==='点'))return;
  const vertices=inputs.map(p=>p.label);
  const n=vertices.length;
  if(helper&&(name==='Prism'&&n>=4&&outputs.length===5*(n-1)+2||
      name==='Pyramid'&&n>=5&&outputs.length===3*(n-1)+2))
    return solidParts(name,vertices.slice(0,-1),vertices[n-1],helper);
  const host=(kind:string,command:string):GgbRecipe=>({kind,body:command+'('+vertices.join(',')+')',vertices});
  const edge=(part:string,i:number,j:number):GgbRecipe=>({kind:'线段',body:'',part,vertices:[vertices[i],vertices[j]]});
  const face=(part:string,vertices:string[]):GgbRecipe=>({kind:'平面',body:'',part,vertices});
  if(name==='Tetrahedron'&&n===3&&outputs.length===12){
    // PlatonicSolidsFactory uses the inward faces CAB, DAC, BAD and CBD.
    // Edges appear at their first visit along these oriented rings.
    const apex=slot(1),[a,b,c]=vertices;
    const spoke=(part:string,x:string,y:string):GgbRecipe=>({kind:'线段',body:'',part,vertices:[x,y]});
    return [
      {kind:'四面体',body:'Tetrahedron('+[a,b,c,apex].join(',')+')',vertices:[a,b,c,apex]},
      {kind:'点',body:'RegularApex('+vertices.join(',')+')'},
      face('f4',[c,a,b]),face('f2',[apex,a,c]),face('f3',[b,a,apex]),face('f1',[c,b,apex]),
      edge('a13',2,0),edge('a12',0,1),edge('a23',1,2),
      spoke('a14',apex,a),spoke('a34',c,apex),spoke('a24',apex,b)
    ];
  }
  if(name==='Pyramid'&&n===4&&outputs.length===11){
    // GeoGebra AlgoPolyhedronPointsPyramid.updateOutput: base, side faces,
    // base edges, then one spoke per base vertex. The first side creates
    // both spokes 2->4 and 4->1. Subsequent sides reuse existing edges.
    const [a,b,c,d]=vertices;
    return [
      host('四面体','Tetrahedron'),
      face('f4',[a,b,c]),face('f3',[a,b,d]),face('f1',[b,c,d]),face('f2',[c,a,d]),
      edge('a12',0,1),edge('a23',1,2),edge('a13',2,0),
      edge('a14',3,0),edge('a24',1,3),edge('a34',2,3)
    ];
  }
  if(name==='Polygon'&&n>=3&&outputs.length===n+1){
    // AlgoPolygon.setOutput walks consecutive edges. Regulus numbers
    // triangle sides by endpoint pair, larger polygons by edge ordinal.
    const triangle=n===3;
    return [
      triangle?host('三角形','Triangle'):host('多边形','Polygon'),
      ...vertices.map((_,i)=>edge(triangle?['a12','a23','a13'][i]:'e'+(i+1),i,(i+1)%n))
    ];
  }
}
