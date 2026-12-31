// Decompose only the linear Plücker part. Scalar syntax, including named
// dependencies and complex expressions, remains owned by the formula binder.
const labels=['12','13','14','23','24','34'];
const contains=/(?<![\p{L}_])p_?(12|13|14|23|24|34)(?![\p{L}_\d])/u;
// The six generators come first, then the upper triangle in row order.
const pairs=labels.flatMap((_,i)=>labels.slice(i).map((_,j)=>[i,i+j]));
const zero=()=>Array<string>(28).fill('0');
const invalid=()=>new Error('请输入齐次线性 Plücker 方程, 如 p_12+2p_34=0');
function coefficients(source:string,depth=0):string[]{
  const s=source.trim();
  if(!s||depth>96)throw invalid();
  const row=zero();
  if(!contains.test(s)){row[27]=/^(?:0(?:\.0+)?|\(0(?:\.0+)?\))$/.test(s)?'0':s;return row;}
  const atom=/^p_?(\d\d)$/.exec(s);
  if(atom){row[labels.indexOf(atom[1])]='1';return row;}
  let level=0,sum=-1,product=-1,outer=s[0]==='(';
  for(let i=0;i<s.length;i++){
    const c=s[i];
    if(c==='(')level++;
    if(c===')')level--;
    if(level<0)throw invalid();
    if(level)continue;
    if(i<s.length-1)outer=false;
    if(c==='+'||c==='-'){
      if(!i||!'+-*/^'.includes(s[i-1]))sum=i;
    }else if(c==='*'||c==='/')product=i;
  }
  if(level)throw invalid();
  if(outer)return coefficients(s.slice(1,-1),depth+1);
  if(sum>=0){
    const a=sum?coefficients(s.slice(0,sum),depth+1):row,b=coefficients(s.slice(sum+1),depth+1);
    return a.map((v,j)=>b[j]==='0'?v:v==='0'?s[sum]==='+'?b[j]:'-('+b[j]+')':'('+v+')'+s[sum]+'('+b[j]+')');
  }
  const square=product<0&&s.endsWith('^2');
  if(product<0&&!square)throw invalid();
  const a=square?s.slice(0,-2):s.slice(0,product),b=square?a:s.slice(product+1),op=square?'*':s[product];
  const right=contains.test(b);
  if(right&&op==='/')throw invalid();
  if(right&&contains.test(a)){
    const x=coefficients(a,depth+1),y=square?x:coefficients(b,depth+1);
    if([...x.slice(6),...y.slice(6)].some(v=>v!=='0'))throw invalid();
    for(const [k,[i,j]] of pairs.entries()){
      const terms=(i===j?[[i,j]]:[[i,j],[j,i]])
        .filter(([m,n])=>x[m]!=='0'&&y[n]!=='0')
        .map(([m,n])=>'('+x[m]+')*('+y[n]+')');
      if(terms.length)row[k+6]=terms.join('+');
    }
    return row;
  }
  const factor=right?a:b;
  if(!factor)throw invalid();
  return coefficients(right?b:a,depth+1).map(v=>v==='0'?'0':v==='1'&&op==='*'?factor:'('+v+')'+op+'('+factor+')');
}
export function lineEquation(source:string,allowQuadratic=false){
  if(!source.includes('=')||source.includes('"')||!contains.test(source))return;
  const parts=source.replace(/\s+/g,'').replace(/^([\p{L}_][\p{L}\p{N}_]*):(?=[^=]*p_?\d\d)/u,'$1=').split('=');
  if(parts.length===2&&!contains.test(parts[1])&&/^[\p{L}_][\p{L}\p{N}_]*$/u.test(parts[0])&&!/^p_?\d\d$/.test(parts[0]))return;
  const name=parts.length===3?parts.shift():undefined;
  if(parts.length!==2||name!==undefined&&!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name))throw invalid();
  const expr=parts[0]+'-('+parts[1]+')';
  const values=coefficients(expr.replace(/(\d|\))(?=p_?(?:12|13|14|23|24|34)\b)/g,'$1*'));
  if(values.pop()!=='0')throw invalid();
  if(values.slice(6).some(v=>v!=='0')){
    if(!allowQuadratic||values.slice(0,6).some(v=>v!=='0'))throw invalid();
    return {name,values:values.slice(6)};
  }
  return {name,values:values.slice(0,6)};
}
