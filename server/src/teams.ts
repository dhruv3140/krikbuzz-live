export const SQUADS: Record<string, string[]> = {
  India: [
    'R. Sharma', 'S. Gill', 'V. Kohli', 'S. Iyer', 'R. Pant',
    'H. Pandya', 'R. Jadeja', 'A. Patel', 'K. Yadav', 'J. Bumrah', 'M. Siraj',
  ],
  Australia: [
    'D. Warner', 'T. Head', 'M. Marsh', 'S. Smith', 'G. Maxwell',
    'M. Stoinis', 'T. David', 'P. Cummins', 'M. Starc', 'A. Zampa', 'J. Hazlewood',
  ],
  'Mumbai Indians': [
    'R. Sharma', 'I. Kishan', 'S. Yadav', 'T. Varma', 'H. Pandya',
    'T. David', 'N. Wadhera', 'P. Chawla', 'J. Bumrah', 'G. Coetzee', 'A. Madhwal',
  ],
  'Chennai Super Kings': [
    'R. Gaikwad', 'D. Conway', 'A. Rahane', 'S. Dube', 'R. Jadeja',
    'MS Dhoni', 'M. Theekshana', 'D. Chahar', 'T. Deshpande', 'M. Pathirana', 'M. Ali',
  ],
};

const FALLBACK = [
  'A. Kumar', 'B. Singh', 'C. Rao', 'D. Patel', 'E. Nair',
  'F. Khan', 'G. Menon', 'H. Joshi', 'I. Verma', 'J. Das', 'K. Reddy',
];

export function squadFor(team: string): string[] {
  return SQUADS[team] ?? FALLBACK;
}
