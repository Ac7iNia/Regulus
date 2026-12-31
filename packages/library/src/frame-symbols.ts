import {nativePartKey,type ConstructionDefinition as Definition,type ViewOptions} from '@projective3d/contracts';

type Notation=ViewOptions['frameNotation'];
const letters='ABCD';
// f1 ... f4 are opposite the matching vertex. The ordering within a face
// is also the local triangle frame, independent of a face object's visibility.
export const tetrahedronFaces=[[1,2,3],[0,3,2],[0,1,3],[0,2,1]] as const;
const digits=(s:string)=>s.replace(/[A-D]/g,c=>String(letters.indexOf(c)+1));
const alphabet=(s:string)=>s.replace(/[1-4]/g,c=>letters[Number(c)-1]);
const sub=(s:string)=>s.replace(/[1-4]/g,c=>'₁₂₃₄'[Number(c)-1]);

// Indices are positions in the ordered frame, never object names. Normalize
// both orders of an edge and both orientations about a face angle's middle vertex.
export function featureKey(name:string):string|undefined{
  if(name==='k_op')return name;
  if(name==='V'||name==='V_or')return name;
  if(/^[A-D]{2}$/.test(name)&&name[0]!==name[1])name='a_'+name;
  const m=/^(S|a|c|theta|alpha)_([1-4]+|[A-D]+)$/.exec(name);
  if(!m)return;
  const key=digits(m[2]),n=key.length;
  if(m[1]==='S'?n!==1:m[1]==='alpha'?n!==3:m[1]==='c'?n!==2&&n!==3:n!==2)return;
  return m[1]+'_'+(key[0]>key[n-1]?[...key].reverse().join(''):key);
}
export function featureName(key:string,notation?:Notation,display=false){
  if(key==='k_op')return key;
  if(key==='V'||key==='V_or')return key;
  const [kind,index]=key.split('_');
  if(notation!=='numbers'&&kind==='a')return alphabet(index);
  const prefix=display?(kind==='theta'?'θ':kind==='alpha'?'α':kind):kind;
  if(notation==='numbers'&&display)return prefix+sub(index);
  return prefix+'_'+(notation==='numbers'?index:alphabet(index));
}
export const vertexName=(i:number,notation?:Notation,display=false)=>
  notation==='numbers'?(display?'A'+sub(String(i+1)):'A_'+(i+1)):letters[i];

export function frameAliases(definitions:readonly Definition[],frame:Definition|undefined){
  const aliases=new Map<string,Definition>();
  if(frame?.kind!=='tetrahedron')return aliases;
  const byId=new Map(definitions.map(d=>[d.id,d]));
  if(frame.inputs.length===4&&frame.inputs.every(id=>byId.get(id)?.kind==='point')){
    frame.inputs.forEach((id,i)=>{
      aliases.set(vertexName(i),byId.get(id)!);
      aliases.set(vertexName(i,'numbers'),byId.get(id)!);
    });
  }
  for(const d of definitions){
    if(d.inputs[0]!==frame.id||d.tool.name!=='TetrahedronEdge'||!d.parameters.indices||!nativePartKey(d))continue;
    const [a,b]=d.parameters.indices;
    for(const [i,j] of [[a,b],[b,a]]){
      aliases.set(letters[i]+letters[j],d);
      aliases.set('a_'+(i+1)+(j+1),d);
    }
  }
  return aliases;
}

// Names already used elsewhere keep their meaning. A conflicting alias is
// omitted from display and the actual name remains available for input.
export function frameLabels(definitions:readonly Definition[],frame:Definition|undefined,notation?:Notation){
  const labels=new Map<string,string>();
  if(!frame)return labels;
  const names=new Map(definitions.map(d=>[d.name,d.id]));
  for(const [alias,d] of frameAliases(definitions,frame)){
    const key=featureKey(alias),i=frame.inputs.indexOf(d.id);
    const name=key?featureName(key,notation):vertexName(i,notation);
    const display=key?featureName(key,notation,true):vertexName(i,notation,true);
    if(d.preferName){
      // Keep the real name visible even in numeric notation. A vertex that
      // has returned to a standard spelling follows the frame convention.
      const standard=key?[featureName(key),featureName(key,'numbers'),featureName(key,'numbers',true)]:
        [vertexName(i),vertexName(i,'numbers'),vertexName(i,'numbers',true)];
      if(!standard.includes(d.name))continue;
    }
    if(alias===name&&[name,display].every(n=>!names.has(n)||names.get(n)===d.id))labels.set(d.id,display);
  }
  return labels;
}

// Personal tools and derived solids can take unrelated points as inputs.
function directVertices(owner:Definition){
  const {name,package:pkg}=owner.tool;
  if(owner.kind==='triangle'&&owner.inputs.length===3&&name==='Triangle')
    return pkg==='projective3d.basic'||pkg==='projective3d.triangle';
  return owner.kind==='tetrahedron'&&owner.inputs.length===4&&(
    name==='Tetrahedron'&&pkg==='projective3d.basic'||
    name==='Frame'&&(pkg==='projective3d.basic'||pkg==='projective3d.tetrahedron'));
}

export const tetraCenterSymbols:ReadonlyMap<string,string>=new Map([
  ['Centroid','G'],['Incenter','I'],['Circumcenter','O'],['MongePoint','M'],['Symmedian',"G'"],['IsogonalCircumcenter',"O'"]
]);

export function indexedSpelling(name:string){
  return name.replace(/[₀-₉]+/g,s=>'_'+[...s].map(c=>'₀₁₂₃₄₅₆₇₈₉'.indexOf(c)).join(''));
}

function centerLabel(d:Definition,owner?:Definition){
  if(!d.name||d.kind!=='point'||d.internal||d.preferName||d.inputs.length!==1||d.parameters.inputMembers?.[0]||
    owner?.kind!=='tetrahedron'||owner.internal||
    !['projective3d.basic','projective3d.tetrahedron'].includes(d.tool.package))return;
  const symbol=tetraCenterSymbols.get(d.tool.name);
  const index=symbol&&/^[\p{L}]+_?(\d+)$/u.exec(indexedSpelling(owner.name))?.[1];
  if(symbol&&index)return symbol.replace(/'*$/,primes=>'_'+index+primes);
}

// Display-only spellings never enter command lookup, formulas or persisted names.
export function canvasLabels(definitions:readonly Definition[],frameNames:ReadonlyMap<string,string>,frame?:Definition,shortCenters=false){
  const labels=new Map(frameNames);
  const byId=new Map(definitions.map(d=>[d.id,d]));
  const occupied=new Map(definitions.map(d=>[d.name,d.id]));
  for(const [id,name] of frameNames)occupied.set(name,id);
  const candidates=new Map<string,string|null>();
  function suggest(text:string,id:string){
    if(occupied.has(text)&&occupied.get(text)!==id)return;
    candidates.set(text,candidates.has(text)?null:id);
  }
  for(const d of definitions){
    if(shortCenters&&d.kind==='point'&&!frameNames.has(d.id)){
      const text=centerLabel(d,byId.get(d.inputs[0]));
      if(text)suggest(text,d.id);
      continue;
    }
    const slot=nativePartKey(d);
    if(!slot||d.partMode==='named'||d.preferName)continue;
    const owner=byId.get(d.inputs[0]);
    if(!owner)continue;
    if(!d.partMode&&!d.name.endsWith('.'+slot)&&!(/\.e[1-6]$/.test(d.name)&&slot[0]==='a'))continue;
    let text=slot;
    if(slot[0]==='a'){
      if(owner.id===frame?.id&&frameNames.get(d.id)===featureName('a_'+slot.slice(1),'numbers',true))continue;
      if(directVertices(owner)){
        const vertex=(i:string)=>{
          const p=byId.get(owner.inputs[Number(i)-1]);
          return p?.kind==='point'&&!p.internal?(frameNames.get(p.id)??p.name):undefined;
        };
        const a=vertex(slot[1]),b=vertex(slot[2]);
        if(a&&b){
          text=a+b;
          // If XB collides, keep the full address rather than a stale AB.
          if(frameNames.get(d.id)!==text)labels.delete(d.id);
        }
      }
    }
    suggest(text,d.id);
  }
  if(shortCenters)for(const [name,id] of occupied){
    const indexed=indexedSpelling(name);
    if(indexed!==name&&candidates.get(indexed)!==id)candidates.delete(indexed);
  }
  for(const [text,id] of candidates)if(id!==null)labels.set(id,text);
  return labels;
}
