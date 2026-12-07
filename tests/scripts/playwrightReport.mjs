// Lists every test of a Playwright JSON report with its spec, in the report's order: a suite's specs, then its suites
export function listTests(report) {
  return report.suites.flatMap(listSuiteTests);
}

// The tests that failed every try, as one that passed on a retry is `flaky`
export function listFailedTests(report) {
  return listTests(report).filter(({ test }) => test.status === 'unexpected');
}

function listSuiteTests(suite) {
  return [
    ...(suite.specs ?? []).flatMap((spec) => spec.tests.map((test) => ({ spec, test }))),
    ...(suite.suites ?? []).flatMap(listSuiteTests),
  ];
}
