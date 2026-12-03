import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { WorkshopApp } from './app/WorkshopApp'
import './theme/workshop.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WorkshopApp />
  </StrictMode>,
)
