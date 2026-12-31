import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import {worksheetReady} from './worksheetKernel';
import './style.css';
import './theme.css';
import './toolbar.css';
import './objectPanels.css';
import './commandWindow.css';
import './projectTabs.css';

void worksheetReady.then(()=>{
  createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
});
