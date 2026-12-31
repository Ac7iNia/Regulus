// Finite, simple REAL intersections only. Branch 1 follows the kernel's
// +sqrt slot on the oriented affine pencil, not the order along the ray.
// A small discriminant is not a certificate of tangency or multiplicity.
export function quadraticRoot(a:number,b:number,c:number,branch:number,scaleA=Math.abs(a)){
  if(branch!==1&&branch!==2)throw new Error('请选择第 1 或第 2 个交点');
  const scale=Math.max(Math.abs(a),Math.abs(b),Math.abs(c));
  if(!(scale>0&&Number.isFinite(scale)))throw new Error('无法稳定定位交点');
  const tol=256*Number.EPSILON;
  if(!(Math.abs(a)>tol*scaleA)){
    if(a===0&&scaleA===0&&b!==0&&branch===1&&Number.isFinite(c/b))return -c/b;
    throw new Error('交线方向接近退化, 无法稳定区分分支');
  }
  a/=scale;b/=scale;c/=scale;
  const disc=b*b-4*a*c,bound=b*b+4*Math.abs(a*c);
  if(!(disc>tol*bound))throw new Error(disc< -tol*bound?'当前分支没有可定位的实交点':'当前精度不足以区分两个交点');
  const r=Math.sqrt(disc),q=-.5*(b+(b<0?-r:r));
  const t=(branch===1)===(b<0)?q/a:c/q;
  if(!Number.isFinite(t))throw new Error('交点超出数值范围');
  return t;
}
