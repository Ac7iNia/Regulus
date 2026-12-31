import type {DD} from '../numeric/dd.ts';
import type {JetProgram} from '../numeric/jet-program.ts';
import type {OdeResult} from '../numeric/ode.ts';
import type {ChartTransition} from './atlas.ts';

export interface FlowChart {
  readonly n:2|3;
  readonly id:string;
  readonly metric:JetProgram;
  readonly implicit?:JetProgram;
  readonly world:JetProgram;
  readonly geodesic:JetProgram;
  readonly transport:JetProgram;
  readonly bounds?:readonly number[];
  /** Quality on this chart, in [0,1]. */
  readonly quality?:JetProgram;
  readonly transitions?:readonly ChartTransition[];
}
export interface FlowSample {
  readonly state:readonly DD[];
  readonly chart:number;
}
export interface FlowResult extends OdeResult {
  /** May be earlier than tMax only on a declared domain boundary. */
  readonly end:DD;
  readonly termination?:string;
  readonly at:(t:DD)=>FlowSample;
}
