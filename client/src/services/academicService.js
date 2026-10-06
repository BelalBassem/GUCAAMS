import apiClient from './apiClient.js'

/**
 * Academic records service for Requirement #54 and #55.
 *
 * Contracts agreed with Habiba (Backend):
 * - getAcademicHistory: GET /academic-history/:studentId
 * - getTranscript: GET /academic-history/transcript/:studentId?academicYear=YYYY/YYYY
 * - downloadTranscriptPdf: GET /academic-history/transcript/pdf/:studentId?academicYear=YYYY/YYYY
 */
export const academicService = {
  async getAcademicHistory(studentId) {
    const { data } = await apiClient.get(`/academic-history/${studentId}`)
    return data
  },

  async getTranscript(studentId, academicYear) {
    const { data } = await apiClient.get(`/academic-history/transcript/${studentId}`, {
      params: { academicYear },
    })
    return this.toTranscript(data)
  },

  async downloadTranscriptPdf(studentId, academicYear) {
    const response = await apiClient.get(`/academic-history/transcript/pdf/${studentId}`, {
      params: { academicYear },
      responseType: 'blob',
    })
    return response.data
  },

  // Adapts server response to the shape expected by TranscriptPage.jsx
  toTranscript(data) {
    return {
      studentId: data.studentId,
      years: data.years,
      results: data.selectedYearResults,
    }
  },
}
