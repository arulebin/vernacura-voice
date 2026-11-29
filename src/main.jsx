import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

// No StrictMode: its double-run of effects would start two practice sessions on one mic.
createRoot(document.getElementById('root')).render(<App />);
