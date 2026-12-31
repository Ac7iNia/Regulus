import type {GgbTag} from './geogebraFile.ts';
import type {GgbRecipe} from './ggbTypes.ts';

// Preserve the digits in the file, including scientific notation. Rounding
// through a JS number would silently change an exact downstream incidence.
export function decimal(raw:string|undefined){
  const match=raw&&raw.length<=64&&/^([+-]?)(\d+(?:\.\d*)?|\.\d+)(?:[Ee]([+-]?\d{1,3}))?$/.exec(raw.trim());
  if(!match||Math.abs(Number(match[3]??0))>100)throw new Error('缺少坐标或数值超出支持范围');
  const [whole,part='']=match[2].split('.'),digits=whole+part;
  const shift=whole.length+Number(match[3]??0);
  const padded=shift<=0?'0.'+'0'.repeat(-shift)+digits:
    shift>=digits.length?digits.padEnd(shift,'0'):digits.slice(0,shift)+'.'+digits.slice(shift);
  const [left,right='']=padded.split('.'),tail=right.replace(/0+$/,'');
  const value=left.replace(/^0+(?=\d)/,'')+(tail?'.'+tail:'');
  return match[1]==='-'&&value!=='0'?'-'+value:value;
}

function gcd(a:bigint,b:bigint){
  while(b)[a,b]=[b,a%b];
  return a;
}

function ratio(n:bigint,d:bigint,pi:boolean){
  const divisor=gcd(n<0n?-n:n,d);
  return {n:n/divisor,d:d/divisor,pi:pi&&n!==0n};
}
type Ratio=ReturnType<typeof ratio>;
function literal({n,d,pi}:Ratio){
  return (d===1n?String(n):n+'/'+d)+(pi?'*pi':'');
}

// Only literal numbers, fractions and rational multiples of pi. Native
// Slider does not support object references, even to other numeric objects.
function constant(source:string|undefined){
  if(!source||source.length>96)throw new Error('滑动条参数缺失或过长');
  let text=source.trim();
  const unit=/(π|pi|°)(?:\s*\/\s*(\d+))?$/.exec(text);
  if(unit){
    text=text.slice(0,unit.index).trim();
    if(unit[1]!=='°'&&['','+','-'].includes(text))text+='1';
    else if(text.endsWith('*'))text=text.slice(0,-1).trim();
    if(unit[2])text+='/'+unit[2];
  }
  const [top,bottom='1',extra]=text.split('/');
  if(extra!==undefined||!/^\d{1,32}$/.test(bottom.trim())||BigInt(bottom)===0n)
    throw new Error('滑动条分母须为正整数');
  let value:string;
  try{value=decimal(top);}
  catch{throw new Error('滑动条仅支持常数界限和步长, 不能引用其他对象');}
  const [whole,part='']=value.split('.');
  return ratio(BigInt(whole+part),10n**BigInt(part.length)*BigInt(bottom)*(unit?.[1]==='°'?180n:1n),!!unit);
}

// A saved angle may be serialized as decimal radians even when the limits
// and step are symbolic. Accept only a unique tick with an identical decimal
// round trip. Never infer pi from an approximate endpoint or step.
function angleTick(raw:string,min:Ratio,step:Ratio){
  const number=(r:Ratio)=>Number(r.n)/Number(r.d);
  const index=Math.round((Number(raw)/Math.PI-number(min))/number(step));
  if(!Number.isSafeInteger(index)||index<0||index>100000)throw new Error('角度滑动条刻度无效');
  function at(tick:number){
    const r=ratio(min.n*step.d+BigInt(tick)*step.n*min.d,min.d*step.d,true);
    return {r,value:decimal(String(number(r)*Math.PI))};
  }
  const candidate=at(index);
  if(candidate.value!==decimal(raw)||[index-1,index+1].some(i=>at(i).value===candidate.value))
    throw new Error('角度与滑动条刻度不符');
  return candidate.r;
}

export function ggbSlider(element:GgbTag):GgbRecipe{
  function child(name:string){
    const tags=element.children.filter(t=>t.name===name);
    if(tags.length>1)throw new Error('滑动条参数重复');
    return tags[0]?.attrs;
  }
  const slider=child('slider'),animation=child('animation');
  const angle=['angle','angle3d'].includes(element.attrs.type);
  if(!angle&&element.attrs.type!=='numeric'||!slider||child('expression'))throw new Error('仅支持独立数值或角度滑动条');
  if(slider.step!==undefined&&animation?.step!==undefined&&literal(constant(slider.step))!==literal(constant(animation.step)))
    throw new Error('滑动条步长不一致');
  const rawStep=animation?.step??slider.step,rawValue=child('value')?.val;
  const min=constant(slider.min),max=constant(slider.max),pi=min.pi||max.pi;
  const step=constant(rawStep??(pi?'1°':'0.1'));
  let current=constant(rawValue);
  if([min,max,step].some(r=>r.n!==0n&&r.pi!==pi))throw new Error('滑动条界限与步长须使用相同单位');
  if(angle&&pi&&!current.pi&&current.n!==0n&&rawValue)current=angleTick(rawValue,min,step);
  if(current.n!==0n&&current.pi!==pi)throw new Error('滑动条当前值与界限单位不一致');

  // Calculate integer ticks on a common denominator, without rounding.
  const parts=[min,max,current,step];
  const scale=parts.reduce((lcm,r)=>lcm/gcd(lcm,r.d)*r.d,1n);
  const [lower,upper,value,increment]=parts.map(r=>r.n*(scale/r.d));
  const width=upper-lower,offset=value-lower;
  if(width<=0n||offset<0n||offset>width||increment<=0n)throw new Error('滑动条范围, 步长或当前值无效');
  let delta=increment;
  if(rawStep===undefined){
    // Subdivide tenths or degrees to include both ends and the saved value.
    delta=gcd(gcd(increment,width),offset);
  }
  if(offset%delta!==0n)throw new Error('滑动条当前值不在指定步长上');
  const ticks=width/delta;
  if(ticks<1n||ticks>100000n)throw new Error('滑动条需要 1 到 100000 个步进');
  return {kind:'数值',body:'Slider('+[min,max,ratio(delta,scale,pi)].map(literal).join(',')+')',tick:Number(offset/delta)};
}
