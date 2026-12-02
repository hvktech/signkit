import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource-variable/jetbrains-mono'
import '@fontsource/caveat/600.css'
import '@fontsource/great-vibes'
import '@fontsource/dancing-script/600.css'
import './styles.css'
import App from './App'
import { Overlay } from './features/desktop/Overlay'
import { Toasts, Bubble } from './features/desktop/Toasts'

// The same bundle also renders the desktop drop shortcut's transparent windows.
const view = location.hash.slice(1)
const Desk = view === 'overlay' ? Overlay : view === 'toasts' ? Toasts : view === 'bubble' ? Bubble : null
if (Desk) document.documentElement.classList.add('desk')
createRoot(document.getElementById('root')!).render(Desk ? <Desk /> : <App />)
