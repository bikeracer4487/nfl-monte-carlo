/**
 * A probability (0-1) as a percentage with one decimal.
 *
 * "0.0%" and "100.0%" are kept for results that are exactly none or all of
 * the simulated seasons. A team that made it in 3 of 10,000 shows "<0.1%",
 * and one that missed in 3 shows ">99.9%".
 */
export const formatProbability = (value: number): string => {
  const rounded = (value * 100).toFixed(1);
  if (rounded === '0.0' && value > 0) return '<0.1%';
  if (rounded === '100.0' && value < 1) return '>99.9%';
  return `${rounded}%`;
};
