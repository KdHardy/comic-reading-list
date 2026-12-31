import type { CSSProperties } from 'react';
import { formatDateGap, type DateGap } from '../lib/currentDateGap';
import type { HistoricReadingStats } from '../lib/historicReadingStats';
import type { ListWording } from '../lib/mediaTypes';
import type { ListReadingStats, ReadingActivity } from '../lib/readingStats';

interface Props {
  wording: ListWording;
  stats: ListReadingStats;
  activity?: ReadingActivity | null;
  /** Undefined leaves it out: it only means something when everything on the list is a comic. */
  currentDateGap?: DateGap | null;
  historicStats?: HistoricReadingStats | null;
}

interface Metric {
  label: string;
  value: string | number;
  detail?: string;
}

export function ReadingStats({ wording, stats, activity = null, currentDateGap, historicStats = null }: Props) {
  const record = (value: number | undefined) => value ?? '—';

  const { plural, finished } = wording;

  // The first two describe this list; the rest span the comics on every list.
  const metrics: Metric[] = [
    { label: `Total ${plural}`, value: stats.total, detail: `Longest list: ${record(historicStats?.longestList)}` },
    { label: `${plural[0].toUpperCase()}${plural.slice(1)} ${finished}`, value: stats.completed },
    {
      label: 'Read this week',
      value: record(activity?.completedThisWeek),
      detail: `Best week: ${record(historicStats?.bestWeek)}`,
    },
    {
      label: 'Current streak',
      value: record(activity?.currentStreak),
      detail: `Longest streak: ${record(historicStats?.longestStreak)}`,
    },
  ];
  if (currentDateGap !== undefined) {
    metrics.push({ label: 'Current date gap', value: formatDateGap(currentDateGap) });
  }

  return (
    <section className="reading-stats" aria-labelledby="reading-stats-heading">
      <h2 id="reading-stats-heading" className="visually-hidden">
        Current list reading statistics
      </h2>
      <dl className="reading-stats-list" style={{ '--stat-count': metrics.length } as CSSProperties}>
        {metrics.map((metric) => (
          <div className="reading-stat" key={metric.label}>
            <dt>{metric.label}</dt>
            <dd>{metric.value}</dd>
            {metric.detail && <dd className="reading-stat-detail">{metric.detail}</dd>}
          </div>
        ))}
      </dl>
    </section>
  );
}
