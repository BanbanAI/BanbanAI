import axios from 'axios'
import { computed, ref } from 'vue'
import { defineStore } from 'pinia'

const POLL_INTERVAL_MS = 60_000
const MIN_REFRESH_GAP_MS = 10_000

export const useAgentPendingStore = defineStore('agentPending', () => {
  const pendingCount = ref(0)
  const loaded = ref(false)
  const lastFetchedAt = ref(0)
  let timer: ReturnType<typeof setInterval> | null = null
  let inflight: Promise<void> | null = null
  let generation = 0

  const refresh = async (force = false) => {
    if (!force && Date.now() - lastFetchedAt.value < MIN_REFRESH_GAP_MS) return
    if (inflight) return inflight

    const currentGeneration = generation
    const requestConfig = {
      params: { status: 'pending_approval', limit: 1 },
      silentForbidden: true,
    }
    inflight = axios
      .get('/agent/v1/me/proposals', requestConfig)
      .then(({ headers }) => {
        if (currentGeneration !== generation) return
        const total = Number(headers?.['x-total-count'] ?? 0)
        pendingCount.value = Number.isFinite(total) && total > 0 ? total : 0
        loaded.value = true
        lastFetchedAt.value = Date.now()
      })
      .catch((error) => {
        if (currentGeneration !== generation) return
        const status = error?.response?.status
        if (status === 401 || status === 403) pendingCount.value = 0
      })
      .finally(() => {
        if (currentGeneration === generation) inflight = null
      })

    return inflight
  }

  const start = () => {
    if (timer) return
    void refresh(true)
    timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh(true)
    }, POLL_INTERVAL_MS)
  }

  const stop = () => {
    if (timer) clearInterval(timer)
    timer = null
    generation += 1
    inflight = null
    pendingCount.value = 0
    loaded.value = false
    lastFetchedAt.value = 0
  }

  return {
    pendingCount,
    hasPending: computed(() => pendingCount.value > 0),
    loaded,
    refresh,
    start,
    stop,
  }
})
