export const maxIterationScope = 100
export const maxOpenIterations = 32
export const iterationPageSize = 20
export const iterationNameLength = 80
export const iterationGoalLength = 600
export const iterationNoteLength = 600
export function iterationDays(start: string, end: string) {
  return (Date.parse(end) - Date.parse(start)) / 86_400_000
}
