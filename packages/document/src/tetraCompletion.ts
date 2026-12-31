import {nativePartKey,partKey,reservedPartKey,type ConstructionDefinition as Def} from '@projective3d/contracts';
import {DependencyGraph} from '@projective3d/graph';
import {basicLibrary,evenTetra,permuteTetra,tetraEvenPermutations,tetrahedronFaces,tetraPermutations} from '@projective3d/library';
import type {ConstructionDocument} from './store.ts';

type Options={targetId:string;hostId:string;fixedIds?:ReadonlySet<string>;evenOnly?:boolean};
type Branch={permutation:readonly number[];output:Def;created:readonly Def[]};
export type TetraCompletionPlan={source:readonly Def[];branches:readonly Branch[];additions:readonly Def[]};
const builtin=(d:Def)=>d.tool.package===basicLibrary.package;
const slot=(s:string,g:number[])=>String(g[Number(s)-1]);
const pairs=['12','13','14','23','24','34'];
const digits=(s:string)=>s.replace(/[A-D]/g,c=>String('ABCD'.indexOf(c)+1));
const indices=(s:string,g:number[])=>digits(s).replace(/[1-4]/g,c=>slot(c,g));
const pair=(s:string,g:number[])=>indices(s,g).split('').sort().join('');
// BCD, ADC, ABD, ACB form the oriented boundary of ABCD. Every odd
// permutation reverses each mapped face, including a face it fixes.
const reversed=new Map([['Brocard1','Brocard2'],['Brocard2','Brocard1'],
  ['AreaVector','ReverseAreaVector'],['ReverseAreaVector','AreaVector']]);
const reversePath=(key:string)=>key.split('.').map(k=>reversed.get(k)??k).join('.');

// Paths are typed operands, not substrings of formulas or display names.
function projection(key:string,g:number[]){
  const [head,...tail]=key.split('.'),k=reservedPartKey('tetrahedron',head);
  if(k){
    const path=k[0]==='a'?'a'+pair(k.slice(1),g):'f'+slot(k[1],g);
    const mapped=[path,...tail].join('.');
    return k[0]==='f'&&tail.length&&!evenTetra(g)?reversePath(mapped):mapped;
  }
  if(/^[A-D]$/.test(head))return 'A'+slot(digits(head),g);
  return key.replace(/^(A|G|h|S|l|theta|alpha|c)_?([1-4]{1,3}|[A-D]{1,3})$/,(_,prefix,s)=>{
    const next=indices(s,g);
    if(prefix==='S'&&s.length===3)return 'S'+[1,2,3,4].find(i=>!next.includes(String(i)));
    if(next.length===2)return prefix+pair(s,g);
    return prefix+(next[0]>next.at(-1)!?[...next].reverse().join(''):next);
  });
}

function chain(definitions:readonly Def[],options:Options){
  const {hostId,targetId,fixedIds}=options;
  const byId=new Map(definitions.map(d=>[d.id,d])),host=byId.get(hostId),target=byId.get(targetId);
  if(!host||host.internal||host.kind!=='tetrahedron')throw new Error('请选择四面体');
  if(!target||target.internal||target===host)throw new Error('请选择需要补全的构造');
  const vertices=builtin(host)&&['Frame','Tetrahedron'].includes(host.tool.name)&&host.inputs.length===4&&
    host.inputs.every(id=>byId.get(id)?.kind==='point')?host.inputs:[];
  if(new Set(vertices).size!==vertices.length)throw new Error('四面体顶点重复, 无法确定置换');
  // Another tetrahedron is a separate host, even if it uses the same points.
  const fixed=(d:Def)=>d.internal||d!==target&&(d.kind==='tetrahedron'||fixedIds?.has(d.id));
  const ids=new Set([targetId]);
  for(const id of ids){
    const d=byId.get(id)!;
    if(fixed(d)||vertices.includes(id))continue;
    for(const input of d.inputs)ids.add(input);
  }
  const order=new DependencyGraph(definitions).order.filter(id=>ids.has(id)).map(id=>byId.get(id)!);
  return {vertices,byId,order,target,fixed};
}

export function tetraCompletionInputs(definitions:readonly Def[],targetId:string,hostId:string){
  return chain(definitions,{targetId,hostId}).order.filter(d=>!d.internal&&d.id!==targetId&&d.kind!=='tetrahedron');
}

// Negation is an involution on the expressions we generate. Strip only a
// complete outer -(...) group, never merely matching ends as in -(a)+(b).
function negate(x:string){
  if(x==='0')return x;
  if(/^-?\d+(?:\/\d+)?$/.test(x))return x.startsWith('-')?x.slice(1):'-'+x;
  if(x.startsWith('-(')&&x.endsWith(')')){
    let depth=1;
    for(let i=2;i<x.length-1&&depth>0;i++)depth+=x[i]==='('?1:x[i]===')'?-1:0;
    if(depth===1)return x.slice(2,-1);
  }
  return '-('+x+')';
}

function changedParameters(d:Def,host:string,g:number[],inputMembers:readonly (string|null)[]){
  const p={...d.parameters};
  if(inputMembers.some(Boolean))p.inputMembers=inputMembers;
  if(!builtin(d)||!d.inputs.some((id,i)=>id===host&&!d.parameters.inputMembers?.[i]))return p;
  const tool=d.tool.name,key=partKey(d);
  if(key){
    const k=projection(key,g);
    p.indices=k[0]==='f'?tetrahedronFaces[Number(k[1])-1]:[Number(k[1])-1,Number(k[2])-1];
    return p;
  }
  const field=p.expressions?'expressions':'scalars',args=p[field];
  if(!args)return p;
  if(['FaceCenter','FaceTriangle','FacePolygon','Altitude','PerpendicularLineTetrahedron','NearPoint','TriangleCenterFaces','FarPoint'].includes(tool)){
    const i=tool==='TriangleCenterFaces'?1:0,value=args[i];
    if(!/^[1-4]$/.test(value))throw new Error('需要固定的顶点或面序号');
    const next=[...args];
    if(tool==='FarPoint'){
      const edge=pair('1'+(Number(value)+1),g);
      next[i]=String(Math.min(pairs.indexOf(edge),5-pairs.indexOf(edge))+1);
    }else next[i]=slot(value,g);
    p[field]=next;
  }else if(['BaryPoint','NormalizedBaryPoint','BaryPlane','BaryVector'].includes(tool)&&args.length===4){
    p[field]=permuteTetra(g,args);
  }else if(tool==='BaryQuadric'&&args.length===10){
    const q=permuteTetra(g,args.slice(0,4));
    pairs.forEach((ij,i)=>{q[4+pairs.indexOf(pair(ij,g))]=args[i+4];});
    p[field]=q;
  }else if(tool==='BaryLine'&&args.length===6){
    const q:string[]=[];
    pairs.forEach((ij,i)=>{
      const k=indices(ij,g),x=args[i];
      q[pairs.indexOf(pair(ij,g))]=k[0]<k[1]?x:negate(x);
    });
    p[field]=q;
  }
  return p;
}

// An input is an ID plus an optional projection. Keep the order for unknown
// tools, vectors, rays and all constructions with distinguished endpoints.
const unordered=new Set(['Midpoint','Distance','CommonPerpendicular','IntersectLines','IntersectPlanes',
  'IntersectSpheres','TriangleCenter','CircleThreePoints']);
const geometric=new Set(['Line','Segment','Plane']);
function recipe(d:Def,byId:ReadonlyMap<string,Def>,ordered:boolean){
  const {inputMembers,...rest}=d.parameters;
  if(builtin(d)&&d.tool.name==='BaryLine'){
    // A global sign change gives the same Plücker point, even when a
    // coefficient happens to vanish at the current slider setting.
    const field=rest.expressions?'expressions':'scalars',q=rest[field];
    if(q){
      const opposite=q.map(negate);
      if(JSON.stringify(opposite)<JSON.stringify(q))rest[field]=opposite;
    }
  }
  const parameters=Object.entries(rest).filter(([,v])=>v!==undefined).sort(([a],[b])=>a.localeCompare(b));
  let inputs=d.inputs.map((id,i)=>{
    const k=inputMembers?.[i];
    return [id,k&&byId.get(id)?.kind==='tetrahedron'?projection(k,tetraPermutations[0]):k??null];
  });
  const {name,package:pkg,version}=d.tool;
  if(builtin(d)){
    if(name==='TriangleCenterFrame'||reversed.has(name)){
      const triangle=byId.get(d.inputs[0]);
      if(triangle&&builtin(triangle)&&triangle.tool.name==='Triangle'){
        inputs=triangle.inputs.map((id,i)=>[id,triangle.parameters.inputMembers?.[i]??null]);
        if(name==='TriangleCenterFrame')inputs.sort();
        else{
          // Cyclically rotating the ordered vertices changes neither the
          // area vector nor a Brocard point. Reflections remain distinct.
          const first=inputs.indexOf([...inputs].sort()[0]);
          inputs=inputs.slice(first).concat(inputs.slice(0,first));
        }
      }
    }
    if(unordered.has(name)||geometric.has(name)&&!ordered)inputs.sort();
  }
  return JSON.stringify([pkg,version,name,d.kind,d.partMode==='copy',parameters,inputs]);
}

function allocateNames(definitions:readonly Def[]){
  const used=new Set(definitions.map(d=>d.name));
  return (source:Def)=>{
    const base=/^[\p{L}_][\p{L}\p{N}_]*'*$/u.test(source.name)&&source.name.length<4000?source.name:'obj';
    const stem=base.replace(/'+$/,''),primes=base.slice(stem.length);
    let i=2,name:string;
    do{name=stem+'_'+(i++)+primes;}while(used.has(name));
    used.add(name);
    return name;
  };
}

/** Compute an orbit of construction recipes, never an orbit of coordinates.
 * Reuse an existing definition before allocating a sibling. Unused ancestors
 * of a symmetric output are pruned before the preview reaches the user. */
export function previewTetraCompletion(definitions:readonly Def[],options:Options):TetraCompletionPlan{
  const {targetId,hostId}=options;
  const {vertices,byId,order,target,fixed}=chain(definitions,options);
  const slots=new Map<string,Def>(),known=new Map<string,Def>(),directed=new Map<string,Def>(),fresh=new Map<string,Def>();
  const name=allocateNames(definitions),branches:Branch[]=[],used=new Set<string>(),outputs=new Set<string>();
  const tools=new Set(order.map(d=>d.tool.name));
  const ordered=new Set<string>();
  const faces=new Set(order.filter(d=>!fixed(d)&&builtin(d)&&d.tool.name==='FaceTriangle'&&d.inputs[0]===hostId).map(d=>d.id));
  // Reversal may change the tool itself. Include its counterpart when
  // looking for existing definitions so a second completion is a no-op.
  for(const name of tools)if(reversed.has(name))tools.add(reversed.get(name)!);
  for(const d of order)if(!builtin(d)||!['Foot','CommonPerpendicular','Distance','PerpendicularLineLine',
    'PerpendicularLinePlane','ParallelLine','IntersectLines','IntersectPlanes'].includes(d.tool.name))
    for(const id of d.inputs)ordered.add(id);
  for(const d of definitions){
    if(d.internal)continue;
    const k=nativePartKey(d);
    if(k&&d.inputs[0]===hostId)slots.set(k,d);
    if(d.inputs.length&&tools.has(d.tool.name)){
      const key=recipe(d,byId,false);
      if(!known.has(key)||d===target)known.set(key,d);
      if(geometric.has(d.tool.name))directed.set(recipe(d,byId,true),d);
    }
  }
  for(const g of options.evenOnly?tetraEvenPermutations:tetraPermutations){
    const odd=!evenTetra(g);
    const image=new Map<string,Def>(),virtual=new Map<string,string>();
    for(const d of order){
      if(fixed(d))continue;
      const vertex=vertices.indexOf(d.id);
      if(vertex>=0){image.set(d.id,byId.get(vertices[g[vertex]-1])!);continue;}
      if(!d.inputs.some(id=>id===hostId||image.has(id)||virtual.has(id)||odd&&faces.has(id)))continue;
      const key=nativePartKey(d);
      if(key&&d.inputs[0]===hostId){
        const address=projection(key,g),mapped=slots.get(address);
        if(mapped){image.set(d.id,mapped);continue;}
        // A deleted built-in part stays deleted. Refer directly to its
        // projection just as the command parser does for a bare frame.
        if(d!==target){virtual.set(d.id,address);continue;}
      }
      const inputs=d.inputs.map(id=>virtual.has(id)?hostId:image.get(id)?.id??id);
      const members=d.inputs.map((id,i)=>{
        const k=d.parameters.inputMembers?.[i];
        if(k&&odd&&faces.has(id))return reversePath(k);
        return k&&id===hostId?projection(k,g):virtual.get(id)??k??null;
      });
      const parameters=changedParameters(d,hostId,g,members);
      const reverse=odd&&builtin(d)&&(faces.has(d.inputs[0])||
        d.inputs[0]===hostId&&/^f[1-4]\.triangle$/.test(members[0]??''))&&reversed.get(d.tool.name);
      const changed:Def={...d,inputs,parameters,...reverse&&{tool:{...d.tool,name:reverse}},...key&&{partMode:'copy' as const}};
      const oriented=geometric.has(d.tool.name)&&ordered.has(d.id);
      const signature=recipe(changed,byId,oriented);
      if(signature===recipe(d,byId,oriented))continue;
      const table=oriented?directed:known;
      let next=table.get(signature);
      if(!next){
        if(fresh.size>=4096)throw new Error('补全对象过多, 请指定公共输入或缩短构造链');
        next={...changed,id:crypto.randomUUID(),name:name(d)};
        table.set(signature,next);
        fresh.set(next.id,next);
        byId.set(next.id,next);
      }
      image.set(d.id,next);
    }
    const output=image.get(targetId)??target;
    if(outputs.has(output.id))continue;
    outputs.add(output.id);
    const need=new Set([output.id]);
    for(const id of need)if(fresh.has(id)&&!used.has(id))for(const input of fresh.get(id)!.inputs)need.add(input);
    const created=[...fresh.values()].filter(d=>need.has(d.id)&&!used.has(d.id));
    for(const d of created)used.add(d.id);
    branches.push({permutation:g,output,created});
  }
  return {source:definitions,branches,additions:[...fresh.values()].filter(d=>used.has(d.id))};
}

export function commitTetraCompletion(doc:ConstructionDocument,plan:TetraCompletionPlan){
  if(doc.definitions!==plan.source||doc.editing)throw new Error('构造已更改, 请重新预览');
  if(!plan.additions.length)throw new Error('没有可补全的构造');
  doc.add(plan.additions);
}
