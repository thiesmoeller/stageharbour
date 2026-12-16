import { duesForYear, type Member, type Payment } from '../../shared/theatreDues.js';

export const year = 2027;
export const months = Array.from({ length: 12 }, (_, i) => year + '-' + String(i + 1).padStart(2, '0'));
export const roster: Member[] = ['Ada', 'Ben', 'Cleo', 'Dani', 'Emil'].map(name =>
  ({ id: name.toLowerCase(), name, from: '2027-01', monthlyCents: 1500 }));

export function parseEuro(value: string) {
  const match = /^(\d{1,6})(?:[,.](\d{1,2}))?$/.exec(value.trim());
  return match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : 0;
}

type Claim = {
  id: string; memberId: string; cents: number; category: 'van' | 'set' | 'costume';
  approvedBy?: string; reimbursed?: boolean;
};
export type Register = { members: Member[]; payments: Payment[]; claims: Claim[] };
export function initialRegister(): Register {
  return {
    members: roster,
    payments: roster.map(({ id }, index) => ({
      id: 'initial-' + id, memberId: id, month: '2027-01', cents: [4500, 3000, 3750, 9000, 4500][index]!,
    })),
    claims: [{ id: 'initial-claim', memberId: 'ben', category: 'set', cents: 8432 }],
  };
}

export function balances(register: Register) {
  const rows = duesForYear(year, register.members, register.payments);
  const paid = rows.reduce((sum, row) => sum + row.paid, 0);
  const due = rows.reduce((sum, row) => sum + row.due, 0);
  const expenses = register.claims.reduce((sum, claim) => sum + (claim.approvedBy ? claim.cents : 0), 0);
  const returned = register.claims.reduce((sum, claim) => sum + (claim.reimbursed ? claim.cents : 0), 0);
  return { rows, paid, due, cash: paid - returned, expenses, payable: expenses - returned };
}

export function processClaim(register: Register, id: string, actor: string, action: 'approve' | 'reimburse'): Register {
  const item = register.claims.find(claim => claim.id === id);
  if (!item || item.reimbursed || actor === item.memberId || !register.members.some(m => m.id === actor)) {
    throw new Error('Invalid reviewer');
  }
  if (action === 'approve' ? !!item.approvedBy : !item.approvedBy || balances(register).cash < item.cents) {
    throw new Error('Invalid claim transition');
  }
  const change = action === 'approve' ? { approvedBy: actor } : { reimbursed: true };
  return { ...register, claims: register.claims.map(claim => claim === item ? { ...item, ...change } : claim) };
}
