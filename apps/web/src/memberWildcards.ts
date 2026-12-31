import type {ConstructionDefinition as Definition} from '@projective3d/contracts';
import {automaticName,memberDefinition,memberKeys,normalizeMemberKey} from '@projective3d/basic';

export const tetrahedronIterableKeys=['edges','faces','edges.mid',
  ...memberKeys('segment').map(key=>'edges.'+key),
  ...memberKeys('tetrahedron').filter(key=>key.startsWith('f1.')).map(key=>'faces'+key.slice(2))];

// Only consume a family at the end of a member argument. A following
// operand (including .5 or a parenthesis) still means multiplication. Skip
// text literals and leave qualified calls such as basic.Line(...) intact.
const token=/"(?:[^"\\]|\\.)*"|(?<![\p{L}\p{N}_'.])([\p{L}_][\p{L}\p{N}_]*'*)\.([\p{L}]+_?\*|edges|faces)((?:\.[\p{L}_][\p{L}\p{N}_]*'*)*)(?=\s*(?:[,)]|$))/gu;
type Slot={start:number;end:number;host:Definition;keys:string[]};

function keysFor(host:Definition,raw:string,tail:string){
  const tetra=host.kind==='tetrahedron';
  if(!tetra&&!['triangle','polygon','pentahedron'].includes(host.kind))throw new Error('成员通配需要组合几何对象');
  const iterable=raw==='edges'||raw==='faces';
  if(iterable&&!tetra)throw new Error(raw+' 需要四面体宿主');
  const prefix=iterable?(raw==='edges'?'a':'f'):normalizeMemberKey(raw.replace(/_?\*$/,''));
  if(host.kind==='polygon'&&!['Polygon','FacePolygon'].includes(host.tool.name)&&!host.parameters.indices?.length)
    throw new Error('此多边形的顶点数尚未确定, 请直接指定成员序号');
  // The triangle catalogue also includes example ETC and Gibert numbers.
  // Only vertex and side indices describe complete ordered families there.
  if(host.kind==='triangle'&&!['a','A','c','e'].includes(prefix))throw new Error('无效三角形成员通配 '+raw);
  const keys=prefix==='e'&&(tetra||host.kind==='triangle')?Array.from({length:tetra?6:3},(_,i)=>'e'+(i+1)):
    memberKeys(host.kind,host).filter(k=>k.startsWith(prefix)&&/^\d+$/.test(k.slice(prefix.length)));
  if(!keys.length)throw new Error('没有可展开的成员 '+host.name+'.'+raw);
  const paths=keys.map(key=>key+tail);
  for(const key of paths)if(!memberDefinition(host,key))throw new Error('无效成员 '+host.name+'.'+key);
  return paths;
}

// Expand against the original hosts. Only the ordinary parser
// may bind IDs and member paths. Its staged results reserve generated names
// for subsequent rows, without changing the document or its undo history.
export function expandMemberWildcards(source:string,definitions:readonly Definition[],frameId:string|undefined,
  parse:(text:string,existing:readonly Definition[])=>{definitions:Definition[]}|{imports:unknown}){
  // A wrapper around a single call, never a modifier on an argument.
  const pairs=/^AllPairs\s*\(\s*((?:[A-Za-z_]\w*\.)?[A-Za-z_]\w*\s*\(.*\))\s*\)$/i.exec(source);
  if(pairs)source=pairs[1];
  const slots:Slot[]=[];
  for(const match of source.matchAll(token)){
    const [text,name,raw,tail]=match;
    if(!name)continue;
    if(!raw.endsWith('*')&&definitions.some(d=>!d.internal&&d.name===text))continue;
    const host=definitions.find(d=>!d.internal&&d.name===name);
    if(!host)throw new Error('找不到成员宿主 '+name);
    const keys=keysFor(host,raw,tail);
    if(!pairs&&slots.length&&slots[0].keys.length!==keys.length)throw new Error('通配成员数量不匹配');
    slots.push({start:match.index,end:match.index+text.length,host,keys});
  }
  if(pairs&&slots.length!==2)throw new Error('AllPairs 需要两组批量成员');
  if(!slots.length)return;
  if(/^[^(),=]+\s*(?:=|≔)|^(?:Bind|Detach)\s*\(/i.test(source))
    throw new Error('批量成员只支持新建对象, 请省略单个赋值名称');
  const first=slots[0],bare=first.start===0&&first.end===source.length;
  const columns=pairs?slots[1].keys.length:1;
  const count=first.keys.length*columns;
  if(pairs&&count>256)throw new Error('AllPairs 一次最多展开 256 组');
  const existing=[...definitions];
  for(let i=0;i<count;i++){
    let text='',at=0;
    for(const slot of slots){
      const {start,end,host,keys}=slot;
      const index=pairs?(slot===first?Math.floor(i/columns):i%columns):i;
      text+=source.slice(at,start)+host.name+'.'+keys[index];
      at=end;
    }
    text+=source.slice(at);
    if(bare){
      const {kind}=memberDefinition(first.host,first.keys[i])!;
      text=automaticName(kind,existing,frameId)+'='+text;
    }
    const result=parse(text,existing);
    if(!('definitions' in result)||!result.definitions.length)throw new Error('成员通配需要作图命令');
    existing.push(...result.definitions);
  }
  return {definitions:existing.slice(definitions.length)};
}
