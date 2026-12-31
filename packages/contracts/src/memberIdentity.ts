import type {ConstructionDefinition as Definition,ObjectKind} from './construction';

const tetraEdges=['a12','a13','a14','a23','a24','a34'];
const triangleEdges=['a23','a13','a12'];
// Check structural paths without loading the basic catalog in the decoder.
// ConstructionRegistry.validate resolves catalog indices and tool signatures.
export function validMemberPath(kind:ObjectKind,key:string):boolean{
  const [head,...tail]=key.split('.');
  if(!head||tail.length>=6||tail.some(part=>!part))return false;
  const rest=tail.join('.');
  if(kind==='sphere')return /^(?:O|r|eq)$/.test(key);
  if(kind==='circle')return /^plane(?:\.n)?$/.test(key);
  if(kind==='quadric')return key==='matrix';
  if(kind==='plane')return key==='n';
  if(kind==='line'||kind==='segment')return /^(?:dir|plucker)$/.test(key);
  if(kind==='lineFamily')return /^axis(?:\.(?:dir|plucker))?$/.test(key);
  if(!['triangle','tetrahedron','polygon','pentahedron'].includes(kind))return false;
  if(!tail.length)return true;
  const role=reservedPartKey(kind,head);
  if(role?.startsWith('a')||role?.startsWith('e'))
    return kind==='tetrahedron'&&rest==='mid'||validMemberPath('segment',rest);
  if(kind==='tetrahedron'){
    if(head==='Circumsphere'||head==='Insphere')return validMemberPath('sphere',rest);
    if(/^h_?[A-D1-4]$/.test(head))return validMemberPath('line',rest);
    if(!role?.startsWith('f'))return false;
    const [face,...suffix]=tail;
    if(face==='triangle'||face==='polygon')
      return !suffix.length||!(face==='triangle'&&suffix[0]==='f')&&validMemberPath(face,suffix.join('.'));
    return !suffix.length;
  }
  if(kind==='pentahedron')return !!role?.startsWith('f')&&rest==='n';
  if(['f','Plane','plane'].includes(head))return rest==='n';
  return kind==='triangle'&&(validMemberPath('line',rest)||validMemberPath('circle',rest));
}
// A polygon's last edge has endpoints n and 1. Prefer consecutive marks
// before interpreting a possible closing pair when the size is unknown.
function polygonSlot(key:string,count?:number){
  const single=/^([vAe])_?([1-9]\d{0,14})$/.exec(key);
  if(single)return count!==undefined&&Number(single[2])>count?undefined:(single[1]==='e'?'e':'v')+single[2];
  const digits=/^a_?([1-9]\d{1,29})$/.exec(key)?.[1];
  if(!digits)return;
  let closing:string|undefined;
  for(let i=1;i<digits.length;i++){
    if(digits[i]==='0')continue;
    const a=Number(digits.slice(0,i)),b=Number(digits.slice(i));
    const low=Math.min(a,b),high=Math.max(a,b);
    if(!Number.isSafeInteger(high)||count!==undefined&&high>count)continue;
    if(high-low===1)return 'e'+low;
    if(low===1&&high>=3&&(count===undefined||count===high))closing='e'+high;
  }
  return closing;
}
/** Reserved spellings of structural slots, including historical ordinal edges. */
export function reservedPartKey(kind:ObjectKind,key:string,count?:number):string|undefined{
  if(kind==='polygon')return polygonSlot(key,count);
  if(kind==='pentahedron')return /^(?:[ev](?:[1-9]|10)|f[1-5])$/.test(key)?key:undefined;
  if(kind!=='triangle'&&kind!=='tetrahedron')return;
  const tri=kind==='triangle',edges=tri?triangleEdges:tetraEdges;
  if(/^e[1-6]$/.test(key))return edges[Number(key[1])-1];
  if(tri&&/^[abc]$/.test(key))return triangleEdges['abc'.indexOf(key)];
  const digits=(s:string)=>s.replace(/[A-D]/g,c=>String('ABCD'.indexOf(c)+1));
  if(!tri&&/^f_?(?:[1-4]|[A-D]|[1-4]{3}|[A-D]{3})$/.test(key)){
    const indices=digits(key.replace(/^f_?/,''));
    if(indices.length===1)return 'f'+indices;
    if(new Set(indices).size===3)return 'f'+('1234'.split('').find(n=>!indices.includes(n)));
  }
  if(/^(?:a_?(?:[1-4]{2}|[A-D]{2})|[A-D]{2})$/.test(key)){
    const canonical='a'+digits(key.slice(-2)).split('').sort().join('');
    if(edges.includes(canonical))return canonical;
  }
}
export function oldOrdinal(d:Definition,key:string){
  if(!key.startsWith('a'))return;
  const order=d.tool.name==='TriangleEdge'?triangleEdges:tetraEdges;
  return 'e'+(order.indexOf(key)+1);
}

/** Structural address, independent of the current names, winding, storage order and IDs. */
export function partKey(d:Definition):string|undefined {
  if(d.tool.package!=='projective3d.basic'||d.inputs.length!==1||d.internal||d.parameters.inputMembers?.[0])return;
  const idx=d.parameters.indices;
  if(!idx)return;
  const [a,b,c]=idx;
  switch(d.tool.name){
    case 'PolygonVertex':
      if(d.kind==='point'&&idx.length===1&&Number.isSafeInteger(a)&&a>=0)return 'v'+(a+1);
      return;
    case 'PolygonEdge':
      if(d.kind==='segment'&&Number.isSafeInteger(a)&&a>=0&&
        (idx.length===1||idx.length===2&&(b===a+1||b===0&&a>=2)))return 'e'+(a+1);
      return;
    case 'TriangleEdge':
    case 'TetrahedronEdge': {
      const max=d.tool.name==='TriangleEdge'?2:3;
      if(d.kind!=='segment'||idx.length!==2||a===b||!idx.every(i=>Number.isInteger(i)&&i>=0&&i<=max))return;
      return 'a'+(Math.min(a,b)+1)+(Math.max(a,b)+1);
    }
    case 'TetrahedronFace':
      if(d.kind==='plane'&&idx.length===3&&idx.every(i=>Number.isInteger(i)&&i>=0&&i<4)&&new Set(idx).size===3)
        return 'f'+(7-a-b-c);
      return;
    case 'PentahedronVertex':
    case 'PentahedronEdge':
    case 'PentahedronFace': {
      const [kind,key,count]=d.tool.name==='PentahedronVertex'?['point','v',10] as const:
        d.tool.name==='PentahedronEdge'?['segment','e',10] as const:['plane','f',5] as const;
      if(d.kind===kind&&idx.length===1&&Number.isInteger(a)&&a>=0&&a<count)return key+(a+1);
    }
  }
}

/** A separately materialized projection has the same recipe, but is not a built-in child. */
export function nativePartKey(d:Definition):string|undefined {
  return d.partMode==='copy'?undefined:partKey(d);
}
