import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles/theme.css';
import './styles/app.css';
import './styles/auth.css';
import App from './App';

createRoot(document.getElementById('root')).render(<App />);
