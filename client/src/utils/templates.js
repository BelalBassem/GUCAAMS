// Helpers for standard schedule templates (reqs 28-30).

// "CS semester 5, group T7"
export function templateName(template) {
  return `${template.major} semester ${template.semester}, group ${template.group}`
}
