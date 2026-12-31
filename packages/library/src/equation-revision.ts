import type {Equation} from '@projective3d/contracts';

type Terms=Equation['terms'];
type Revision={coefficients:string[];powers:number[]};
const seen=new WeakMap<Terms,Revision>();

// The wire and document layers may materialize a local, editable copy.
// An array identity is not evidence that its ordered entries are unchanged.
// Keep only strings and four exponents per row, with no caller-owned arrays.
export function matchesRows(rows:Terms,{coefficients,powers}:Revision){
  if(rows.length!==coefficients.length)return false;
  for(let i=0;i<rows.length;i++){
    const row=rows[i],p=row.powers,k=i*4;
    if((p.length!==4&&p.length!==3)||coefficients[i]!==row.coefficient||
      p[0]!==powers[k]||p[1]!==powers[k+1]||p[2]!==powers[k+2]||p[3]!==powers[k+3])return false;
  }
  return true;
}

export function rowRevision(rows:Terms){
  const previous=seen.get(rows);
  if(previous&&matchesRows(rows,previous))return previous;
  const coefficients:string[]=[],powers:number[]=[];
  for(const row of rows){
    coefficients.push(row.coefficient);
    powers.push(row.powers[0],row.powers[1],row.powers[2],row.powers[3]);
  }
  const current={coefficients,powers};
  seen.set(rows,current);
  return current;
}

// Serialize only ordered scalar values. Array.toJSON is not part of a
// frame, and a custom serializer must not hide an edited coordinate.
export const frameRevision=(frame:Equation['frame'])=>frame?
  JSON.stringify(Array.from(frame,row=>Array.from(row,x=>typeof x==='string'?x:[x[0],x[1]]))):'';

const revisions=new WeakMap<Equation,{degree:number;frame:string;affine:boolean;rows:Revision}>();
export function equationRevision(e:Equation,affine?:Terms){
  const rows=rowRevision(affine??e.terms);
  const previous=revisions.get(e),frame=frameRevision(e.frame);
  if(previous&&previous.degree===e.degree&&previous.frame===frame&&previous.affine===!!affine&&
    previous.rows===rows)return previous;
  const current={degree:e.degree,frame,affine:!!affine,rows};
  revisions.set(e,current);
  return current;
}

// Use a single revision for all algebraic probes of an input. An
// undefined result is a valid cached miss. Recheck exposed equations
// as well, without traversing display buffers or forcing a lazy lift.
export function equationMemo<T>(compute:(e:Equation)=>T,outputs?:(value:T)=>Equation[]){
  type Key=ReturnType<typeof equationRevision>;
  const cache=new WeakMap<Key,{value:T;checked?:Key[]}>();
  function find(key:Key,e:Equation){
    const item=cache.get(key);
    if(item?.checked&&outputs){
      const rows=outputs(item.value),known=item.checked;
      if(rows.length!==known.length||rows.some((x,i)=>(x===e?key:equationRevision(x))!==known[i]))return;
    }
    return item;
  }
  function read(e:Equation,affine?:Terms){
    const key=equationRevision(e,affine),hit=find(key,e);
    if(hit)return hit.value;
    const value=compute(e);
    cache.set(key,{value,checked:outputs?.(value).map(x=>x===e?key:equationRevision(x))});
    return value;
  }
  read.peek=(e:Equation,affine?:Terms)=>revisions.has(e)?find(equationRevision(e,affine),e)?.value:undefined;
  return read;
}

// Also verify the output. A caller may have edited the previously
// returned world equation independently of its input.
export function worldConversions(){
  type Key=ReturnType<typeof equationRevision>;
  const values=new WeakMap<Key,{result:Equation;revision:Key}>();
  return (e:Equation,affine:Terms|undefined,convert:()=>Equation)=>{
    const key=equationRevision(e,affine),known=values.get(key);
    if(known&&known.revision===equationRevision(known.result))return known.result;
    const result=convert();
    values.set(key,{result,revision:equationRevision(result)});
    return result;
  };
}
