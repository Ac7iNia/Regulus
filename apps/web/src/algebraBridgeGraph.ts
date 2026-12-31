import type {ConstructionDefinition} from '@projective3d/contracts';
import type {AlgebraBook,AlgebraSheet} from './algebraSheets.ts';
import {drawingKeys,type FormulaRow} from './algebraDocument.ts';
import {formulaDependencies} from './algebraDag.ts';

const g=(id:string)=>'g/'+id;
const a=(id:string)=>'a/'+id;
type Candidate={sheet:AlgebraSheet;rows:readonly FormulaRow[]}|{sheets:ReadonlyMap<AlgebraSheet,readonly FormulaRow[]>};

function geometry(row:FormulaRow,edges:Set<string>){
  for(const [key,id] of Object.entries(row.bindings??{}))if(drawingKeys.includes(key))edges.add(g(id));
  for(const recipe of Object.values(row.fixed??{}))if(recipe.mode==='private'){
    for(const nested of recipe.rows)geometry(nested,edges);
  }
}

// Prefix IDs even in imported projects. A worksheet row and a drawing object
// can legally share an ID. The only cross-domain edges are explicit bindings.
function dependencies(book:AlgebraBook,definitions:readonly ConstructionDefinition[],candidate?:Candidate){
  const edges=new Map<string,Set<string>>();
  for(const d of definitions){
    const inputs=new Set(d.inputs.map(g));
    if(d.worksheet)inputs.add(a(d.worksheet.row));
    edges.set(g(d.id),inputs);
  }
  const restored=candidate&&'sheets' in candidate?candidate.sheets:undefined;
  const rowsSeen=new Set<string>();
  const paired=definitions.some(d=>d.worksheet);
  for(const sheet of restored?.keys()??book.sheets){
    const rows=candidate&&'sheet' in candidate&&sheet===candidate.sheet?candidate.rows:restored?.get(sheet)??sheet.snapshot().rows;
    for(const row of rows){
      if(paired&&rowsSeen.has(row.id))throw new Error('工作表行标识重复, 无法定位投射来源');
      rowsSeen.add(row.id);
      if(row.heading||row.layout==='prose')continue;
      const inputs=new Set(formulaDependencies(row).map(a));
      if(row.link)inputs.add(a(row.link.id));
      if(!row.referenceId)geometry(row,inputs);
      edges.set(a(row.id),inputs);
    }
  }
  return edges;
}

export function validateBridge(book:AlgebraBook,definitions:readonly ConstructionDefinition[],candidate?:Candidate){
  if(!definitions.some(d=>d.worksheet))return;
  const edges=dependencies(book,definitions,candidate);
  const remaining=new Map<string,number>(),dependents=new Map<string,string[]>();
  const queue:string[]=[];
  for(const [key,inputs] of edges){
    let count=0;
    for(const id of inputs){
      if(!edges.has(id))continue; // Stale or deleted sources are not substitutions.
      const users=dependents.get(id)??[];
      users.push(key);
      dependents.set(id,users);
      count++;
    }
    if(count)remaining.set(key,count);else queue.push(key);
  }
  for(const key of queue)for(const child of dependents.get(key)??[]){
    const count=remaining.get(child)!-1;
    if(!count)queue.push(child);
    remaining.set(child,count);
  }
  if(queue.length!==edges.size)throw new Error('几何与工作表之间的引用会成环');
}

export function confirmBridgeDeletion(book:AlgebraBook,definitions:readonly ConstructionDefinition[],
  ids:readonly string[],source?:AlgebraSheet,local=false){
  if(typeof window==='undefined'||!ids.length)return true;
  const users=new Map<string,string[]>();
  for(const [key,inputs] of dependencies(book,definitions)){
    for(const input of inputs){
      const list=users.get(input)??[];
      list.push(key);
      users.set(input,list);
    }
  }
  const impacted=new Set(ids.map(source?a:g));
  for(const id of impacted)for(const user of users.get(id)??[])impacted.add(user);
  const names:string[]=[];
  if(source)for(const d of definitions)if(!d.internal&&impacted.has(g(d.id)))names.push(d.name);
  for(const sheet of book.sheets)if(sheet!==source||local){
    sheet.snapshot().rows.forEach((row,i)=>{
      if(impacted.has(a(row.id))&&(sheet!==source||!ids.includes(row.id)))names.push(sheet.name+' 第 '+(i+1)+' 行');
    });
  }
  if(!names.length)return true;
  return window.confirm('删除后以下引用将失效, 是否继续?\n'+names.slice(0,8).join(', ')+
    (names.length>8?' 等 '+names.length+' 项':''));
}
