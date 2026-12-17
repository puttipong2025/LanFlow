import { readFileSync, writeFileSync } from 'node:fs';
const quantile = (values, p) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1];
const files = {
  control: 'output/purchase-queue-1217-control-ready.json',
  candidate: 'output/purchase-queue-1217-candidate-final.json',
};
const groups = Object.fromEntries(Object.entries(files).map(([name, path]) => {
  const { samples } = JSON.parse(readFileSync(path));
  return [name, [1, 5, 10].map(n => {
    const rows = samples.filter(row => row.n === n);
    return { n, samples: rows.length, medianMs: quantile(rows.map(row => row.batchMs), .5),
      p95Ms: quantile(rows.map(row => row.batchMs), .95),
      requests: rows.reduce((sum, row) => sum + Object.values(row.requests).reduce((a, b) => a + b, 0), 0),
      authChecks: rows.reduce((sum, row) => sum + (row.requests['GET /api/auth/me'] ?? 0), 0),
      completed: rows.length * n };
  })];
}));
const comparison = groups.control.map((before, index) => ({ n: before.n, before, after: groups.candidate[index],
  medianImprovementPercent: 100 * (1 - groups.candidate[index].medianMs / before.medianMs) }));
writeFileSync('output/purchase-queue-1217-summary.json', JSON.stringify({
  environment: 'Prepared native outbox, isolated Local Next dev + Supabase, three rounds per size. No form filling in measured interval. Not a Cloud SLA.',
  comparison,
}, null, 2));
console.log(JSON.stringify(comparison, null, 2));
