// A total-degree bound gives a lower set of multi-indices. Every line
// parallel to an axis is an initial segment 0..m. Axis-wise Newton
// transforms therefore determine the whole polynomial, including when
// some variables have much smaller individual degree bounds.
type Sample={det:bigint;adj:bigint[]};
export function simplex(limits:number[],skip:number,degree:number){
  if(degree>64||limits.length>10)return;
  const points:number[][]=[],point=limits.map(()=>0);
  function visit(i:number,left:number){
    if(i===limits.length){points.push(point.slice());return;}
    const max=i===skip?0:Math.min(left,limits[i]);
    for(let k=0;k<=max&&points.length<=1024;k++){
      point[i]=k;
      visit(i+1,left-k);
    }
  }
  visit(0,degree);
  if(points.length>1024)return;
  const axes=limits.flatMap((limit,i)=>limit&&i!==skip?[i]:[]);
  const lines=axes.map(axis=>{
    const groups=new Map<string,number[]>();
    for(const [i,p] of points.entries()){
      const key=p.filter((_,j)=>j!==axis).join();
      const list=groups.get(key)??[];
      list.push(i);groups.set(key,list);
    }
    return [...groups.values()].filter(g=>g.length>1);
  });
  function transform(values:bigint[][],offsets:number[]){
    // Finish all divided differences before converting any Newton
    // factors to monomials. Neighboring lines may have different lengths.
    for(const groups of lines)for(const line of groups){
      const rows=line.map(k=>values[k]),m=rows.length-1,width=rows[0].length;
      for(let j=1;j<=m;j++){
        const step=BigInt(j);
        for(let k=m;k>=j;k--){
          const next=rows[k],prev=rows[k-1];
          for(let c=0;c<width;c++){
            const d=next[c]-prev[c],q=d/step;
            if(q*step!==d)throw new Error('多元符号矩阵整除校验失败');
            next[c]=q;
          }
        }
      }
    }
    for(const [i,groups] of lines.entries())for(const line of groups){
      const rows=line.map(k=>values[k]),m=rows.length-1,width=rows[0].length;
      for(let j=m-1;j>=0;j--){
        const x=BigInt(offsets[axes[i]]+j);
        for(let k=j;k<m;k++){
          const row=rows[k],next=rows[k+1];
          for(let c=0;c<width;c++)row[c]-=x*next[c];
        }
      }
    }
  }
  function solve(inverse:boolean,read:(x:bigint[])=>Sample|undefined,charge:(n:number)=>void){
    let count=0;
    // A singular sample is a valid determinant value. For an inverse
    // restart on a translated grid, never interpolate across missing data.
    trial:for(let attempt=0;attempt<3;attempt++){
      const shift=limits.map((_,i)=>i===skip?1:i===axes[attempt%axes.length]?
        degree+limits.length+attempt:1+attempt);
      const values:bigint[][]=[];
      for(const [k,p] of points.entries()){
        charge(++count);
        const sample=read(p.map((v,i)=>BigInt(v+shift[i])));
        if(!sample&&inverse){
          if(values.length||attempt)continue trial;
          continue;
        }
        if(values.length<k)continue trial;
        values.push(sample?[sample.det,...sample.adj]:[0n]);
      }
      if(!values.length)return {singular:true as const};
      transform(values,shift);
      return {singular:false as const,values};
    }
  }
  // Two triangular transforms per line and per scalar output.
  const work=lines.flat().reduce((s,line)=>s+line.length*(line.length-1),0);
  return {points,solve,work,bits:degree*Math.ceil(Math.log2(2*degree+limits.length+3))};
}
