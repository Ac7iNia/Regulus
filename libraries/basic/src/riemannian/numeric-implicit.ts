import type {GeometryValue,NumericMode} from '@projective3d/contracts';
import {FlowTape,numericCertificate,validPrecision} from '@projective3d/library';

// A real regular affine point exists only when the homogenized quadratic
// form takes both signs. Test the two shifted forms by diagonal pivoting.
// The shifts leave a margin for uncertainty in all ten coefficients.
function hasBothSigns(q:readonly number[],error:number){
  const [a,b,c,d,e,f,g,h,i,j]=q;
  const matrix=[[a,e/2,f/2,g/2],[e/2,b,h/2,i/2],[f/2,h/2,c,j/2],[g/2,i/2,j/2,d]];
  function negative(sign:number){
    const m=matrix.map((row,r)=>row.map((v,k)=>sign*v+(r===k?4*error:0)));
    const axes=[0,1,2,3];
    while(axes.length){
      // A negative principal 1x1 or 2x2 minor gives a witness without
      // dividing by a null or subnormal pivot.
      if(axes.some(i=>m[i][i]<0||axes.some(j=>m[i][j]**2>m[i][i]*m[j][j])))return true;
      axes.sort((i,j)=>m[i][i]-m[j][j]);
      const p=axes.pop()!,pivot=m[p][p];
      if(!(pivot>0))return false;
      for(const i of axes)for(const j of axes)m[i][j]-=m[i][p]*m[p][j]/pivot;
    }
    return false;
  }
  return negative(1)&&negative(-1);
}

export function numericImplicit(source:GeometryValue,mode:NumericMode){
  const {previewBall:ball,previewQuadric:q,precision:c}=source;
  if(!ball&&!q)return;
  if(!source.approximate||c?.tier!=='certified-numeric'||!validPrecision(source)||
    !numericCertificate(c.mode,c.residual,c.errorBound).certified)
    throw new RangeError('近似曲面缺少有效的数值认证');
  const error=Math.max(c.errorBound,c.residual)+32*Number.EPSILON;
  const t=new FlowTape(),x=t.locals(3);
  let f:number;
  if(ball&&source.kind==='sphere'&&!q){
    const {center,radius,normal}=ball;
    if(normal||!Array.isArray(center)||center.length!==3||!center.every(Number.isFinite)||!(radius>0&&Number.isFinite(radius*radius))||
      !(error*Math.max(1,Math.hypot(...center),radius)/radius<=1e-9))
      throw new RangeError('球半径无效或相对球心位置的精度不足');
    // Subtract the center before squaring, even when the origin is distant.
    const dx=x.map((a,i)=>t.sub(a,t.constant(center[i]))),r=t.constant(radius);
    f=t.sub(t.dot(dx,dx),t.mul(r,r));
  }else if(q&&source.kind==='quadric'&&!ball){
    if(!Array.isArray(q)||q.length!==10||!q.every(Number.isFinite))throw new RangeError('二次曲面系数无效');
    const scale=Math.max(...q.map(Math.abs));
    if(!(scale>0))throw new RangeError('二次曲面系数全零');
    const normalized=q.map(v=>v/scale);
    if(!hasBothSigns(normalized,error))throw new RangeError('二次曲面没有可稳定求导的实坐标图');
    const [a,b,c]=x;
    // World coefficients in x²,y²,z²,1,xy,xz,x,yz,y,z order.
    f=t.dot(normalized.map(v=>t.constant(v)),[t.mul(a,a),t.mul(b,b),t.mul(c,c),t.one,
      t.mul(a,b),t.mul(a,c),a,t.mul(b,c),b,c]);
  }else throw new RangeError('近似曲面载体与类型不符');
  return t.program([f],3,2,mode);
}
