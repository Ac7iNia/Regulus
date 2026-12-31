import {installAlgebraWorker} from './algebraCompute.ts';

installAlgebraWorker(()=>new Worker(new URL('./algebra.worker.ts',import.meta.url),{type:'module'}));
