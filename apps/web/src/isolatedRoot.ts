// Mathematical presentation only. An α in a card is local to the certified
// interval shown there. The editable and serialized value stays unchanged.
const literal=/\balg\(([-\d,/]+);([-\d/]+);([-\d/]+);([-\d,/]+)\)/g;

function polynomial(source:string,variable='α'){
  const terms=source.split(',').map((c,k)=>{
    if(c==='0')return '';
    const sign=c.startsWith('-')?'-':'+',n=c.replace(/^-/,'');
    return sign+(k&&n==='1'?'':n)+(k?variable+(k>1?'^'+k:''):'');
  }).reverse().filter(Boolean);
  return terms.join('').replace(/^\+/,'')||'0';
}

export function rootScope(source:string){
  const keys=new Map<string,{f:string;interval:readonly [string,string]}>();
  if(source.includes('alg('))for(const [,f,lo,hi] of source.matchAll(literal))
    keys.set([f,lo,hi].join(';'),{f,interval:[lo,hi]});
  const names=new Map<string,string>();
  const definitions=[...keys].map(([key,{f,interval}],i)=>{
    const variable=keys.size===1?'α':'α_'+(i+1);
    names.set(key,variable);
    return {variable,equation:polynomial(f,variable)+' = 0',interval};
  });
  function format(text:string){
    return text.replace(literal,(original,f,lo,hi,p:string)=>{
      const name=names.get([f,lo,hi].join(';'));
      if(!name)return original;
      const s=polynomial(p,name);
      return /[+-]/.test(s.slice(1))?'('+s+')':s;
    });
  }
  return {format,definitions};
}

export function rootText(source:string){
  return rootScope(source).format(source);
}
export function rootDefinition(source:string){
  const first=source.matchAll(literal).next().value;
  if(!first)return;
  const [,f,lo,hi]=first;
  return {equation:polynomial(f)+' = 0',interval:[lo,hi] as const};
}
