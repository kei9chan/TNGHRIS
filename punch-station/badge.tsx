import React from 'react'
import { createRoot } from 'react-dom/client'
import PunchStation from '../pages/payroll/PunchStation'

import {BarcodeTest} from './BarcodeScanner'

export function mount(test=false) {
  document.body.style.margin = '0'
  const container = document.createElement('div')
  document.body.append(container)
  createRoot(container).render(test ? <BarcodeTest /> : <PunchStation />)
}
