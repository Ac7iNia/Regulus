// Closed intervals with endpoints in 2^-64 Z. A box can disprove an
// equality. It can never establish one without an independent count.
export type Box=readonly [bigint,bigint];
export type ComplexBox=readonly [Box,Box];
export const plus=([a,b]:Box,[c,d]:Box):Box=>[a+c,b+d];
const negative=([a,b]:Box):Box=>[-b,-a];
export function times([a,b]:Box,[c,d]:Box):Box{
  const values=[a*c,a*d,b*c,b*d];
  return [values.reduce((x,y)=>x<y?x:y)>>64n,(values.reduce((x,y)=>x>y?x:y)>>64n)+1n];
}
function floorRoot(n:bigint){
  if(n<=0n)return 0n;
  let r=1n<<BigInt(Math.ceil(n.toString(2).length/2));
  for(;;){
    const next=(r+n/r)>>1n;
    if(next>=r)return r;
    r=next;
  }
}
export function root([a,b]:Box):Box{
  if(b<0n)throw new Error('母线的实根式出现负上界');
  return [floorRoot(a<<64n),floorRoot(b<<64n)+1n];
}
const zero:ComplexBox=[[0n,0n],[0n,0n]];
const sum=([a,b]:ComplexBox,[c,d]:ComplexBox):ComplexBox=>[plus(a,c),plus(b,d)];
const conjugate=([a,b]:ComplexBox):ComplexBox=>[a,negative(b)];
const negate=([a,b]:ComplexBox):ComplexBox=>[negative(a),negative(b)];
const product=([a,b]:ComplexBox,[c,d]:ComplexBox):ComplexBox=>[
  plus(times(a,c),negative(times(b,d))),plus(times(a,d),times(b,c))
];
const possible=(p:ComplexBox)=>p.every(([a,b])=>a<=0n&&b>=0n);

// Every Plücker chart of the conic bundle has a fixed real pivot within
// each of the three types (axis, fibre, graph). Conjugation preserves it.
export function conjugateCandidate(a:ComplexBox[],b:ComplexBox[]){
  return a.every((p,i)=>possible(sum(conjugate(p),negate(b[i]))));
}
export function equalCandidate(a:ComplexBox[],b:ComplexBox[]){
  return a.every((p,i)=>possible(sum(p,negate(b[i]))));
}
export function meetingCandidate(a:ComplexBox[],b:ComplexBox[]){
  return possible(a.reduce<ComplexBox>((s,p,i)=>{
    const value=product(p,b[5-i]);
    return sum(s,i===1||i===4?negate(value):value);
  },zero));
}
