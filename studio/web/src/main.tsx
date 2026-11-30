import React from 'react';
import {createRoot} from 'react-dom/client';
import '@fontsource/inter-tight/400.css';
import '@fontsource/inter-tight/500.css';
import '@fontsource/inter-tight/600.css';
import '@fontsource/instrument-serif/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/silkscreen/700.css';
import './styles.css';
import {App} from './App';
import {applyTheme} from './theme';

applyTheme();
createRoot(document.getElementById('root')!).render(<App />);
