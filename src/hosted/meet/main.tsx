import { createRoot } from 'react-dom/client'
import { initMotion } from '@renderer/lib/motion'
import './meet.css'
import { MeetApp } from './MeetApp'

// Reduced motion is <html data-motion>, the stylesheet's one switch (docs/DESIGN.md "Reduced motion"); a stranger's page follows their computer.
initMotion()
createRoot(document.getElementById('root')!).render(<MeetApp />)
