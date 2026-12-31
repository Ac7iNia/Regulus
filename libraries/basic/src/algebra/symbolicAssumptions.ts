import {coefficient,univariate as q,type Rational as Q} from '@projective3d/library';
import {property} from './research-properties.ts';
import {identityRule} from './symbolicModels.ts';
import {constant,parser,type Domain,type Resolve} from './symbolicRational.ts';
import {accepts,exclusion} from './symbolicRoots.ts';
import type {AlgebraValue as Value} from './types.ts';

type Claim={subject:string;label:string;variable?:string;op?:string;rhs?:string;truth?:boolean;detail?:string};
const scopes=new Map([['Sheet','工作表'],['Branch','局部分支'],['Once','单次计算']]);
const opposite=new Map([['=','!='],['!=','='],['<','>='],['>','<='],['>=','<'],['<=','>']]);

function predicate(input:string,domain:Domain,lookup:Resolve):Claim{
  const relation=/^([\p{L}][\p{L}\d_]*)\s*(!=|==?|>=?|<=?)\s*(.+)$/u.exec(input);
  if(relation){
    const [,variable,sign,amount]=relation,source=lookup(variable);
    if(domain==='C'||source?.kind!=='symbol')throw new Error('需要实数或有理数表中已声明的自由符号');
    const result=parser(undefined,domain,name=>{
      const ref=lookup(name);
      if(!ref||!['integer','scalar'].includes(ref.kind))throw new Error('界限需要常数, 样值不能用作证明前提');
      return ref;
    }).parse(amount);
    const rhs=q.encode(constant(result)),op=sign==='=='?'=':sign;
    return {subject:source.objectId??variable,label:variable+op+rhs,variable,op,rhs};
  }
  const call=/^(IsAbelian|IsNormal|IsField|IsInjective|IsSurjective)\(([\p{L}\d_]+)(?:,\s*([\p{L}\d_]+))?\)$/u.exec(input);
  let v:Value|undefined,subject:string;
  if(call){
    const [,id,a,b]=call,x=lookup(a),y=b?lookup(b):undefined;
    if(!x||!!b!==(id==='IsNormal')||b&&!y)throw new Error('请检查性质所需的对象');
    v=property(id,x,y??x);
    subject=JSON.stringify([id,x.objectId??a,y?.objectId??b]);
  }else{
    v=lookup(input);
    subject='statement:'+(v?.objectId??input);
  }
  if(v?.kind!=='boolean'||v.status==='conditional'||v.conditions)throw new Error('请选择无条件命题或自由符号的界限');
  const truth=v.value??v.equal;
  return {subject,label:input,truth:typeof truth==='boolean'?truth:undefined,detail:v.detail};
}

// Each premise bounds one real or rational variable by a rational constant.
// A nonzero polynomial and the != claims exclude only finitely many points.
// They can exhaust a nonempty interval only when it is a singleton.
function emptyDomain(claims:Claim[],subject:string,guard?:q.Poly){
  const bounds=claims.filter(c=>c.variable&&c.subject===subject)
    .map(c=>({op:c.op!,rhs:coefficient(c.rhs!)}));
  let lo:Q|undefined,hi:Q|undefined;
  for(const {op,rhs} of bounds){
    if((op==='='||op==='>'||op==='>=')&&(!lo||q.compare(rhs,lo)>0n))lo=rhs;
    if((op==='='||op==='<'||op==='<=')&&(!hi||q.compare(rhs,hi)<0n))hi=rhs;
  }
  if(!lo||!hi)return false;
  const width=q.compare(hi,lo);
  if(width!==0n)return width<0n;
  const point=lo;
  if(guard&&!q.valueAt(guard,point)[0])return true;
  return bounds.some(({op,rhs})=>!accepts(op,q.compare(point,rhs)));
}
function impossible(claims:Claim[],test:Claim){
  return test.variable?emptyDomain([...claims,test],test.subject):test.truth===false;
}
function entails(claims:Claim[],test:Claim){
  return test.variable?impossible(claims,{...test,op:opposite.get(test.op!)!}):
    test.truth===true||claims.some(c=>c.subject===test.subject);
}

export function assumptionOperation(id:string,args:string[],domain:Domain,lookup:Resolve):Value{
  const assume=id==='Assume',under=id==='Under';
  if(!args[0]||args.length>(assume?3:2)||under&&args.length!==2)throw new Error('请检查条件参数');
  const context=assume?args[2]:under?args[0]:args[1];
  const parent=context?lookup(context):undefined;
  const scope=args[1]??'Sheet';
  if(assume&&(!scopes.has(scope)||parent&&(parent.scope==='Once'||parent.scope==='Branch'&&scope==='Sheet')))
    throw new Error('请勿扩大上级假设的范围');
  if(parent&&parent.kind!=='assumption')throw new Error('请选择有效的假设');
  const claims:Claim[]=parent?parent.claims as Claim[]:[];
  if(context&&!parent){
    if(assume)throw new Error('上级假设已失效');
    const premise=predicate(context,domain,lookup);
    if(impossible([],premise))throw new Error('前提与已知事实冲突');
    claims.push(premise);
  }
  const conditions=claims.map(c=>c.label);
  const prefix=conditions.length?conditions.join(', ')+' 下 ':'';
  if(under){
    for(const claim of claims){
      const x=claim.variable;
      if(!x||!args[1].match(/[\p{L}][\p{L}\d_]*/gu)?.includes(x))continue;
      const ref=lookup(x);
      if(ref?.kind!=='symbol'||(ref.objectId??x)!==claim.subject)continue;
      for(const op of ['>=','<=']){
        if(!entails(claims,{...claim,op,rhs:'0'}))continue;
        const result=identityRule([args[1],x,x+op+'0'],domain,lookup);
        if(!result?.guard)continue;
        if(emptyDomain(claims,claim.subject,result.guard))throw new Error('前提与原式定义域冲突');
        if(result.guard.length>1)conditions.push(exclusion(result.guard,x));
        const display=conditions.join(', ')+' 下 '+result.formula;
        if(display.length>4096)throw new Error('符号结果超过显示预算');
        return {kind:'verification',status:'conditional',conditions,display,
          detail:'由前提推出 '+x+op+'0, '+result.detail};
      }
    }
    throw new Error('需要能确定实平方根分支的前提');
  }
  const test=predicate(args[0],domain,lookup);
  if(assume){
    if(claims.length>=12)throw new Error('至多 12 个前提');
    if(impossible(claims,test))throw new Error('与定义或已有假设冲突');
    const all=[...claims,test];
    return {kind:'assumption',scope,status:'assumed',claims:all,display:scopes.get(scope)+'假设 '+all.map(c=>c.label).join(', '),
      detail:all.some(c=>!c.variable&&c.truth===undefined)?'与未判定性质的相容性未知':'已检查定义与同一符号上的界限'};
  }
  if(test.truth!==undefined)return {kind:'verification',status:test.truth?'proved':'disproved',display:test.truth?'真':'假',detail:test.detail};
  const yes=entails(claims,test),no=!yes&&impossible(claims,test);
  const direct=claims.some(c=>c.subject===test.subject&&c.op===test.op&&c.rhs===test.rhs);
  return {kind:'verification',conditions,status:direct?'assumed':yes||no?'conditional':'unknown',
    display:prefix+test.label+(direct?' (假设)':yes?' 成立':no?' 不成立':' 尚未判定'),
    detail:direct?'来自显式假设':yes?'前提与命题的否定无公共解':no?'前提与命题无公共解':test.detail??'现有前提不足以判定'};
}
