import apiClient from './apiClient.js'

export async function interpretCampusDirections(transcript, signal) {
  try {
    const { data } = await apiClient.post('/campus-directions/interpret', { transcript }, { signal })
    return data.intent
  } catch {
    return null
  }
}
