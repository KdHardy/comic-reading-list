import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { calculateListReadingStats, calculateReadingActivity } from './readingStats';
import type { ListEntry } from './types';

const originalTimezone = process.env.TZ;

beforeAll(() => {
  process.env.TZ = 'UTC';
});

afterAll(() => {
  process.env.TZ = originalTimezone;
});

function row(completed: boolean): ListEntry {
  return { entry_type: 'book', book: { completed } } as ListEntry;
}

const divider = { entry_type: 'divider', book: null } as ListEntry;

describe('calculateListReadingStats', () => {
  it('returns zeroed counts for an empty list', () => {
    expect(calculateListReadingStats([])).toEqual({ total: 0, completed: 0 });
  });

  it('counts total and completed entries in a mixed list', () => {
    expect(calculateListReadingStats([row(true), row(false), row(true)])).toEqual({
      total: 3,
      completed: 2,
    });
  });

  it('excludes divider entries', () => {
    expect(calculateListReadingStats([row(true), divider, row(false)])).toEqual({
      total: 2,
      completed: 1,
    });
  });
});

describe('calculateReadingActivity', () => {
  it('returns zeroed activity when nothing has been read', () => {
    expect(calculateReadingActivity([], new Date('2024-01-10T12:00:00Z'))).toEqual({
      completedThisWeek: 0,
      currentStreak: 0,
    });
  });

  it('ignores missing and invalid dates', () => {
    const dates = ['2024-01-10T09:00:00Z', null, 'not a date', '2023-12-01T09:00:00Z'];

    expect(calculateReadingActivity(dates, new Date('2024-01-10T12:00:00Z'))).toEqual({
      completedThisWeek: 1,
      currentStreak: 1,
    });
  });

  it('uses local Sunday through Saturday as the current week', () => {
    const dates = [
      '2024-01-06T23:59:59',
      '2024-01-07T00:00:00',
      '2024-01-13T23:59:59',
      '2024-01-14T00:00:00',
    ];

    expect(calculateReadingActivity(dates, new Date('2024-01-10T12:00:00')).completedThisWeek).toBe(2);
  });

  it('counts reads per week but distinct consecutive reading days for the streak', () => {
    const dates = ['2024-01-10T08:00:00', '2024-01-10T20:00:00', '2024-01-09T12:00:00'];

    expect(calculateReadingActivity(dates, new Date('2024-01-10T22:00:00'))).toEqual({
      completedThisWeek: 3,
      currentStreak: 2,
    });
  });

  it('continues a streak whose latest reading day is today', () => {
    const dates = ['2024-04-03T07:00:00', '2024-04-02T07:00:00', '2024-04-01T07:00:00'];

    expect(calculateReadingActivity(dates, new Date('2024-04-03T20:00:00')).currentStreak).toBe(3);
  });

  it('preserves a streak whose latest reading day is yesterday', () => {
    const dates = ['2024-04-02T07:00:00', '2024-04-01T07:00:00'];

    expect(calculateReadingActivity(dates, new Date('2024-04-03T20:00:00')).currentStreak).toBe(2);
  });

  it('stops at a gap and expires a stale streak', () => {
    const now = new Date('2024-04-03T20:00:00');

    expect(calculateReadingActivity(['2024-04-03T07:00:00', '2024-04-01T07:00:00'], now).currentStreak).toBe(1);
    expect(calculateReadingActivity(['2024-04-01T07:00:00', '2024-03-31T07:00:00'], now).currentStreak).toBe(0);
  });

  it('assigns offset timestamps to the local day they represent', () => {
    const dates = ['2024-01-07T23:30:00-05:00', '2024-01-07T23:30:00+05:00'];

    expect(calculateReadingActivity(dates, new Date('2024-01-08T12:00:00Z'))).toEqual({
      completedThisWeek: 2,
      currentStreak: 2,
    });
  });
});
