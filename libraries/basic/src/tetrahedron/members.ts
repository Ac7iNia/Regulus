import {nativePartKey,partKey,reservedPartKey,sharedPart,type ConstructionDefinition as Definition,type ObjectKind} from '@projective3d/contracts';
import {basicLibrary,tetrahedronFaces} from '@projective3d/library';
import {centers,centerSymbol} from '../triangle/centers.ts';
import {cubics} from '../triangle/cubics.ts';
import {namedFeatures} from '../triangle/features.ts';

const centersByName=new Map(centers.map(({index})=>[centerSymbol(index),index]));
const etc=new Set(centers.map(c=>c.index)),gibert=new Set(cubics.map(c=>c.index));
const tetraCenters=new Map(Object.entries({
  G:'Centroid',I:'Incenter',O:'Circumcenter',M:'MongePoint',"G'":'Symmedian',"O'":'IsogonalCircumcenter'
}));
// Worker-only projections with no independent command or palette entry.
export const geometryMemberTools=[
  ['MemberRadius','sphere','scalar'],['CirclePlane','circle','plane'],
  ['MemberDirection','line','vector'],['MemberNormal','plane','vector'],
  ['MemberAxis','lineFamily','line']
] as const;
const oriented=['AreaVector','ReverseAreaVector','Brocard1','Brocard2'];
const geometryKeys:Partial<Record<ObjectKind,string[]>>={
  sphere:['O','r','eq'],circle:['plane'],plane:['n'],line:['dir','plucker'],
  segment:['dir','plucker'],lineFamily:['axis'],quadric:['matrix']
};
const edges=[[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]] as const;
const sides=[[1,2],[2,0],[0,1]] as const;
const centerIndex=(key:string)=>centersByName.get(key)??Number(/^X_?(\d+)$/.exec(key)?.[1]);
const faceAngles:readonly [number,number,number][]=[
  [0,1,2],[0,2,1],[1,0,2],[0,1,3],[0,3,1],[1,0,3],[0,2,3],[0,3,2],[2,0,3],[1,2,3],[1,3,2],[2,1,3]
];

export function normalizeMemberKey(key:string){
  return key.replace(/^θ/,'theta').replace(/^α/,'alpha').replace(/^β/,'beta').replace(/^γ/,'gamma');
}

function parseSingle(raw:string,max:3|4):number|undefined{
  if(raw.length!==1)return;
  const digit=Number(raw)-1;
  if(Number.isInteger(digit)&&digit>=0&&digit<max)return digit;
  const letter='ABCD'.slice(0,max).indexOf(raw);
  return letter>=0?letter:undefined;
}

function parsePair(raw:string,max:3|4):readonly [number,number]|undefined{
  if(raw.length!==2)return;
  const digits=max===4?/^[1-4]{2}$/:/^[1-3]{2}$/;
  const letters=max===4?/^[A-D]{2}$/:/^[A-C]{2}$/;
  if(!digits.test(raw)&&!letters.test(raw))return;
  const i=parseSingle(raw[0],max),j=parseSingle(raw[1],max);
  if(i===undefined||j===undefined||i===j)return;
  return i<j?[i,j]:[j,i];
}

function parseTriple(raw:string,max:3|4):readonly [number,number,number]|undefined{
  if(raw.length!==3)return;
  const digits=max===4?/^[1-4]{3}$/:/^[1-3]{3}$/;
  const letters=max===4?/^[A-D]{3}$/:/^[A-C]{3}$/;
  if(!digits.test(raw)&&!letters.test(raw))return;
  const i=parseSingle(raw[0],max),j=parseSingle(raw[1],max),k=parseSingle(raw[2],max);
  if(i===undefined||j===undefined||k===undefined||i===j||j===k||i===k)return;
  return i<k?[i,j,k]:[k,j,i];
}

function parseTetraFaceIndex(raw:string):number|undefined{
  const single=parseSingle(raw,4);
  if(single!==undefined)return single;
  const triple=parseTriple(raw,4);
  if(triple)return 6-triple[0]-triple[1]-triple[2];
}

type Host=Pick<Definition,'id'|'kind'>&Partial<Pick<Definition,'tool'|'inputs'|'parameters'>>;
// A registry lookup may supply only kind and ID. A concrete host needs
// a complete source recipe before it can project unmaterialized slots.
function projectsPentahedron(host?:Host){
  if(!host?.inputs)return true;
  return host.tool?.name==='SylvesterPentahedron'&&host.inputs.length===1||
    host.tool?.name==='CompletePentahedron'&&host.inputs.length===7;
}
function polygonCount(host?:Host){
  if(host?.tool?.name==='FacePolygon')return 3;
  if(host?.tool?.name==='Polygon')return host.inputs?.length;
  if(host?.tool?.name==='PentahedronRegion')return host.parameters?.indices?.length;
}
const numbered=(prefix:string,count:number)=>Array.from({length:count},(_,i)=>prefix+(i+1));
export function memberKeys(kind:ObjectKind,host?:Host,vertexCount?:number){
  if(geometryKeys[kind])return geometryKeys[kind]!;
  if(kind==='pentahedron')return projectsPentahedron(host)?[...numbered('v',10),...numbered('e',10),...numbered('f',5)]:[];
  if(kind==='polygon'){
    const size=polygonCount(host)??vertexCount,n=size??3;
    return [...numbered('v',n),...numbered('A',n),...numbered('e',n),
      ...Array.from({length:size??2},(_,i)=>'a'+(i+1)+((i+1)%n+1)),'f','Plane','Area','S'];
  }
  if(kind==='tetrahedron')return [
    ...tetraCenters.keys(),
    'A1','A2','A3','A4',
    ...edges.map(([i,j])=>'a'+(i+1)+(j+1)),
    'f1','f2','f3','f4',
    ...edges.map(([i,j])=>'l'+(i+1)+(j+1)),
    ...edges.map(([i,j])=>'a'+(i+1)+(j+1)+'.mid'),
    ...tetrahedronFaces.flatMap((_,i)=>['G','O','H','I','N','triangle','polygon','n',...oriented].map(key=>'f'+(i+1)+'.'+key)),
    'G1','G2','G3','G4',
    'h1','h2','h3','h4',
    'Circumsphere','Insphere',
    'V','V_or',
    'S1','S2','S3','S4',
    ...edges.map(([i,j])=>'theta'+(i+1)+(j+1)),
    ...edges.map(([i,j])=>'c'+(i+1)+(j+1)),
    ...faceAngles.map(([i,j,k])=>'alpha'+(i+1)+(j+1)+(k+1)),
    'k_op'
  ];
  return kind==='triangle'?[
    'A','B','C','A1','A2','A3',
    'a','b','c','a12','a13','a23',
    'alpha','beta','gamma','c1','c2','c3',
    'Area','S','f','Plane','plane',...oriented,
    'G','I','O','H','N','Euler','X_6','K001',
    ...namedFeatures.map(f=>f.command),
    ...[...centersByName.keys()].filter((s):s is string=>!!s&&s.length>1)
  ]:[];
}

// Construct this recipe only for a requested member. It is evaluated against
// the ordered host value and never added to the document unless named explicitly.
function directMember(host:Host,rawKey:string):Definition|undefined{
  const tetra=host.kind==='tetrahedron';
  const key=normalizeMemberKey(rawKey);
  const make=(kind:ObjectKind,name:string,parameters:Definition['parameters']={},path=key):Definition=>({
    kind,id:host.id+'.'+path,name:path,inputs:[host.id],tool:{...basicLibrary,name},parameters
  });
  if(host.kind==='sphere'){
    if(key==='O')return make('point','SphereCenter');
    if(key==='r')return make('scalar','MemberRadius');
    if(key==='eq')return make('matrix','SphereMatrix');
  }
  if(host.kind==='quadric'&&key==='matrix')return make('matrix','QuadricMatrix');
  if(host.kind==='circle'&&key==='plane')return make('plane','CirclePlane');
  if(host.kind==='plane'&&key==='n')return make('vector','MemberNormal');
  if(host.kind==='line'||host.kind==='segment'){
    if(key==='dir')return make('vector','MemberDirection');
    if(key==='plucker')return make('matrix','Plucker');
  }
  if(host.kind==='lineFamily'&&key==='axis')return make('line','MemberAxis');
  if(host.kind==='polygon'){
    if(key==='f'||key==='Plane')return make('plane','PolygonPlane',{},'f');
    if(key==='Area'||key==='S')return make('scalar','PolygonAreaOf',{},'Area');
    const n=polygonCount(host),slot=reservedPartKey(host.kind,key,n);
    if(!slot)return;
    const i=Number(slot.slice(1))-1;
    if(slot.startsWith('v'))return make('point','PolygonVertex',{indices:[i]},slot);
    // A typed last-to-first pair is a condition on the size. Keep that
    // condition for a cell whose cyclic order is known only on evaluation.
    const digits=key.replace(/^a_?/,'');
    if(!n&&i>=2&&(digits==='1'+(i+1)||digits===String(i+1)+'1'))
      return make('segment','PolygonEdge',{indices:[i,0],extent:'segment'},'a'+(i+1)+'1');
    // A registry projection receives only kind and ID. Its evaluator will
    // close the last edge using the current value's vertex count.
    return make('segment','PolygonEdge',{indices:n?[i,(i+1)%n]:[i],extent:'segment'},slot);
  }
  if(host.kind==='pentahedron'){
    if(!projectsPentahedron(host))return;
    const slot=reservedPartKey(host.kind,key);
    if(!slot)return;
    const indices=[Number(slot.slice(1))-1];
    if(slot.startsWith('v'))return make('point','PentahedronVertex',{indices});
    if(slot.startsWith('e'))return make('segment','PentahedronEdge',{indices});
    return make('plane','PentahedronFace',{indices});
  }
  if(!tetra&&host.kind!=='triangle')return;
  // A face still denotes a plane on its own. Its ordered triangle and both
  // endpoints of an edge are available from the tetrahedron, without making
  // intermediate document objects or taking a center of an arbitrary plane.
  if(tetra&&key.includes('.')){
    const [base,leaf,...extra]=key.split('.');
    if(!leaf||extra.length)return;
    const parent=directMember(host,base);
    const role=parent&&partKey(parent);
    if(!parent||!role)return;
    if(parent.tool.name==='TetrahedronEdge'&&leaf==='mid'){
      const scalars=[0,1,2,3].map(i=>parent.parameters.indices!.includes(i)?'1':'0');
      return make('point','BaryPoint',{scalars},role+'.mid');
    }
    if(parent.tool.name==='TetrahedronFace'&&(leaf==='triangle'||leaf==='polygon'))
      return make(leaf,leaf==='triangle'?'FaceTriangle':'FacePolygon',{scalars:[role.slice(1)]},role+'.'+leaf);
    const index=centerIndex(leaf);
    if(parent.tool.name==='TetrahedronFace'&&etc.has(index)){
      const scalars=[String(index),role.slice(1)];
      return make('point','TriangleCenterFaces',{scalars},role+'.'+(centerSymbol(index)??'X_'+index));
    }
    return;
  }
  const slot=reservedPartKey(host.kind,key);
  if(slot?.startsWith('a')){
    const i=Number(slot[1])-1,j=Number(slot[2])-1;
    return make('segment',tetra?'TetrahedronEdge':'TriangleEdge',
      {indices:tetra?[i,j]:sides[3-i-j],extent:'segment'});
  }
  if(slot?.startsWith('f'))return make('plane','TetrahedronFace',{indices:tetrahedronFaces[Number(slot[1])-1]});
  if(tetra){
    const center=tetraCenters.get(key);
    if(center)return make('point',center);
    if(key==='Circumsphere'||key==='Insphere')return make('sphere',key);
    if(/^(?:[ABCD]|A_?[1-4])$/.test(key)){
      const index=key.length===1?'ABCD'.indexOf(key):Number(key.at(-1))-1;
      return make('point','BaryPoint',{scalars:[0,1,2,3].map(i=>i===index?'1':'0')});
    }
    const length=/^l_?([1-4]{2}|[A-D]{2})$/.exec(key);
    if(length){
      const pair=parsePair(length[1],4);
      if(!pair)return;
      const digits=String(pair[0]+1)+(pair[1]+1);
      return make('scalar','Scalar',{expressions:['@0.a_'+digits]},'l'+digits);
    }
    const faceCenterMatch=/^G_?([1-4]|[A-D])$/.exec(key);
    if(faceCenterMatch){
      const idx=parseSingle(faceCenterMatch[1],4);
      if(idx!==undefined)return make('point','FaceCenter',{scalars:[String(idx+1)]});
    }
    const altitudeMatch=/^h_?([1-4]|[A-D])$/.exec(key);
    if(altitudeMatch){
      const idx=parseSingle(altitudeMatch[1],4);
      if(idx!==undefined)return make('line','Altitude',{scalars:[String(idx+1)]});
    }
    if(key==='V'||key==='V_or'||key==='Vor')return make('scalar','Scalar',{expressions:['@0.'+(key==='Vor'?'V_or':key)]});
    if(key==='k'||key==='k_op')return make('scalar','Scalar',{expressions:['@0.k_op']});
    const areaMatch=/^S_?([1-4]|[A-D]|[1-4]{3}|[A-D]{3})$/.exec(key);
    if(areaMatch){
      const idx=parseTetraFaceIndex(areaMatch[1]);
      if(idx!==undefined)return make('scalar','Scalar',{expressions:['@0.S_'+(idx+1)]});
    }
    const dihedralMatch=/^(theta|c)_?([1-4]{2}|[A-D]{2})$/.exec(key);
    if(dihedralMatch){
      const pair=parsePair(dihedralMatch[2],4);
      if(pair)return make('scalar','Scalar',{expressions:['@0.'+dihedralMatch[1]+'_'+(pair[0]+1)+(pair[1]+1)]});
    }
    const faceAngleMatch=/^(alpha|c)_?([1-4]{3}|[A-D]{3})$/.exec(key);
    if(faceAngleMatch){
      const triple=parseTriple(faceAngleMatch[2],4);
      if(triple)return make('scalar','Scalar',{expressions:['@0.'+faceAngleMatch[1]+'_'+(triple[0]+1)+(triple[1]+1)+(triple[2]+1)]});
    }
    return;
  }
  // Triangle namespace
  if(/^(?:[ABC]|A_?[1-3])$/.test(key)){
    const index=key.length===1?'ABC'.indexOf(key):Number(key.at(-1))-1;
    return make('point','TrianglePointFrame',{scalars:[0,1,2].map(i=>i===index?'1':'0')});
  }
  if(key==='alpha'||key==='beta'||key==='gamma'){
    const index=key==='alpha'?1:key==='beta'?2:3;
    return make('scalar','TriangleAngle',{scalars:[String(index)]});
  }
  const triAngleMatch=/^(alpha|c)_?([1-3]|[A-C]|[1-3]{3}|[A-C]{3})$/.exec(key);
  if(triAngleMatch){
    const raw=triAngleMatch[2];
    const single=parseSingle(raw,3);
    const triple=single===undefined?parseTriple(raw,3):undefined;
    const vertex=single??triple?.[1];
    if(vertex!==undefined){
      return make('scalar',triAngleMatch[1]==='c'?'TriangleAngleCosine':'TriangleAngle',{scalars:[String(vertex+1)]});
    }
  }
  if(key==='Area'||key==='S')return make('scalar','TriangleAreaFrame');
  if(key==='f'||key==='Plane'||key==='plane')return make('plane','TrianglePlane');
  if(oriented.includes(key))return make(key.endsWith('Vector')?'vector':'point',key);
  const named=namedFeatures.find(f=>f.command===key||f.command.replace(/(?:Line|Axis)$/,'')===key);
  if(named)return make(named.kind,'Triangle'+named.command+'Frame');
  const center=centerIndex(key);
  if(etc.has(center))return make('point','TriangleCenterFrame',{scalars:[String(center)]});
  const cubic=Number(/^K_?(\d+)$/.exec(key)?.[1]);
  if(gibert.has(cubic))return make('curve','TriangleCubicFrame',{scalars:[String(cubic)]});
}

const pathOf=(d:Definition)=>d.tool.name==='PolygonEdge'?d.name:partKey(d)??d.name;
// A nested member is a regular construction whose input is the projected
// prefix. Every step is checked against the preceding output, including
// face-only shortcuts, which never become members of arbitrary planes.
export function memberDefinition(host:Host,rawKey:string):Definition|undefined{
  const parts=rawKey.split('.');
  if(parts.length>6||parts.some(s=>!s))return;
  const key=parts.shift()!;
  let recipe:Definition|undefined;
  if(host.kind==='tetrahedron'&&parts.length){
    if(oriented.includes(parts[0])&&reservedPartKey(host.kind,key)?.startsWith('f'))recipe=directMember(host,key+'.triangle');
    else{
      recipe=directMember(host,key+'.'+parts[0]);
      if(recipe)parts.shift();
    }
  }
  recipe??=directMember(host,key);
  for(const part of parts){
    if(!recipe)return;
    // The legacy f shorthand identifies a standalone triangle's face.
    // Use .plane for the carrier of an already projected face triangle.
    if(recipe.tool.name==='FaceTriangle'&&part==='f')return;
    const previous=pathOf(recipe),child=directMember(recipe,part);
    if(!child)return;
    const name=previous+'.'+pathOf(child);
    recipe={...child,id:host.id+'.'+name,name,inputs:[host.id],
      parameters:{...child.parameters,inputMembers:[previous]}};
  }
  return recipe;
}

// Real names win. Only a native part may satisfy another spelling of its
// structural path. In particular a previously extracted copy is never a fallback.
export function resolveMember(owner:string,rawKey:string,definitions:readonly Definition[],
  byName:ReadonlyMap<string,Definition>=new Map(definitions.map(d=>[d.name,d])),frameId?:string):{actual?:Definition;member?:Definition}{
  const key=normalizeMemberKey(rawKey);
  const named=byName.get(owner+'.'+rawKey)??byName.get(owner+'.'+key);
  if(named)return {actual:named};
  const host=byName.get(owner);
  if(!host)return {};
  const member=memberDefinition(host,key);
  // An older host without source inputs can still own named or unnamed
  // children. A copy never occupies one of those structural slots.
  const role=member?partKey(member):host.kind==='pentahedron'?reservedPartKey(host.kind,key):undefined;
  const actual=role&&definitions.find(d=>d.inputs[0]===host.id&&nativePartKey(d)===role);
  if(actual)return {actual};
  if(!member)return {};
  if(frameId&&member.kind==='matrix'&&definitions.some(d=>d.id===frameId&&d.kind==='tetrahedron')){
    const inputMembers=member.parameters.inputMembers;
    return {member:{...member,inputs:[frameId,host.id],tool:{...member.tool,name:'Bary'+member.tool.name},
      parameters:inputMembers?{...member.parameters,inputMembers:[null,...inputMembers]}:member.parameters}};
  }
  // Bind a tool slot to the shared object's stable ID. A bare assignment
  // still needs the requested host's recipe, not a clone of a free vertex.
  // A coordinate Frame has no structural children. In particular a
  // separately drawn tetrahedron must not take over its projected edges.
  const address=role&&host.tool.name!=='Frame'?role:
    /^f[1-4]\.(?:triangle|polygon)$/.test(member.name)?member.name:undefined;
  const shared=address&&sharedPart(host,address,definitions);
  if(!shared||shared.kind!==member.kind)return {member};
  // A constructor can share an existing structural slot. A later solid
  // cannot replace a deleted slot of an earlier one (including Detach).
  if(role&&definitions.indexOf(shared)>definitions.indexOf(host))return {member};
  return {actual:shared,member};
}

// Use distinct temporary identifiers even for two members of the same
// host. The existing parser can then bind ordinary and linear expressions
// without interpreting an x or y in a host name as a free variable.
export function bindMembers(source:string,definitions:readonly Definition[],frameId?:string){
  const byName=new Map(definitions.map(d=>[d.name,d]));
  const frame=frameId&&definitions.find(d=>d.id===frameId&&d.kind==='tetrahedron');
  const ordered=new Map<string,{host:string;member:string}>();
  const byToken=new Map<string,Definition>(),slots=new Map<string,{host:string;member:string|null}>();
  function bind(token:string,owner:string,rawKey:string):string{
    const known=byToken.get(token);
    if(known)return known.name;
    const {actual,member}=resolveMember(owner,rawKey,definitions,byName);
    // Nested coordinate conversions need two independent DAG edges.
    // Bind the typed carrier, then use the linear parser's chart syntax.
    if(!actual&&member?.kind==='matrix'&&frame){
      const dot=rawKey.lastIndexOf('.');
      const carrier=dot<0?owner:bind(token.slice(0,token.lastIndexOf('.')),owner,rawKey.slice(0,dot));
      return (member.tool.name==='Plucker'?'BaryPlucker':'BaryMatrix')+'('+frame.name+','+carrier+')';
    }
    const item=actual??member;
    if(!item)return token;
    let name='P3dSlot'+byToken.size;
    while(byName.has(name)||source.includes(name))name+='_';
    const id=crypto.randomUUID();
    byToken.set(token,{...item,id,name});
    const path=member&&pathOf(member);
    if(actual&&member?.tool.name==='FaceTriangle')ordered.set(id,{host:member.inputs[0],member:member.name});
    slots.set(id,{host:actual?.id??item.inputs[0],member:actual?null:path??null});
    return name;
  }
  const rewritten=source.replace(/([\p{L}_][\p{L}\p{N}_]*'*)\.([\p{L}_][\p{L}\p{N}_]*'*(?:\.[\p{L}_][\p{L}\p{N}_]*'*)*)/gu,
    (token,owner,rawKey,offset)=>/^\s*(?:\(|=)/.test(source.slice(offset+token.length))?token:bind(token,owner,rawKey));
  if(!slots.size&&rewritten===source)return;
  function restore(d:Definition):Definition{
    if(!d.inputs.some(id=>slots.has(id)))return d;
    const orderSensitive=oriented.includes(d.tool.name)||/^Triangle(?:Point|Coordinates|Side|Line)Frame$/.test(d.tool.name);
    const slot=(id:string)=>orderSensitive&&ordered.has(id)?ordered.get(id):slots.get(id);
    const inputMembers=d.inputs.map((id,i)=>slot(id)?.member??d.parameters.inputMembers?.[i]??null);
    return {...d,inputs:d.inputs.map(id=>slot(id)?.host??id),
      parameters:inputMembers.some(Boolean)?{...d.parameters,inputMembers}:d.parameters};
  }
  return {rewritten,definitions:[...definitions,...byToken.values()],restore};
}
