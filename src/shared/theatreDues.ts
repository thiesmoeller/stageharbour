export type Member = {
  id: string;
  name: string;
  from: string;
  through?: string;
  monthlyCents: number;
};

export type Payment = {
  id: string;
  memberId: string;
  month: string;
  cents: number;
};

type MonthlyDue = {
  memberId: string;
  month: string;
  due: number;
  paid: number;
};

const monthFormat = /^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$/;

export function duesForYear(year: number, members: Member[], payments: Payment[]): MonthlyDue[] {
  if (!Number.isInteger(year) || year < 1 || year > 9999) {
    throw new RangeError('Invalid dues year');
  }

  const yearPrefix = String(year).padStart(4, '0') + '-';
  const months = Array.from({ length: 12 }, (_, index) =>
    yearPrefix + String(index + 1).padStart(2, '0'),
  );
  const duesByMember = new Map<string, MonthlyDue[]>();

  for (const member of members) {
    if (!member.id.trim() || !member.name.trim() || !monthFormat.test(member.from)
      || (member.through !== undefined && (!monthFormat.test(member.through) || member.through < member.from))
      || !Number.isSafeInteger(member.monthlyCents) || member.monthlyCents <= 0) {
      throw new RangeError('Invalid member record');
    }
    if (duesByMember.has(member.id)) {
      throw new RangeError('Duplicate member ID');
    }

    duesByMember.set(member.id, months
      .filter((month) => month >= member.from && (member.through === undefined || month <= member.through))
      .map((month) => ({ memberId: member.id, month, due: member.monthlyCents, paid: 0 })));
  }

  const paymentIds = new Set<string>();
  for (const payment of payments) {
    if (!payment.id.trim() || !monthFormat.test(payment.month) || !payment.month.startsWith(yearPrefix)
      || !Number.isSafeInteger(payment.cents) || payment.cents <= 0) {
      throw new RangeError('Invalid payment record');
    }
    if (paymentIds.has(payment.id)) {
      throw new RangeError('Duplicate payment ID');
    }
    paymentIds.add(payment.id);
  }

  const chronologicalPayments = payments.toSorted((left, right) => left.month.localeCompare(right.month));
  for (const payment of chronologicalPayments) {
    const dues = duesByMember.get(payment.memberId);
    if (!dues || !dues.some(({ month }) => month === payment.month)) {
      throw new RangeError('Payment month requires an active member');
    }

    let remaining = payment.cents;
    for (const due of dues) {
      if (due.month < payment.month) continue;

      const applied = Math.min(remaining, due.due - due.paid);
      due.paid += applied;
      remaining -= applied;
      if (remaining === 0) break;
    }
    if (remaining > 0) {
      throw new RangeError('Payment exceeds remaining dues through the end of the year');
    }
  }

  return [...duesByMember.values()].flat();
}
