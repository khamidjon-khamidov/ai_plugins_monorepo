import React from 'react';
import { createRoot } from 'react-dom/client';
import { DesignBoardApp } from './board.js';

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(<DesignBoardApp />);
}
