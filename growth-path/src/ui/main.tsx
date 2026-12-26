import React from 'react';
import { createRoot } from 'react-dom/client';
import { GrowthPathApp } from './App.js';

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(<GrowthPathApp />);
}
