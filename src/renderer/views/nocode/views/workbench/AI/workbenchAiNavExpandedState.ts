import { workbenchAiNavExpandedStore } from '@renderer/utils/storage'
import { shouldCollapseWorkbenchAiNav } from './workbenchAiSidebarRoute'

export const readWorkbenchAiNavRememberedExpanded = (): boolean | null => {
  try {
    const value = workbenchAiNavExpandedStore.get()
    return typeof value === 'boolean' ? value : null
  } catch (error) {
    console.error(error)
    return null
  }
}

export const writeWorkbenchAiNavRememberedExpanded = (expanded: boolean) => {
  try {
    workbenchAiNavExpandedStore.set(expanded)
  } catch (error) {
    console.error(error)
  }
}

export const resolveWorkbenchAiNavInitialExpanded = (routeName: unknown): boolean => (
  readWorkbenchAiNavRememberedExpanded() ?? !shouldCollapseWorkbenchAiNav(routeName)
)
