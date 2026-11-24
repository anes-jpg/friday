import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import LightApp from './LightApp';
import './styles.css';
import './warm.css';
import './light.css';
const archive = new URLSearchParams(location.search).get('concept') === 'archive';
createRoot(document.getElementById('root')!).render(<StrictMode>{archive ? <App/> : <LightApp/>}</StrictMode>);
