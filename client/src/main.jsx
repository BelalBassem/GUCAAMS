import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import './styles/main.css'
// Sets <html data-simple> before the first paint when Simple view is on.
import './context/simpleView.js'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
