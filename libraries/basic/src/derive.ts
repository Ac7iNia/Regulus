import {rationalForm} from '@projective3d/library';
import type {ConstructionDefinition as Definition,SymbolicTerm} from '@projective3d/contracts';

export function termText(tree:SymbolicTerm,names:ReadonlyMap<string,string>){
  let budget=800;
  function show(t:SymbolicTerm):string{
    if(--budget<0)throw new Error('表达式过长');
    if(t.op==='symbol')return names.get(t.id)??'?';
    if(t.op==='number')return t.value.exact??(t.value.piFactor?'('+t.value.piFactor+')*π':'≈'+t.value.approximation);
    if(t.op==='power')return '('+show(t.a)+')^'+t.exponent;
    if(t.op==='unary')return t.operator+'('+show(t.a)+')';
    return '('+show(t.a)+t.operator+show(t.b)+')';
  }
  try{return show(tree);}catch{return '表达式过长, 请分步整理';}
}
function inputNames(d:Definition,index:ReadonlyMap<string,Definition>){
  return d.inputs.map((id,i)=>{
    const name=index.get(id)?.name??'?',member=d.parameters.inputMembers?.[i];
    return member?name+'.'+member:name;
  });
}

// Named vectors below refer to affine representatives in the world chart.
// Never replace the stored homogeneous definition with a derived identity.
export function constructionFormula(d:Definition,index:ReadonlyMap<string,Definition>,derive=false){
  const names=inputNames(d,index);
  const [a,b,c]=names;
  const direction='('+b+'-'+a+')';
  const normal=direction+'×('+c+'-'+a+')';
  const affine='输入点有限';
  switch(d.tool.name){
    case 'Midpoint':return {formula:'('+a+'+'+b+')/2',condition:affine};
    case 'Vector':return {formula:b+'-'+a,condition:affine};
    case 'Translate':case 'Add':return {formula:a+'+'+b};
    case 'Subtract':return {formula:a+'-'+b};
    case 'Dot':return {formula:a+'·'+b};
    case 'Cross':return {formula:a+'×'+b};
    case 'Distance':return {formula:'√('+direction+'·'+direction+')',condition:'输入点有限且为实点'};
    case 'Line':case 'Ray':case 'Segment':return {formula:a+'+t*'+direction,condition:affine};
    case 'ParallelLine':return {formula:a+'+t*d_'+b,condition:'点有限, 直线具有仿射方向'};
    case 'Plane':return {formula:'('+normal+')·(X-'+a+')=0',condition:affine};
    case 'SphereCenterPoint':return {formula:'(X-'+a+')·(X-'+a+')='+direction+'·'+direction,condition:'输入点有限且为实点'};
    case 'PerpendicularLinePlane':return {formula:a+'+t*n_'+b,condition:'点有限, 平面法向量非零'};
    case 'PerpendicularPlanePointLine':return {formula:'d_'+b+'·(X-'+a+')=0',condition:'点有限, 直线具有仿射方向'};
    case 'ParallelPlane':return {formula:'n_'+b+'·(X-'+a+')=0',condition:'点有限, 平面法向量非零'};
  }
  if(!derive)return;
  if(d.tool.name==='IntersectLinePlane'){
    const line=index.get(d.inputs[0]),plane=index.get(d.inputs[1]);
    if(line?.tool.name==='Line'&&plane?.tool.name==='Plane'){
      const [p,q]=inputNames(line,index),[u,v,w]=inputNames(plane,index);
      const normal='(('+v+'-'+u+')×('+w+'-'+u+'))',delta='('+q+'-'+p+')';
      const den='('+normal+'·'+delta+')';
      return {formula:p+'+('+normal+'·('+u+'-'+p+'))/'+den+'*'+delta,condition:affine+', '+den+'≠0'};
    }
    return {formula:'L_'+a+'*π_'+b,condition:'L 为直线的反对称点矩阵, π 为平面系数列, 直线不在平面内'};
  }
  if(d.tool.name==='PerpendicularLineLine')return {formula:a+'+t*(H-'+a+')',steps:[
    'H=P+((('+a+'-P)·d)/(d·d))*d'],condition:'P 在 '+b+' 上, d 为其方向, d·d≠0, H 与 '+a+' 不同'};
  if(d.tool.name==='PolygonArea'){
    const sum=names.map((n,i)=>'('+n+'×'+names[(i+1)%names.length]+')').join('+');
    return {formula:'√(V·V)/2',steps:['V='+sum],condition:'有限实点共面'};
  }
  if(d.tool.name==='CrossRatio')return {formula:'([1,3]*[2,4])/([1,4]*[2,3])',condition:'同一载线上四个互异点, 方括号为二阶行列式'};
  if(d.tool.name==='IntersectSpheres')return {formula:'(X-C_1)·(X-C_1)=r_1^2',steps:[
    '2*(C_2-C_1)·X=C_2·C_2-C_1·C_1+r_1^2-r_2^2'],condition:'球心不同, 取有限部分的闭包'};
}
export const expandable=['Midpoint','Vector','Translate','Add','Subtract','Cross','Dot','Distance','Plane','Line','SphereCenterPoint'];
export const derivable=['IntersectLinePlane','PerpendicularLineLine','PolygonArea','CrossRatio','IntersectSpheres'];

// Compose affine formulas by ID, then collect equal coordinate monomials.
// Unexpanded inputs are independent formal coordinates. These are identities
// under the displayed hypotheses, not a classification of the live drawing.
export function expandConstruction(d:Definition,index:ReadonlyMap<string,Definition>){
  const variables=new Map<string,string>(),cache=new Map<string,SymbolicTerm[]>();
  let budget=200;
  const variable=(key:string,text:string):SymbolicTerm=>{
    variables.set(key,text);return {op:'symbol',id:key};
  };
  const two:SymbolicTerm={op:'number',value:{exact:'2',dimension:0,approximation:2}};
  const op=(a:SymbolicTerm,operator:string,b:SymbolicTerm):SymbolicTerm=>({op:'binary',operator,a,b});
  const zip=(a:SymbolicTerm[],s:string,b:SymbolicTerm[])=>a.map((x,i)=>op(x,s,b[i]));
  const sub=(a:SymbolicTerm[],b:SymbolicTerm[])=>zip(a,'-',b);
  const dot=(a:SymbolicTerm[],b:SymbolicTerm[])=>zip(a,'*',b).reduce((x,y)=>op(x,'+',y));
  const cross=(a:SymbolicTerm[],b:SymbolicTerm[])=>[0,1,2].map(i=>{
    const j=(i+1)%3,k=(i+2)%3;
    return op(op(a[j],'*',b[k]),'-',op(a[k],'*',b[j]));
  });
  const inputs=(obj:Definition)=>obj.inputs.map((id,i)=>coordinates(id,obj.parameters.inputMembers?.[i]));
  function coordinates(id:string,member?:string|null):SymbolicTerm[]{
    if(--budget<0)throw new Error('构造链太长, 请先展开中间对象');
    // Projections of one host are separate formal coordinates. Reusing the
    // host ID alone would simplify a distance between different centers to 0.
    const key=JSON.stringify([id,member]);
    const memo=cache.get(key);if(memo)return memo;
    const obj=index.get(id)!;
    let result:SymbolicTerm[];
    if(!member&&['Vector','Midpoint','Translate','Add','Subtract','Cross'].includes(obj.tool.name)){
      const [a,b]=inputs(obj);
      switch(obj.tool.name){
        case 'Midpoint':result=zip(a,'+',b).map(t=>op(t,'/',two));break;
        case 'Vector':result=sub(b,a);break;
        case 'Subtract':result=sub(a,b);break;
        case 'Cross':result=cross(a,b);break;
        default:result=zip(a,'+',b);
      }
    }else{
      const name=member?obj.name+'.'+member:obj.name;
      result=[...'xyz'].map(axis=>variable(key+':'+axis,(obj.kind==='vector'?'v':'')+axis+'('+name+')'));
    }
    cache.set(key,result);return result;
  }
  function print(t:SymbolicTerm){
    const ids=[...variables.keys()];
    return rationalForm(t,ids).text.replace(/@(\d+)/g,(_,n)=>variables.get(ids[Number(n)])!);
  }
  const [a,b,c]=inputs(d);
  const xyz=()=>[...'xyz'].map(k=>variable('coordinate:'+k,k));
  switch(d.tool.name){
    case 'Distance':return ['√('+print(dot(sub(b,a),sub(b,a)))+')'];
    case 'Dot':return [print(dot(a,b))];
    case 'Plane':return [print(dot(cross(sub(b,a),sub(c,a)),sub(xyz(),a)))+'=0'];
    case 'SphereCenterPoint':{
      const v=sub(xyz(),a),w=sub(b,a);
      return [print(op(dot(v,v),'-',dot(w,w)))+'=0'];
    }
    case 'Line':{
      const t=variable('line:t','t');
      return zip(a,'+',sub(b,a).map(x=>op(t,'*',x))).map((x,i)=>'xyz'[i]+'='+print(x));
    }
    default:return coordinates(d.id).map((x,i)=>'xyz'[i]+'='+print(x));
  }
}
