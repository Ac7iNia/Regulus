import {Linear,col,diagonal,fail,matrix,tr,unit,world,zero,type Mat,type Row,type V,type Z} from './dynamics-linear.ts';

// A plane collineation extends by fixing a plane through its axis. Pick
// the first independent covector in the canonical nullspace of the line.
export function central(o:Linear,values:readonly V[],elation:boolean,ratio:Z){
  const [c,a]=values.slice(-2),carrier=values.length===3?values[0]:undefined;
  const center=o.coordinates(c).flat();
  let plane=carrier?.coordinates;
  let axis:Row;
  if(a.kind==='plane')axis=o.coordinates(a).flat();
  else {
    const line=a.points.slice(0,2),onLine=o.rank([...line,center])===2;
    if(onLine!==elation)fail(elation?'中心须在轴线上':'中心不能在轴线上');
    if(carrier&&[...line,center].some(p=>!zero(o.dot(carrier.coordinates!,p))))fail('中心与轴线须在指定平面内');
    plane??=o.plane(o.basis([...line,center]).flat()).coordinates;
    const normal=tr(o.basis(line)).find(x=>elation?o.rank([x,carrier!.coordinates!])===2:!zero(o.dot(x,center)))!;
    axis=o.scale([normal],o.div('1',normal.find(z=>!zero(z))!))[0];
  }
  const incidence=o.dot(axis,center);
  if(zero(incidence)!==elation)fail(elation?'中心须在轴面内':'中心不能在轴面内');
  const update=o.mul(col(center),[axis]);
  if(elation){
    if(zero(ratio))fail('中心共线变换的参数不能为零');
    const h=o.map(o.add(unit(),o.scale(update,ratio)));
    return plane?{...h,plane}:h;
  }
  const delta=o.sub([[ratio]],[['1']])[0][0];
  if(zero(ratio)||zero(delta))fail('中心与轴的特征值比不能为 0 或 1');
  const h=o.map(o.add(unit(4,incidence),o.scale(update,delta)));
  return plane?{...h,plane}:h;
}

export function biaxial(o:Linear,[a,b]:readonly V[]){
  const basis=tr([...a.points.slice(0,2),...b.points.slice(0,2)]);
  if(o.rank(basis)!==4)fail('双轴对合的两轴须异面');
  return o.map(o.mul(o.mul(basis,diagonal(['1','1','-1','-1'])),o.inv(basis)));
}

// If y = u x + v c, the map sending x to y is I + v/(u a(x)) c a.
// For a planar pair, the first point off the axis also fixes the carrier.
export function fromPair(o:Linear,[c,a,p,q]:readonly V[],elation?:boolean){
  const center=c.coordinates!,x=p.coordinates!,y=q.coordinates!;
  if(o.rank([x,center])!==2||o.rank([x,center,y])!==2)fail('原像须异于中心, 两个对应点须与中心共线');
  let axis:Row;
  if(a.kind==='plane')axis=a.coordinates!;
  else {
    const line=a.points.slice(0,2);
    if(o.rank([...line,x,center,y])!==3)fail('中心, 轴线和对应点须共面');
    axis=tr(o.basis(line)).find(n=>!zero(o.dot(n,x)))??fail('对应点不能在轴上');
  }
  const incidence=o.dot(axis,center),atSource=o.dot(axis,x);
  if(elation!==undefined&&elation!==zero(incidence))fail(elation?'中心须在轴上':'中心不能在轴上');
  if(zero(atSource)||zero(o.dot(axis,y)))fail('对应点不能在轴上');
  const [[u],[v]]=o.solve(tr([x,center]),col(y));
  if(zero(u)||zero(v))fail('两个对应点和中心须互异');
  const parameter=o.div(v,o.dot([u],[atSource]));
  const h=o.map(o.add(unit(),o.scale(o.mul(col(center),[axis]),parameter)));
  return a.kind==='plane'?h:{...h,plane:o.plane(o.basis([...a.points.slice(0,2),x]).flat()).coordinates};
}

// H = t I + u v^T. If all u_i v_i are nonzero, the off-diagonal
// entries give u_0 v_0 = H_01 H_20 / H_21. Otherwise t is on the diagonal.
export function recognize(o:Linear,h:Mat){
  const candidates=h.map((r,i)=>r[i]);
  if(!zero(h[2][1]))candidates.push(o.sub([[h[0][0]]],[[o.div(o.dot([h[0][1]],[h[2][0]]),h[2][1])]])[0][0]);
  const seen=new Set<string>();
  for(const t of candidates){
    const key=JSON.stringify(t);
    if(seen.has(key))continue;
    seen.add(key);
    const a=o.sub(h,unit(h.length,t));
    if(o.rank(a)!==1)continue;
    const nonzero=(row:Row)=>row.some(z=>!zero(z));
    return {t,center:tr(a).find(nonzero)!,axis:a.find(nonzero)!,elation:zero(o.trace(a))};
  }
}

export function recover(o:Linear,h:V){
  return recognize(o,world(h))??fail('此变换没有唯一的中心和轴面');
}

// An arbitrary extension can act with a third eigenvalue transverse to
// the carrier. Classify its restriction, independently of this choice.
export function restrict(o:Linear,h:V,p:V){
  const basis=o.basis([p.coordinates!]),image=o.mul(world(h),basis);
  if(!o.mul([p.coordinates!],image)[0].every(zero))fail('所选平面在变换下的像是另一平面');
  return {basis,action:o.solve(basis,image)};
}

export function recoverPlane(o:Linear,[h,p]:readonly V[],wantCenter:boolean){
  const {basis,action}=restrict(o,h,p);
  const {center,axis}=recognize(o,action)??fail('此平面变换没有唯一的中心和轴线');
  return wantCenter?o.point(o.mul(basis,col(center)).flat()):o.line(o.mul(basis,o.basis([axis])));
}

// A projective involution can square to any scalar, including a negative
// one. Extract roots only in a field that the kernel can certify.
export function squareRoots(o:Linear,z:Z):Row{
  const [x,y]=typeof z==='string'?[z,'0']:z;
  let s:Z;
  if(y==='0'){
    const negative=o.call('MatrixInertia',[matrix([[z]])]).matrix!.entries[0][1];
    s=zero(negative)?'sqrt('+x+')':['0','sqrt(-('+x+'))'];
  }else {
    const r='sqrt(('+x+')^2+('+y+')^2)',u='sqrt(('+r+'+('+x+'))/2)';
    s=[u,'('+y+')/(2*'+u+')'];
  }
  const root=o.canonical([[s]])[0][0];
  if(!zero(o.sub([[o.dot([root],[root])]],[[z]])[0][0]))fail('无法认证对合的特征值','unsupported');
  return [root,o.scale([[root]],'-1')[0][0]];
}

export function involutionAxis(o:Linear,h:Mat,index:number){
  const square=o.mul(h,h);
  if(o.identity(h)||!o.identity(square)||recognize(o,h))fail('此变换不是双轴对合');
  if(index!==1&&index!==2)fail('请选择第 1 或第 2 条轴线');
  const s=squareRoots(o,square[0][0])[index-1];
  return o.line(o.basis(o.sub(h,unit(4,s))));
}
