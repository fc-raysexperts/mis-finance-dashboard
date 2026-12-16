import React from 'react'
import ReactDOM from 'react-dom/client'
import Root from './firms/Root.jsx'   // DOOR: picks RPEL's own App or a firm screen (see src/firms/Root.jsx)
import './App.css'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
)
