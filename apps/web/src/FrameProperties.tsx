import {GramTable} from './TetraStudy';
import {usePrecision} from './Precision';
import {Formula} from './Formula';
import {formulaLatex} from './formulaMath';
import {exactCosineLatex,exactSqrtLatex} from './exactRadical';
import {MathBlock,PropDrawer} from './PropertyPrimitives';
import {useCopyCoordinates} from './ObjectCopy';
import {featureName,vertexName} from '@projective3d/library';
import type {Inspection,Metrics} from '@projective3d/basic/tetrahedron';
import type {ExactComplexInput,ViewOptions} from '@projective3d/contracts';

function scalar(z:ExactComplexInput){
  if(typeof z==='string')return z;
  if(z[1]==='0')return z[0];
  const imag=z[1]==='1'?'i':z[1]==='-1'?'-i':'('+z[1]+')i';
  return z[0]==='0'?imag:'('+z[0]+' + '+imag+')';
}
const tex=(s:string)=>formulaLatex(s)??s;
function measure(precision:number,label:string,m:Metrics['areas'][number]|Metrics['angles'][number]['angle']){
  const approx=(n:number|null,suffix='')=>n===null?undefined:<Formula>{'\\approx '+Number(n.toPrecision(precision))+suffix}</Formula>;
  const angle='degrees' in m;
  return <MathBlock key={label} compact
    label={<Formula>{label}</Formula>}
    meta={angle?approx(m.degrees,'°'):approx(m.approximation)}>
    <Formula>{angle?'\\cos('+tex(label)+') = '+exactCosineLatex(m.numerator,m.denominatorSquared):exactSqrtLatex(m.squared)}</Formula>
  </MathBlock>;
}
export function FrameProperties({data,editable,vertices:actual,notation,frameName}:{
  editable?:readonly string[];data:Inspection;vertices:string[];notation:ViewOptions['frameNotation'];frameName:string}){
  const precision=usePrecision();
  useCopyCoordinates('frame','coordinates' in data?data.coordinates:undefined,frameName);
  if('error' in data)return <div className="object-state" role="status">{data.error}</div>;
  if('coordinates' in data){
    const vector='vector' in data&&data.vector;
    const label=vector?'向量重心分量':data.coordinates.length===10?'重心二次型系数':data.coordinates.length===6?'Plücker 坐标':'重心平面系数';
    const matches=(a:readonly string[]|undefined,b:readonly ExactComplexInput[])=>a?.length===b.length&&b.every((n,i)=>scalar(n)===a[i]);
    const showRaw=!matches(editable,data.coordinates);
    if(!showRaw)return null;
    return <PropDrawer name="detail:frame-coordinates" title={<>标架 <Formula>{frameName}</Formula> {label}</>}>
      <MathBlock compact>
        <Formula>{'('+data.coordinates.map(scalar).join(vector?', ':' : ')+')'}</Formula>
      </MathBlock>
    </PropDrawer>;
  }
  const labels=[0,1,2,3].map(i=>vertexName(i,notation,true));
  const symbol=(kind:string,ids:number[])=>featureName(kind+'_'+ids.map(i=>i+1).join(''),notation);
  return <div className="frame-data">
    {actual.length===4&&actual.some((name,i)=>name!==labels[i])&&<div className="prop-note">
      <Formula>{labels.flatMap((label,i)=>label===actual[i]?[]:[label+' = '+actual[i]]).join(', ')}</Formula>
    </div>}
    <PropDrawer name="detail:volume" title="体积" meta={data.approximation===null?undefined:<Formula>{'\\approx '+Number(Math.abs(data.approximation).toPrecision(precision))}</Formula>}>
      <MathBlock compact>
        <Formula>{'V = '+data.volume}</Formula>
        <Formula>{'V_{or} = '+data.signedVolume}</Formula>
      </MathBlock>
    </PropDrawer>
    {data.gram&&<PropDrawer name="detail:gram" title={<>度量矩阵 (<Formula>AB, AC, AD</Formula>)</>}><GramTable rows={data.gram}/></PropDrawer>}
    <PropDrawer name="detail:edges" title="棱长">{data.edges.map(e=>measure(precision,symbol('a',e.vertices),e.length))}</PropDrawer>
    <PropDrawer name="detail:areas" title="各面面积">{data.areas.map((a,i)=>measure(precision,symbol('S',[i]),a))}</PropDrawer>
    <PropDrawer name="detail:angles" title="面内角">{data.angles.map(a=>measure(precision,symbol('alpha',a.vertices),a.angle))}</PropDrawer>
    <PropDrawer name="detail:dihedrals" title="内二面角">{data.edges.map(e=>measure(precision,symbol('theta',e.vertices),e.dihedral))}</PropDrawer>
  </div>;
}
