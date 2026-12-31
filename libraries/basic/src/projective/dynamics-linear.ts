import type {GeometryValue,KernelPort,ExactComplexInput} from '@projective3d/contracts';
import {compute,geometryRequest} from '@projective3d/library';

export type V=GeometryValue;
export type Z=ExactComplexInput;
export type Row=readonly Z[];
export type Mat=readonly Row[];
export const matrix=(entries:Mat):V=>({kind:'matrix',points:[],matrix:{entries,dimension:0}});
export const scalar=(n:number|boolean):V=>({kind:'scalar',points:[],measure:{value:[String(+n),'0'],dimension:0,approximation:+n}});
export const zero=(z:Z)=>typeof z==='string'?z==='0':z[0]==='0'&&z[1]==='0';
export const tr=(a:Mat):Mat=>a[0].map((_,j)=>a.map(r=>r[j]));
export const col=(x:Row)=>x.map(z=>[z]);
export const diagonal=(x:Row)=>x.map((z,i)=>x.map((_,j)=>i===j?z:'0'));
export const unit=(n=4,s:Z='1')=>diagonal(Array<Z>(n).fill(s));
export const world=(h:V)=>h.projectiveMap!.world.entries;
export class DynamicsError extends Error {
  status:'invalid'|'unsupported';
  constructor(reason:string,status:'invalid'|'unsupported'){super(reason);this.status=status;}
}
export function fail(reason:string,status:'invalid'|'unsupported'='invalid'):never{throw new DynamicsError(reason,status);}

// Keep all arithmetic, including tests for proportionality, in the exact field.
export class Linear {
  kernel:KernelPort;
  constructor(kernel:KernelPort){this.kernel=kernel;}
  call(op:string,inputs:V[],args:Z[]=[]){return compute(this.kernel,geometryRequest(op,inputs,args)) as V;}
  canonical(a:Mat){return this.call('Matrix',[matrix(a)]).matrix!.entries;}
  add(a:Mat,b:Mat){return this.call('MatrixAdd',[matrix(a),matrix(b)]).matrix!.entries;}
  sub(a:Mat,b:Mat){return this.call('MatrixSubtract',[matrix(a),matrix(b)]).matrix!.entries;}
  mul(a:Mat,b:Mat){return this.call('MatrixMultiply',[matrix(a),matrix(b)]).matrix!.entries;}
  scale(a:Mat,s:Z){return this.call('MatrixScale',[matrix(a)],[s]).matrix!.entries;}
  inv(a:Mat){return this.call('MatrixInverse',[matrix(a)]).matrix!.entries;}
  rank(a:Mat){return Number(this.call('MatrixRank',[matrix(a)]).measure!.value[0]);}
  nullspace(a:Mat){return this.call('MatrixKernel',[matrix(a)]);}
  basis(a:Mat){return this.nullspace(a).matrix!.entries;}
  solve(a:Mat,b:Mat){return this.call('MatrixSolve',[matrix(a),matrix(b)]).matrix!.entries;}
  dot(a:Row,b:Row){return this.mul([a],col(b))[0][0];}
  div(a:Z,b:Z){return this.solve([[b]],[[a]])[0][0];}
  trace(a:Mat){return this.dot(a.map((r,i)=>r[i]),a.map(()=>'1'));}
  proportional(a:Mat,b:Mat){
    const x=a.flat(),y=b.flat(),pivot=y.findIndex(z=>!zero(z));
    return pivot>=0&&!zero(x[pivot])&&this.sub(a,this.scale(b,this.div(x[pivot],y[pivot]))).flat().every(zero);
  }
  identity(a:Mat){return this.proportional(a,unit(a.length));}
  map(a:Mat){return this.call('TransformMap',[matrix(a)]);}
  point(x:Row){return this.call('PointFromMatrix',[matrix(col(x))]);}
  plane(x:Row){return this.call('PlaneFromMatrix',[matrix(col(x))]);}
  line(basis:Mat){
    if(basis[0].length!==2)fail('所求不动空间不是一条直线');
    const [a,b]=tr(basis),u=this.mul(col(a),[b]);
    return {...this.call('LineFromMatrix',[matrix(this.sub(u,tr(u)))]),extent:'line' as const};
  }
  coordinates(x:V){return this.call(x.kind[0].toUpperCase()+x.kind.slice(1)+'Matrix',[x]).matrix!.entries;}
}
