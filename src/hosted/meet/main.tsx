import { createRoot } from 'react-dom/client'
import { initMotion } from '@renderer/lib/motion'
import './meet.css'
import { MeetApp } from './MeetApp'
import { documentStyles, ensureStyles, showStyleFailure } from './styles'

// Reduced motion is <html data-motion>, the stylesheet's one switch (docs/DESIGN.md "Reduced motion"); a stranger's page follows their computer.
initMotion()
const root = document.getElementById('root')!
// The page draws only once its stylesheet applied, asked for a second time if need be (styles.ts).
void ensureStyles(documentStyles()).then((styles) => (styles === 'failed' ? showStyleFailure(root) : createRoot(root).render(<MeetApp />)))
