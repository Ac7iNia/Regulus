import type {GeometryValue} from '@projective3d/contracts';
import {acceptsValue,conicProfile} from '@projective3d/library';

export const conicNames={
  ellipse:'椭圆',hyperbola:'双曲线',parabola:'抛物线',imaginaryCircle:'虚圆',imaginaryEllipse:'虚椭圆',
  intersectingLines:'相交直线',parallelLines:'平行直线',idealLinePair:'有限直线与无穷远直线',
  doubleLine:'二重直线',doubleIdealLine:'二重无穷远直线',isolatedPointConic:'孤立实点',
  idealPointConic:'仅有无穷远实点',idealConic:'无穷远圆锥曲线',degenerateEnvelope:'退化包络'
} as const;
type Glyph=keyof typeof conicNames|'circle'|'conic';
type Profile=NonNullable<ReturnType<typeof conicProfile>>;

function exactGlyph({inertia:[p,n,z],infinity,round}:Profile):Glyph{
  if(!infinity){
    if(z===2)return 'doubleIdealLine';
    if(z===1)return p&&n?'intersectingLines':'idealPointConic';
    return 'idealConic';
  }
  const [u,v]=infinity;
  if(z===2)return u+v?'doubleLine':'doubleIdealLine';
  if(z===1){
    if(!p||!n)return u+v===1?'idealPointConic':'isolatedPointConic';
    return u+v===2?'intersectingLines':u+v===1?'parallelLines':'idealLinePair';
  }
  if(!p||!n)return round?'imaginaryCircle':'imaginaryEllipse';
  if(u+v===1)return 'parabola';
  return u&&v?'hyperbola':round?'circle':'ellipse';
}

// A certified principal chart has either a nonzero linear term in the
// parabolic direction or a diagonal centered form. Ignore preview-only
// fits and signs that are not separated from the reported error.
function numericGlyph(value:GeometryValue):Glyph|undefined{
  const q=value.previewConic;
  if(!q||value.conic?.rank!==3||!acceptsValue({acceptsNumeric:true},value))return;
  const {a,c,e,f}=q,scale=Math.max(...[a,c,e,f].map(Math.abs));
  const err=scale*(8*Math.max(value.precision!.errorBound,value.precision!.residual)+1024*Number.EPSILON);
  if(!Number.isFinite(err)||Math.abs(a)<=err)return;
  if(!c&&Math.abs(e)>err&&value.conic.affineRank===1)return 'parabola';
  if(e||Math.min(Math.abs(c),Math.abs(f))<=err||value.conic.affineRank!==2)return;
  return Math.sign(a)!==Math.sign(c)?'hyperbola':Math.sign(a)!==Math.sign(f)?'ellipse':'imaginaryEllipse';
}

export function conicGlyphType(value:GeometryValue):Glyph|undefined{
  if(value.absolute==='conic')return 'conic';
  if(value.approximate)return numericGlyph(value);
  if(value.conic?.dualRank===2)return 'degenerateEnvelope';
  const profile=conicProfile(value);
  if(profile)return exactGlyph(profile);
}

export function conicSummary(value:GeometryValue){
  const profile=conicProfile(value),c=value.conic;
  if(!profile&&!c)return;
  const type=conicGlyphType(value);
  const label=value.absolute==='conic'?'球圆':type==='degenerateEnvelope'?'退化包络 (两线束), 显示伴随重直线':
    type==='circle'?'圆':type&&type!=='conic'?conicNames[type]:
    value.approximate?(c?.rank===3?'圆锥曲线近似预览':'圆锥曲线接近退化'):
    c?.rank===3?'非退化圆锥曲线':c?.rank===2?'退化圆锥曲线 (直线对)':'退化圆锥曲线 (重直线)';
  return {label:(value.approximate&&type?'≈ ':'')+label,
    rank:c?.dualRank??c?.rank??3-profile!.inertia[2],dual:c?.dualRank!==undefined,
    inertia:type==='degenerateEnvelope'?undefined:profile?.inertia};
}
