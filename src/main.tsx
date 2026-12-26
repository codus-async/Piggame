import { createRoot } from 'react-dom/client';
import App from './App';
import { trackInputModality } from './lib/inputModality';
import './index.css';

trackInputModality();

const container = document.getElementById('root');
if (!container) throw new Error('Root element #root was not found.');

createRoot(container).render(<App />);
