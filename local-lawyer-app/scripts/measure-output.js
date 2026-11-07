const base = (process.env.LOCAL_LAWYER_URL || 'http://localhost:4173').replace(/\/$/, '');
const [collection = 'cases', filters = '', caseId = ''] = process.argv.slice(2);
if (!['cases', 'laws'].includes(collection)) {
  console.error('사용법: node scripts/measure-output.js [cases|laws] "q=검색어&scope=2&from=YYYY-MM-DD&to=YYYY-MM-DD" [판례ID]');
  process.exit(2);
}
const params = new URLSearchParams(filters);
params.delete('limit');
const bytes = value => Buffer.byteLength(value, 'utf8');
async function measure(label, url) {
  const response = await fetch(url);
  const body = await response.text();
  let data = {};
  try { data = JSON.parse(body); } catch {}
  const result = {
    label,
    status: response.status,
    responseBytes: bytes(body),
    returnedItems: Array.isArray(data.items) ? data.items.length : undefined,
    reportedTotal: data.total ?? undefined,
    contentCharacters: typeof data.content === 'string' ? data.content.length : undefined,
    returnedSections: data.returnedSections ?? undefined,
  };
  console.log(JSON.stringify(result));
  return result;
}
async function main() {

  const list100 = await measure('list-default-100', `${base}/api/${collection}?${params}`);
  const list20 = await measure('list-limit-20', `${base}/api/${collection}?${new URLSearchParams([...params, ['limit', '20']])}`);
  if (list100.status === 200 && list20.status === 200) {
    const reduction = list100.responseBytes ? 1 - list20.responseBytes / list100.responseBytes : 0;
    console.log(JSON.stringify({ comparison: 'list', responseByteReductionPercent: Number((reduction * 100).toFixed(1)) }));
  }
  if (caseId && collection === 'cases') {
    const full = await measure('detail-full', `${base}/api/cases/${encodeURIComponent(caseId)}`);
    const partial = await measure('detail-sections-order-sentencing', `${base}/api/cases/${encodeURIComponent(caseId)}?sections=order,sentencing`);
    if (full.status === 200 && partial.status === 200) {
      const reduction = full.responseBytes ? 1 - partial.responseBytes / full.responseBytes : 0;
      console.log(JSON.stringify({ comparison: 'detail', responseByteReductionPercent: Number((reduction * 100).toFixed(1)) }));
    }
  }

}
main().catch(error => { console.error(error.message); process.exitCode = 1; });


