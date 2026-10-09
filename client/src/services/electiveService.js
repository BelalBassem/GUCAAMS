import apiClient from './apiClient.js'
import { toScheduleSession } from '../utils/scheduleAdapters.js'
import { toServerCohort } from './templateService.js'

const withSessions = (data) => ({ ...data, coreSessions: (data.coreSessions ?? []).map((row) => toScheduleSession(row, row)),
  electiveSessions: (data.electiveSessions ?? data.sessions ?? []).map((row) => toScheduleSession(row, row)) })
export async function getMyElectiveDeclaration() {
  const { data } = await apiClient.get('/elective-declarations/me')
  return withSessions(data)
}
export async function saveMyElectiveDeclaration(values) {
  const { data } = await apiClient.put('/elective-declarations/me', values)
  return withSessions(data)
}
export async function dropMyElective(blockNumber, revision) {
  const { data } = await apiClient.delete(`/elective-declarations/me/${blockNumber}`, { params: { revision } })
  return withSessions(data)
}
export async function getElectiveSchedules(cohort) {
  const { data } = await apiClient.get('/elective-schedules', { params: toServerCohort(cohort) })
  return data
}
export async function generateElectiveSchedules(cohort) {
  const { data } = await apiClient.post('/elective-schedules/generate', toServerCohort(cohort))
  return data
}
export async function publishElectiveSchedules(cohort) {
  const { data } = await apiClient.post('/elective-schedules/publish', toServerCohort(cohort))
  return data
}
export async function deleteElectiveSchedules(cohort) {
  const { data } = await apiClient.delete('/elective-schedules/cohort', { params: toServerCohort(cohort) })
  return data
}
export async function getElectiveSchedule(id) {
  const { data } = await apiClient.get(`/elective-schedules/${id}`)
  return withSessions(data)
}
export async function saveElectiveSchedule(id, blocks, revision) {
  const { data } = await apiClient.patch(`/elective-schedules/${id}`, { blocks, revision })
  return withSessions(data)
}
