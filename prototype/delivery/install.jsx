import { createRoot } from 'react-dom/client'
import './workspace.css'
import { AcceptanceInstall } from './acceptance-install.tsx'
import { Installer } from './install-study.tsx'

createRoot(document.getElementById('root')).render(
  <Installer initial={location.hash === '#acceptance'} acceptance={<AcceptanceInstall />} />,
)
