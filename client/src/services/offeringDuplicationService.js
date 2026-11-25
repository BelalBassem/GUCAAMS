import apiClient from './apiClient.js'

const base = '/offerings/duplications'

export async function getDuplicationSources() {
  const { data } = await apiClient.get(`${base}/sources`)
  return data.terms
}

export async function getDuplicationBatches(targetTermId) {
  const { data } = await apiClient.get(base, { params: { targetTermId } })
  return data.batches
}

export async function queueDuplication(input) {
  const { data } = await apiClient.post(base, input)
  return data.batch
}

export async function getDuplicationBatch(id) {
  const { data } = await apiClient.get(`${base}/${id}`)
  return data.batch
}

export async function processDuplication(id) {
  const { data } = await apiClient.post(`${base}/${id}/process`, {}, { timeout: 60000 })
  return data.batch
}

export async function editDuplication(id, input) {
  const { data } = await apiClient.patch(`${base}/${id}`, input)
  return data.batch
}

export async function publishDuplication(id, expectedRevision) {
  const { data } = await apiClient.post(`${base}/${id}/publish`, { expectedRevision }, { timeout: 60000 })
  return data.batch
}
