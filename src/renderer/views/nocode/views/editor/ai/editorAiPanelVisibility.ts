import { nocodeEditorAiPanelVisibleStore } from '@renderer/utils/storage'

export const readRememberedEditorAiPanelVisible = (): boolean | null => {
  try {
    const value = nocodeEditorAiPanelVisibleStore.get()
    return typeof value === 'boolean' ? value : null
  } catch (error) {
    console.error(error)
    return null
  }
}

export const writeRememberedEditorAiPanelVisible = (visible: boolean) => {
  try {
    nocodeEditorAiPanelVisibleStore.set(visible)
  } catch (error) {
    console.error(error)
  }
}
