import { useEffect, useState } from 'react';

import { msUntilNextDay } from '@/lib/dates';

// The current date, refreshed at each local midnight, so a chat left open overnight moves its
// "Today" separator to "Yesterday" without a reload.
export const useToday = (): Date => {
  const [today, setToday] = useState(() => new Date());

  useEffect(() => {
    const timer = setTimeout(() => setToday(new Date()), msUntilNextDay(today) + 1000);
    return () => clearTimeout(timer);
  }, [today]);

  return today;
};
