// Column-major free names, row-major shared coefficients. No functions or
// mutable lookup tables enter worksheet data, including after cloning.
export type Directions={j:number;s:string}[][];
type Affine={particular:string[][];directions:Directions};
export type SolutionChart={
  condition:string;free:string[];rows:number;columns:number;
  vector?:string[];vectors?:string[][];affine?:Affine;
};

function coordinate({particular,directions}:Affine,names:string[],row:number,col:number){
  const value=particular[row][col],parts=value==='0'?[]:[value];
  const offset=names.length/particular[0].length*col;
  for(const {j,s} of directions[row]){
    const variable=names[offset+j];
    parts.push(s==='1'?variable:s==='-1'?'-'+variable:'('+s+')*'+variable);
  }
  return parts.join('+').replaceAll('+-','-')||'0';
}

// Worksheet coordinates use one-based indexing, including RHS columns.
export function solutionEntry(chart:SolutionChart,row:number,column:number):string{
  if(!Number.isInteger(row)||!Number.isInteger(column)||row<1||row>chart.rows||column<1||column>chart.columns)
    throw new Error('解向量的行列下标超出范围');
  if(chart.affine)return coordinate(chart.affine,chart.free,row-1,column-1);
  return chart.vectors?chart.vectors[column-1][row-1]:chart.vector![row-1];
}

export function explicitChart(condition:string,vectors:string[][],free:string[]):SolutionChart{
  const vector=vectors.length===1?vectors[0]:vectors.map(v=>'('+v.join(', ')+')');
  return {condition,rows:vectors[0].length,columns:vectors.length,vector,free,...(vectors.length>1?{vectors}:{})};
}

export function affineChart(condition:string,particular:string[][],directions:Directions,free:string[],limit:number){
  const affine={particular,directions},rows=particular.length,columns=particular[0].length;
  const compact:SolutionChart={condition,free,rows,columns,affine};
  // Every variable name occurs exactly as often as its direction has
  // nonzero entries. Skip expansion altogether if this alone is too long.
  const counts=Array<number>(free.length/columns).fill(0);
  for(const row of directions)for(const {j} of row)counts[j]++;
  let lower=0;
  for(let i=0;i<free.length;i++)lower+=counts[i%counts.length]*free[i].length;
  if(lower>limit)return compact;
  const vectors:string[][]=[];
  for(let col=0;col<columns;col++){
    const vector:string[]=[];
    for(let row=0;row<rows;row++){
      const s=coordinate(affine,free,row,col);
      if((limit-=s.length+2)<0)return compact;
      vector.push(s);
    }
    vectors.push(vector);
  }
  return explicitChart(condition,vectors,free);
}

// Keep the compact classification usable even if a case has many charts.
// The worksheet can request an arbitrary coordinate of every retained chart.
export function solutionSummary(result:string,charts:SolutionChart[],unknowns:string[]=[]){
  let left=768;
  const prefix=unknowns.length?'('+unknowns.join(',')+')=':'';
  const parts:string[]=[];
  for(const {condition,vector} of charts){
    if(!vector)return result;
    left-=condition.length+prefix.length;
    for(const value of vector)if((left-=value.length+2)<0)return result;
    parts.push((condition?condition+' 时 ':'')+prefix+'('+vector.join(', ')+')');
  }
  return result+' '+parts.join(' 或 ');
}
