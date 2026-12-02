// Minimal in-app router (desktop app, no URLs needed).
import { create } from 'zustand'

export type Route =
  | { name: 'home' }
  | { name: 'tools' }
  | { name: 'tool'; tool: string }
  | { name: 'self-sign' }
  | { name: 'envelopes' }
  | { name: 'envelope-new'; templateId?: string }
  | { name: 'envelope'; id: string }
  | { name: 'sign-package'; path?: string } // signing a received .signkit package
  | { name: 'templates' }
  | { name: 'verify' }
  | { name: 'history' }
  | { name: 'bulk-send'; templateId?: string }
  | { name: 'host-sign'; id: string; recipientId: string } // in-person signing on this computer
  | { name: 'settings'; tab?: 'profile' | 'mail' | 'certificate' | 'about' | 'signing' | 'desktop' }

export const useNav = create<{ route: Route; go: (r: Route) => void }>((set) => ({
  route: { name: 'home' },
  go: (route) => set({ route })
}))
