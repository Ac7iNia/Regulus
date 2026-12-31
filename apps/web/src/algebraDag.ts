import type {FormulaRow} from './algebraDocument.ts';

type Rows=readonly FormulaRow[];

// A reference row carries a copy of its source for recovery. Only the live
// reference is an edge. Geometry and other sheets have separate ID spaces.
export function formulaDependencies(row:FormulaRow):string[]{
  if(row.heading||row.layout==='prose'||row.link)return [];
  if(row.referenceId)return [row.referenceId];
  return Object.entries(row.bindings??{}).filter(([key])=>!key.startsWith('__')).map(([,id])=>id);
}

// Iterative depth-first traversal keeps already ordered worksheets in their
// original order and permits long chains even when displayed in reverse.
export function orderedFormulaRows(rows:Rows):FormulaRow[]{
  const index=new Map<string,FormulaRow>(),ordered:FormulaRow[]=[];
  for(const row of rows){
    if(row.heading||row.layout==='prose')continue;
    if(index.has(row.id))throw new Error('工作表行标识重复');
    index.set(row.id,row);
  }
  const active=new Set<string>(),done=new Set<string>();
  const stack:{row:FormulaRow;inputs:string[];next:number}[]=[];
  function visit(row:FormulaRow){
    if(active.has(row.id))throw new Error('工作表引用成环, 结果未定义');
    if(done.has(row.id))return;
    active.add(row.id);
    stack.push({row,inputs:formulaDependencies(row),next:0});
  }
  for(const row of index.values()){
    visit(row);
    while(stack.length){
      const top=stack[stack.length-1];
      if(top.next<top.inputs.length){
        const source=index.get(top.inputs[top.next++]);
        if(source)visit(source); // Missing IDs remain broken, never rebound by spelling.
      }else{
        active.delete(top.row.id);
        done.add(top.row.id);
        ordered.push(top.row);
        stack.pop();
      }
    }
  }
  return ordered;
}

export function formulaAncestors(rows:Rows,roots:readonly string[]){
  const ordered=orderedFormulaRows(rows),needed=new Set(roots);
  for(let i=ordered.length-1;i>=0;i--){
    if(needed.has(ordered[i].id))for(const id of formulaDependencies(ordered[i]))needed.add(id);
  }
  return ordered.filter(row=>needed.has(row.id));
}

export function dependentRows(rows:Rows,sources:readonly string[]){
  const affected=new Set(sources);
  for(const row of orderedFormulaRows(rows)){
    if(formulaDependencies(row).some(id=>affected.has(id)))affected.add(row.id);
  }
  return affected;
}
