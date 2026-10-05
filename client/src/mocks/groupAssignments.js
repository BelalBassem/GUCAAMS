// Fixture for the Group Assignments page: normal students and the study group
// each one is in (null when not assigned yet).

const NAMES = [
  ['Karim Hany', 'CS', 5, null],
  ['Jana Wael', 'CS', 5, null],
  ['Mostafa Emad', 'CS', 5, null],
  ['Reem Hatem', 'CS', 5, null],
  ['Seif Anwar', 'CS', 5, null],
  ['Habiba Yasser', 'CS', 5, null],
  ['Tamer Lotfy', 'CS', 5, 'T8'],
  ['Yara Mahmoud', 'CS', 5, 'T8'],
  ['Salma Farouk', 'CS', 5, 'T8'],
  ['Omar Sherif', 'CS', 5, 'T9'],
  ['Nadine Fouad', 'CS', 5, 'T9'],
  ['Ziad Mansour', 'CS', 5, 'T9'],
  ['Farah Adel', 'CS', 5, null],
  ['Hassan Ragab', 'CS', 5, null],
  ['Malak Tarek', 'DMET', 5, 'T7'],
  ['Youssef Samy', 'DMET', 5, 'T7'],
  ['Laila Hamdy', 'DMET', 5, null],
  ['Adham Nasser', 'DMET', 5, null],
  ['Nour Khaled', 'DMET', 5, null],
  ['Mariam Ashraf', 'CS', 3, null],
  ['Ali Gamal', 'CS', 3, null],
  ['Hana Sobhy', 'CS', 3, null],
]

export const MOCK_NORMAL_STUDENTS = NAMES.map(([fullName, major, semester, group], index) => ({
  id: `stu-${index + 1}`,
  fullName,
  email: `${fullName.toLowerCase().replace(' ', '.')}@student.guc.edu.eg`,
  studentId: `64-${String(11900 + index * 137).padStart(5, '0')}`,
  major,
  semester,
  group,
}))

// Seats in one study group.
export const MOCK_GROUP_CAPACITY = 30
